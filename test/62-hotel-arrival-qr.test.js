'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),sharp=require('sharp'),decode=require('jsqr');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const iso=t=>new Date(t).toISOString().replace(/\.\d{3}Z$/,'Z');
test('QR des chambres et de l’accueil : destinations lisibles et disponibilités réelles',async()=>{
 const db=await freshDatabase();let s,b;
 try{
  const uid=await createUser(db,{username:'hotel.qr.recette',displayName:'Hôtel Démo',roles:['merchant']});
  const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,qr_logo_enabled) VALUES($1,'Hôtel Démo QR','hotel-demo-qr','hotel','active',true) RETURNING id",[uid]);
  const end=Date.now()+5*86400000;
  const {rows:rooms}=await db.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,hourly_xof,state,book_from) VALUES($1,'101',2,20000,5000,'available',null),($1,'102',2,25000,6000,'available',null),($1,'103',2,25000,6000,'unavailable',null),($1,'104',2,25000,6000,'available',$2),($1,'105',1,16000,NULL,'available',null) RETURNING id,name",[v.id,new Date(end)]);
  const image=await sharp({create:{width:80,height:80,channels:3,background:'#157a61'}}).png().toBuffer();
  const {rows:[lg]}=await db.query("INSERT INTO media(venue_id,owner_id,kind,mime,bytes,checksum,data) VALUES($1,$2,'logo','image/png',$3,$4,$5) RETURNING id",[v.id,uid,image.length,require('node:crypto').createHash('sha256').update(image).digest('hex'),image]);
  await db.query("UPDATE venues SET logo_url='/api/media/'||$2::uuid::text WHERE id=$1",[v.id,lg.id]);
  s=await startServer(db);const merchant=client(s.base),anon=client(s.base),path='/api/venues/'+v.id+'/hotel',pub='/api/public/hotel/hotel-demo-qr';
  A.equal((await merchant.post('/api/auth/login',{identifier:'hotel.qr.recette',password:TEST_PASSWORD})).status,200);A.equal((await fetch(s.base+path+'/arrival-qr')).status,401);
  A.equal((await anon.post(path+'/categories/defaults',{})).status,401);
  const custom=await merchant.post(path+'/categories',{name:'chambre standard'});A.equal(custom.status,201);
  A.equal((await merchant.post(path+'/categories/defaults',{})).body.data.added,15);
  A.equal((await merchant.post(path+'/categories/defaults',{})).body.data.added,0);
  const categories=(await merchant.get(path+'/rooms')).body.data.categories;A.equal(categories.length,16);A.ok(categories.some(c=>c.name==='Suite junior'));A.ok(categories.some(c=>c.id===custom.body.data.id));
  const qr=async params=>{const response=await fetch(s.base+path+'/arrival-qr'+params,{headers:{cookie:merchant.cookie}});A.equal(response.status,200);A.equal(response.headers.get('x-qr-logo'),'applied',response.headers.get('x-qr-logo-reason'));const raw=await sharp(Buffer.from(await response.arrayBuffer())).ensureAlpha().raw().toBuffer({resolveWithObject:true});const decoded=decode(new Uint8ClampedArray(raw.data),raw.info.width,raw.info.height);A.ok(decoded);return new URL(decoded.data);};
  const desk=await qr(''),room=await qr('?room='+rooms[0].id);A.equal(desk.pathname,'/hotel/');A.equal(desk.searchParams.get('a'),'1');A.equal(desk.searchParams.get('r'),null);const unpack=await anon.get('/api/public/hotel/arrival/'+room.searchParams.get('r'));A.deepEqual(unpack.body.data,{slug:'hotel-demo-qr',roomId:rooms[0].id});
  const photo='data:image/png;base64,'+image.toString('base64');
  A.equal((await merchant.put(path+'/profile',{photos:[photo]})).status,200);
  A.equal((await anon.put(path+'/qr-branding',{source:'photo'})).status,401);
  A.equal((await merchant.put(path+'/qr-branding',{source:'photo'})).status,200);
  A.equal((await merchant.get(path+'/qr-branding')).body.data.source,'photo');
  A.equal((await qr('')).href,desk.href);
  A.equal((await fetch(s.base+path+'/arrival-qr?preview=simple',{headers:{cookie:merchant.cookie}})).headers.get('x-qr-logo'),'simple');
  A.equal((await merchant.get(path+'/qr-branding')).body.data.source,'photo');
  const payload={startsAt:iso(Date.now()+7200000),endsAt:iso(Date.now()+10800000),guestsCount:2,kind:'hourly'};
  const block=await merchant.post(path+'/blocks',{...payload,roomId:rooms[1].id,reason:'Entretien programmé'});A.equal(block.status,201);
  const p=await anon.post(pub+'/reservations',{...payload,roomId:rooms[0].id,guestName:'Client',guestPhone:'0708123456'});A.equal(p.status,201,JSON.stringify(p.body));
  async function availability(d=payload){const r=await anon.post(pub+'/availability',d);A.equal(r.status,200,JSON.stringify(r.body));return r.body.data.rooms.map(x=>x.name);}
  A.deepEqual(await availability(),['101']);
  const {rows:[stay]}=await db.query('SELECT id FROM hotel_room_schedule WHERE reference=$1',[p.body.data.reference]);
  A.equal((await merchant.post(path+'/reservations/'+stay.id+'/decision',{state:'confirmed'})).status,200);
  A.deepEqual(await availability(),[]);
  A.equal((await merchant.post(path+'/reservations/'+stay.id+'/decision',{state:'cancelled'})).status,200);
  A.deepEqual(await availability(),['101']);
  A.equal((await merchant.post(path+'/services',{name:'Petit-déjeuner portail',amountXof:3000})).status,201);
  const getNow=async()=>{const r=await anon.get(pub+'/available-now');A.equal(r.status,200,JSON.stringify(r.body));return r.body.data.rooms.map(x=>x.name);};
  A.deepEqual(await getNow(),['101','105']); // Le blocage à venir interrompt la nuit.
  const activeBlock=await db.query("INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at) VALUES($1,$2,'BLOC-NOW','block','confirmed',now()-interval '15 minutes',now()+interval '30 minutes') RETURNING id",[v.id,rooms[1].id]);
  A.deepEqual(await getNow(),['101','105']);
  A.equal((await merchant.post(path+'/reservations/'+activeBlock.rows[0].id+'/decision',{state:'cancelled'})).status,200);
  if(process.env.HOTEL_ROOM_PHOTO){const photo=await sharp(process.env.HOTEL_ROOM_PHOTO).resize(950).webp({quality:82}).toBuffer();const r=await merchant.put(path+'/rooms/'+rooms[0].id,{name:'101',description:'Chambre lumineuse avec vue sur le jardin.',equipment:'Wi-Fi · Climatisation · Douche',capacity:2,beds:1,nightlyXof:20000,hourlyXof:5000,photos:['data:image/webp;base64,'+photo.toString('base64')]});A.equal(r.status,200,JSON.stringify(r.body));}
  if(process.env.HOTEL_DEMO_PHOTO){const photo=await sharp(process.env.HOTEL_DEMO_PHOTO).resize(1250).webp({quality:82}).toBuffer();const demo=await merchant.put(path+'/profile',{name:'Maison des Lagunes',presentation:'Une adresse intimiste, entre jardins tropicaux et lumière d’Abidjan.',address:'Abidjan, Côte d’Ivoire',phone:'0708123456',photos:['data:image/webp;base64,'+photo.toString('base64')]});A.equal(demo.status,200,JSON.stringify(demo.body));}
  if(process.env.HOTEL_CHROMIUM==='1'){
   b=await require('playwright').chromium.launch();const ctx=await b.newContext({viewport:{width:390,height:850},locale:'fr-FR'});const page=await ctx.newPage();await page.goto(s.base+desk.pathname+desk.search);
   await page.getByRole('heading',{name:/Petit-déjeuner portail/}).waitFor({timeout:6000}).catch(async err=>{console.log(await page.locator('body').innerText());throw err;});const f=page.locator('[data-availability]');await f.getByRole('button').waitFor({timeout:6000});await f.locator('[name=kind]').selectOption('hourly');
   await f.locator('[name=starts]').fill(payload.startsAt.slice(0,16));await f.locator('[name=ends]').fill(payload.endsAt.slice(0,16));await f.locator('[name=guests]').fill('2');await f.getByRole('button').click();
   await page.locator('[data-room-list]').getByRole('heading',{name:'Chambre 101',exact:true}).waitFor({timeout:6000});A.equal(await page.locator('[data-room-list] h2').count(),1);
   A.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   await page.getByRole('button',{name:'Chambres disponibles dès maintenant',exact:true}).click();await page.locator('[data-room-list] .produit').nth(2).waitFor({timeout:6000});A.deepEqual(await page.locator('[data-room-list] h2').allTextContents(),['Chambre 101','Chambre 102','Chambre 105']);
   if(process.env.HOTEL_QR_VISUAL){await page.evaluate(async()=>{for(const img of document.querySelectorAll('.arrival-hero img,.hotel-room-card img')){img.loading='eager';await img.decode();}});await page.screenshot({path:process.env.HOTEL_QR_VISUAL,fullPage:true});}
   await page.getByRole('button',{name:'Choisir mes dates',exact:true}).click();await page.evaluate(()=>document.querySelector('[data-availability] [type=submit], [data-availability] button')?.focus());
   await f.locator('[name=kind]').selectOption('hourly');await f.locator('[name=starts]').fill(payload.startsAt.slice(0,16));await f.locator('[name=ends]').fill(payload.endsAt.slice(0,16));await f.locator('[name=guests]').fill('2');await f.getByRole('button').click();
   await page.locator('[data-room-list]').getByRole('heading',{name:'Chambre 101',exact:true}).waitFor({timeout:6000});
   await page.getByRole('button',{name:'Réserver cette chambre'}).click();A.equal(await page.locator('[data-reserver] [name=starts]').inputValue(),payload.startsAt.slice(0,16));
   const [name,...value]=merchant.cookie.split('=');await ctx.addCookies([{name,value:value.join('='),url:s.base}]);await page.goto(s.base+'/hotellerie/#chambres');const general=page.getByRole('button',{name:'QR général de l’hôtel',exact:true});await general.waitFor();A.equal(await general.count(),1);A.equal(await page.getByRole('button',{name:'QR chambre',exact:true}).count(),0);await general.click();await page.getByRole('dialog').getByRole('img',{name:'QR général de l’hôtel'}).evaluate(img=>img.decode());if(process.env.HOTEL_QR_DIALOG)await page.getByRole('dialog').screenshot({path:process.env.HOTEL_QR_DIALOG});
  }
  const day=new Date().toISOString().slice(0,10),next=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  await db.query("UPDATE hotel_activities SET check_in='00:00' WHERE venue_id=$1",[v.id]);
  const tonight={kind:'nightly',startsAt:day+'T00:00:00Z',endsAt:next+'T11:00:00Z',guestsCount:2};
  A.deepEqual(await availability(tonight),['101']);
  const late=await anon.post(pub+'/reservations',{...tonight,roomId:rooms[0].id,guestName:'Arrivée à la réception',guestPhone:'0708123457'});A.equal(late.status,201,JSON.stringify(late.body));A.ok(Date.parse(late.body.data.confirm_by)>Date.now());
  A.equal((await merchant.post('/api/admin/hotel/venues/'+v.id+'/status',{suspended:true})).status,403);
 }finally{await b?.close();await s?.close();await db.end();}
});
