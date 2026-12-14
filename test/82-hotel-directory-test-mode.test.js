'use strict';
const A=require('node:assert/strict');const {test}=require('node:test');const {chromium}=require('playwright');const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Annuaire gratuit activable : droits, QR, pass de session, filtres et demande réelle unique',async()=>{
 const db=await freshDatabase();let s,b;
 try{
  const create=(username,role,admin=false)=>createUser(db,{username,displayName:username,roles:[role],admin});
  const pdg=await create('pdg.directory','platform_admin',true),manager=await create('manager.directory','platform_manager'),owner=await create('owner.directory','merchant');
  await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed,reason,granted_by) VALUES($1,'settings.general',true,'Recette',$2)",[manager,pdg]);
  const one=async(q,args)=>(await db.query(q,args)).rows[0];
  const venue=(name,slug,type)=>one("INSERT INTO venues(owner_id,name,slug,venue_type,status,city,address) VALUES($1,$2,$3,$4,'active','Abidjan','Cocody') RETURNING id",[owner,name,slug,type]);
  const qrs={};for(const type of ['bar','restaurant','maquis']){const v=await venue('Table '+type,'directory-'+type,type);const t=await one("INSERT INTO service_points(venue_id,label,number) VALUES($1,'Table 1',1) RETURNING id",[v.id]);qrs[type]='directory'+type;await db.query("INSERT INTO qr_codes(venue_id,service_point_id,public_code,kind) VALUES($1,$2,$3,'table')",[v.id,t.id,qrs[type]]);}
  const publicQrs={};for(const type of ['bar','restaurant','maquis']){const v=await one('SELECT id FROM venues WHERE slug=$1',['directory-'+type]);publicQrs[type]='pubdir'+type;await db.query("INSERT INTO qr_codes(venue_id,public_code,kind) VALUES($1,$2,'venue')",[v.id,publicQrs[type]]);}
  const shop=await venue('Commerce non admis','directory-commerce','shop');await db.query("INSERT INTO qr_codes(venue_id,public_code,kind) VALUES($1,'directoryshop','venue')",[shop.id]);
  const hotel=await venue('Résidence Recette','directory-hotel','hotel');await db.query("UPDATE hotel_activities SET directory_type='residence' WHERE venue_id=$1",[hotel.id]);
  const cat=await one("INSERT INTO hotel_room_categories(venue_id,name) VALUES($1,'Studio') RETURNING id",[hotel.id]);
  const room=await one("INSERT INTO hotel_rooms(venue_id,category_id,name,capacity,nightly_xof,hourly_xof,state) VALUES($1,$2,'Studio 1',2,17000,3000,'available') RETURNING id",[hotel.id,cat.id]);
  s=await startServer(db);const login=async username=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);return c;};
  const pdgClient=await login('pdg.directory'),managerClient=await login('manager.directory'),ownerClient=await login('owner.directory'),outside=client(s.base);
  const api='/api/public/hotel-directory',admin='/api/admin/hotel-directory/preparation';
  A.equal((await pdgClient.get(admin)).body.data.enabled,false);A.equal((await outside.get(api+'/status?qr='+qrs.bar)).body.data.enabled,false);A.equal((await outside.post(api+'/pass',{qr:qrs.bar})).status,404);
  A.equal((await ownerClient.put(admin,{passMinutes:120,enabled:true})).status,403);A.equal((await managerClient.put(admin,{passMinutes:120,priceXof:100,enabled:true})).status,403);
  const launched=process.env.KLEAN_CHROMIUM?{executablePath:process.env.KLEAN_CHROMIUM}:{};b=await chromium.launch(launched);
  const settings=await b.newPage();settings.setDefaultTimeout(10000);const [name,value]=managerClient.cookie.split('=');await settings.context().addCookies([{name,value,url:s.base}]);await settings.goto(s.base+'/admin/#/parametres/general');
  const toggle=settings.getByLabel('Activer le circuit de réservation client (test gratuit)');await toggle.check();settings.once('dialog',d=>d.accept());await settings.getByRole('button',{name:'Enregistrer la préparation'}).click();await settings.getByText('Réglages enregistrés. Circuit ouvert en test gratuit.').waitFor();
  A.equal((await outside.get(api+'/venues')).status,403);A.equal((await outside.post(api+'/pass',{qr:'unknownqr'})).status,404);
  for(const code of Object.values(qrs))A.equal((await outside.get(api+'/status?qr='+code)).body.data.enabled,true);
  A.equal((await outside.get(api+'/status?qr=directoryshop')).body.data.enabled,false);
  A.equal((await outside.post(api+'/pass',{qr:'directoryshop'})).status,404);
  for(const code of Object.values(publicQrs)){const page=await b.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);await page.goto(s.base+'/q/'+code);await page.getByRole('button',{name:'Réserver une chambre',exact:true}).click();await page.getByRole('heading',{name:'Résidence Recette',exact:true}).waitFor();await page.close();}
  const retired=publicQrs.restaurant;await db.query('UPDATE qr_codes SET is_active=false WHERE public_code=$1',[retired]);A.equal((await outside.get(api+'/status?qr='+retired)).body.data.enabled,false);A.equal((await outside.post(api+'/pass',{qr:retired})).status,404);
  const p=await b.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(10000);const jeko=[];p.on('request',r=>{if(new URL(r.url()).hostname.endsWith('jeko.africa'))jeko.push(r.url());});
  await p.goto(s.base+'/q/'+qrs.bar);await p.getByRole('button',{name:'Réserver une chambre',exact:true}).click();await p.getByRole('heading',{name:'Résidence Recette',exact:true}).waitFor();await p.getByText('● Studio · 1',{exact:true}).waitFor();
  const filtered=async q=>p.request.get(s.base+api+'/venues'+q).then(r=>r.json());A.equal((await filtered('?area=Cocody&max=17000&kind=residence')).data.rows.length,1);A.equal((await filtered('?max=10000')).data.rows.length,0);
  await p.getByRole('link',{name:'Voir et réserver'}).click();await p.getByText('Résidence Recette',{exact:true}).first().waitFor();
  const target=s.base+'/api/public/hotel/directory-hotel/reservations?annuaire=1',iso=n=>new Date(n).toISOString().replace(/\.\d{3}Z$/,'Z');
  const payload={roomId:room.id,kind:'hourly',guestName:'Client test',guestPhone:'0708123456',guestsCount:1,startsAt:iso(Date.now()+3600000),endsAt:iso(Date.now()+7200000)};
  A.equal((await p.request.post(target,{data:{...payload,guestPhone:'invalid'}})).status(),400);A.equal((await p.request.get(s.base+api+'/venues')).status(),200);
  const result=await Promise.all([1,2].map(()=>p.request.post(target,{data:payload})));A.deepEqual(result.map(r=>r.status()).sort(),[201,403]);
  const created=(await result.find(r=>r.status()===201).json()).data;A.equal((await outside.post('/api/public/hotel/status',{token:created.token})).body.data.state,'pending');
  A.equal((await ownerClient.get('/api/venues/'+hotel.id+'/hotel/reservations?code='+created.reference)).body.data[0].state,'pending');A.equal((await p.request.get(s.base+api+'/venues')).status(),403);
  await p.request.post(s.base+api+'/pass',{data:{qr:qrs.bar}});A.equal((await p.request.get(s.base+api+'/venues')).status(),200);
  await db.query("UPDATE hotel_directory_test_passes SET expires_at=now()-interval '1 second' WHERE used_at IS NULL");A.equal((await p.request.get(s.base+api+'/venues')).status(),403);
  await p.request.post(s.base+api+'/pass',{data:{qr:qrs.bar}});A.equal((await p.request.get(s.base+api+'/venues')).status(),200);
  A.equal((await pdgClient.put(admin,{passMinutes:120,enabled:false})).status,200);A.equal((await p.request.get(s.base+api+'/venues')).status(),404);
  await pdgClient.put(admin,{passMinutes:120,enabled:true});A.equal((await p.request.get(s.base+api+'/venues')).status(),403);A.deepEqual(jeko,[]);
 }finally{await b?.close();await s?.close();await db.end();}
});
