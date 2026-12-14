'use strict';
const A=require('node:assert/strict');const {test}=require('node:test');const {chromium}=require('playwright');const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('QR table : quota, expiration, activité, libération à la commande et réglage délégué',async()=>{
 const db=await freshDatabase();let s,b;
 try{
  const make=(username,role,admin=false)=>createUser(db,{username,displayName:username,roles:[role],admin});
  const pdg=await make('pdg.table.test','platform_admin',true),manager=await make('gestion.table.test','platform_manager'),owner=await make('marchand.table.test','merchant');await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed,reason,granted_by) VALUES($1,'settings.general',true,'Recette',$2)",[manager,pdg]);
  const one=async(q,args)=>(await db.query(q,args)).rows[0];const v=await one("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Bar de recette','bar-recette-table','bar','active') RETURNING id",[owner]);
  const t=await one("INSERT INTO service_points(venue_id,label,number) VALUES($1,'TABLE 01',1) RETURNING id",[v.id]);await db.query("INSERT INTO qr_codes(venue_id,service_point_id,public_code,kind) VALUES($1,$2,'tabletest38','table'),($1,NULL,'publictest38','venue')",[v.id,t.id]);
  const cat=await one("INSERT INTO categories(venue_id,name) VALUES($1,'Boissons') RETURNING id",[v.id]);const prod=await one("INSERT INTO products(venue_id,category_id,name,price_xof,is_available) VALUES($1,$2,'Eau',500,true) RETURNING id",[v.id,cat.id]);
  s=await startServer(db);const route='/api/public/qr/tabletest38',policy='/api/admin/qr-table-policy',set='/api/admin/hotel-directory/preparation';
  const login=async identifier=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);return c;};const admin=await login('pdg.table.test'),mgr=await login('gestion.table.test'),marchand=await login('marchand.table.test');
  A.equal((await admin.get(policy)).body.data.connection_limit,1);A.equal((await marchand.put(policy,{connectionLimit:2})).status,403);A.equal((await mgr.put(policy,{connectionLimit:0})).status,400);await admin.put(set,{passMinutes:120,enabled:true});
  b=await chromium.launch(process.env.KLEAN_CHROMIUM?{executablePath:process.env.KLEAN_CHROMIUM}:{});const page=async()=>{const p=await b.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(10000);return p;};
  const first=await page(),second=await page();await first.goto(s.base+'/q/tabletest38');await first.getByRole('button',{name:'Rési/Hotel',exact:true}).waitFor();
  if(process.env.KLEAN_SHOTS)await first.screenshot({path:process.env.KLEAN_SHOTS+'/38-1-bouton.png',fullPage:false});
  await second.goto(s.base+'/q/tabletest38');await second.getByText(/Patientez : quelqu’un effectue une commande/).waitFor();if(process.env.KLEAN_SHOTS)await second.screenshot({path:process.env.KLEAN_SHOTS+'/38-3-table-occupee.png',fullPage:false});A.equal(await second.getByRole('button',{name:'Rési/Hotel'}).count(),0);
  const pub=await page();await pub.goto(s.base+'/q/publictest38');await pub.getByText('QR public',{exact:true}).waitFor();await pub.getByRole('button',{name:'Rési/Hotel',exact:true}).waitFor();
  const unavailable=await second.request.post(s.base+'/api/public/hotel-directory/pass',{data:{qr:'tabletest38'}});A.equal(unavailable.status(),409);
  const read=()=>one('SELECT expires_at FROM qr_table_leases WHERE service_point_id=$1 AND expires_at>now() ORDER BY expires_at DESC LIMIT 1',[t.id]);
  const expiry=(await read()).expires_at;A.equal((await first.request.get(s.base+route+'?actualisation=1')).status(),200);A.equal(+(await read()).expires_at,+expiry);
  A.equal((await first.request.post(s.base+route+'/activity',{data:{}})).status(),200);A.ok((await read()).expires_at>expiry);
  const payload={idempotencyKey:'recette38-unique',customerPhone:'0708123456',items:[{productId:prod.id,quantity:1}]};A.equal((await second.request.post(s.base+route+'/orders',{data:payload})).status(),409);
  const ordered=await first.request.post(s.base+route+'/orders',{data:payload});A.equal(ordered.status(),201,await ordered.text());A.equal((await first.request.post(s.base+route+'/orders',{data:payload})).status(),200);
  const token=(await ordered.json()).data.trackingToken;A.ok(token);
  await pub.getByText('Suivre une commande ou une réservation',{exact:true}).click();await pub.getByLabel('Collez votre code privé de suivi').fill('CMD-'+token);await pub.getByRole('button',{name:'Vérifier le statut'}).click();await pub.waitForURL('**/suivi/'+token);A.equal((await pub.request.get(s.base+'/api/public/suivi/'+token)).status(),200);
  await second.reload();await second.getByRole('button',{name:'Rési/Hotel',exact:true}).waitFor();
  await db.query("UPDATE qr_table_leases SET expires_at=now()-interval '1 second' WHERE service_point_id=$1",[t.id]);await second.getByText(/Votre accès à la table est terminé/).waitFor();
  A.equal((await mgr.put(policy,{connectionLimit:2})).body.data.connection_limit,2);const c1=client(s.base),c2=client(s.base),c3=client(s.base);const concurrent=await Promise.all([c1,c2,c3].map(c=>c.get(route)));A.deepEqual(concurrent.map(r=>r.status).sort(),[200,200,409]);
 }finally{await b?.close();await s?.close();await db.end();}
});
