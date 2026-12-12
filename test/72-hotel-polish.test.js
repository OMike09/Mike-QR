'use strict';
const {randomUUID}=require('node:crypto');
const {test}=require('node:test'),A=require('node:assert/strict'),sharp=require('sharp'),decode=require('jsqr');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Hôtel : horaires, conditions, équipements, prix, exports QR et références courtes',async()=>{
 const pool=await freshDatabase();let s,b;
 try{
  const owner=await createUser(pool,{username:'hotel.recette.fiche',displayName:'Réception de recette',roles:['merchant']});
  const {rows:[v]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel des Lagunes','hotel-recette-fiche','hotel','active') RETURNING id",[owner]);
  const {rows:[r]}=await pool.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,hourly_xof,state) VALUES($1,'CHAMBRE 01',2,7000,2000,'available') RETURNING id",[v.id]);
  s=await startServer(pool);const own=client(s.base),anon=client(s.base);A.equal((await own.post('/api/auth/login',{identifier:'hotel.recette.fiche',password:TEST_PASSWORD})).status,200);
  const image=await sharp({create:{width:70,height:70,channels:3,background:'#657eac'}}).png().toBuffer();
  A.equal((await own.put('/api/auth/profile/photo',{photo:'data:image/png;base64,'+image.toString('base64')})).status,200);
  const base='/api/venues/'+v.id+'/hotel',url=s.base+base+'/rooms/'+r.id+'/service-qr';
  b=await require('playwright').chromium.launch();const ctx=await b.newContext({viewport:{width:1440,height:900}});const [name,value]=own.cookie.split('=');await ctx.addCookies([{name,value,url:s.base}]);
  const page=await ctx.newPage();await page.goto(s.base+'/hotellerie/#chambres');
  const photo=page.locator('#etab-carte img[data-personal-avatar]');await photo.waitFor();A.match(await photo.getAttribute('src'),/\/api\/auth\/profile\/photo/);
  await page.getByRole('button',{name:'Modifier',exact:true}).click();const form=page.locator('[data-editer] form');
  await form.getByLabel('Autoriser la réservation à l’heure').uncheck();await form.getByLabel('Wi-Fi',{exact:true}).check();await form.getByLabel('Non-fumeur',{exact:true}).check();await form.getByLabel('Autres équipements').fill('Moustiquaire');await form.getByLabel('Autres conditions').fill('Calme après 22 h');
  if(process.env.HOTEL_POLISH_CAPTURE)await page.screenshot({path:process.env.HOTEL_POLISH_CAPTURE+'-fiche.png',fullPage:true});
  await form.getByRole('button',{name:'Enregistrer la chambre'}).click();await page.getByText('Chambre enregistrée.').waitFor();
  const updated=(await own.get(base+'/rooms')).body.data.rooms[0];A.equal(updated.hourly_xof,null);A.match(updated.equipment,/Wi-Fi.*Moustiquaire/);A.match(updated.room_terms,/Non-fumeur.*Calme/);
  await page.getByRole('button',{name:'Voir le QR code'}).click();const dlg=page.getByRole('dialog');await dlg.getByRole('img').evaluate(img=>img.decode());
  if(process.env.HOTEL_POLISH_CAPTURE)await page.screenshot({path:process.env.HOTEL_POLISH_CAPTURE+'-qr.png'});
  for(const [format,mime] of [['png','image/png'],['svg','image/svg+xml'],['pdf','application/pdf']]){
   const response=await ctx.request.get(url+'?format='+format);A.equal(response.status(),200);A.ok(response.headers()['content-type'].startsWith(mime));
   const body=await response.body();if(format==='png'){const t=await sharp(body).ensureAlpha().raw().toBuffer({resolveWithObject:true});A.match(decode(new Uint8ClampedArray(t.data),t.info.width,t.info.height).data,/\/chambre\/\?r=/);}if(format==='pdf')A.equal(body.subarray(0,4).toString(),'%PDF');
  }
  const pub='/api/public/hotel/hotel-recette-fiche',iso=t=>new Date(t).toISOString().replace(/\.\d{3}Z$/,'Z');
  const hourly={roomId:r.id,kind:'hourly',startsAt:iso(Date.now()+3600000),endsAt:iso(Date.now()+7200000)};
  A.equal((await anon.post(pub+'/quote',hourly)).status,400);
  const mobile=await b.newPage({viewport:{width:390,height:844}});await mobile.goto(s.base+'/hotel/?e=hotel-recette-fiche&a=1');
  await mobile.getByRole('button',{name:'Réserver cette chambre'}).click();const booking=mobile.locator('[data-reserver] form');
  await booking.getByText('Vos coordonnées',{exact:true}).waitFor();
  if(process.env.SCREENS24)await booking.screenshot({path:process.env.SCREENS24+'-formulaire.png'});
  await booking.locator('[name=guestName]').fill('Client Recette');await booking.locator('[name=guestPhone]').fill('0708123456');await booking.getByRole('button',{name:'Vérifier et voir le prix'}).click();
  const total=booking.locator('[data-quote] strong');await total.waitFor({timeout:7000});A.match(await total.innerText(),/7\s?000/);A.equal(await total.evaluate(n=>getComputedStyle(n).color),'rgb(163, 33, 33)');
  if(process.env.HOTEL_POLISH_CAPTURE)await booking.screenshot({path:process.env.HOTEL_POLISH_CAPTURE+'-prix.png'});
  await booking.getByRole('button',{name:'Envoyer la demande'}).click();await mobile.getByRole('heading',{name:'Demande envoyée'}).waitFor();
  await mobile.getByText('En attente de confirmation par l’hôtel',{exact:true}).waitFor();await mobile.getByRole('button',{name:'Copier la référence'}).waitFor();
  if(process.env.SCREENS24)await mobile.locator('.hotel-confirm').screenshot({path:process.env.SCREENS24+'-confirmation.png'});
  const {rows:[stay]}=await pool.query('SELECT reference FROM hotel_room_schedule WHERE room_id=$1',[r.id]);A.match(stay.reference,/^HT-(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*[0-9])[A-Z0-9]{6}$/);
  await pool.query("UPDATE hotel_room_schedule SET state='confirmed',checked_in_at=now() WHERE reference=$1",[stay.reference]);
  const endpoint='/api/public/hotel-room/'+r.id+'/requests',data={reference:stay.reference,kind:'towels',message:'Deux serviettes',key:randomUUID()};
  A.equal((await anon.post(endpoint,data)).status,400);
  A.equal((await anon.post(endpoint,{...data,phone:'0708123499'})).status,403);
  A.equal((await anon.post(endpoint,{...data,phone:'07 08 12 34 56'})).status,201);
 }finally{await b?.close();await s?.close();await pool.end();}
});
