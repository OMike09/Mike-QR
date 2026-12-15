'use strict';
const A=require('node:assert/strict'),{test}=require('node:test');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Bloquer, débloquer et supprimer QR table, établissement et demandes de chambre',async()=>{
 const db=await freshDatabase();let s;
 try{
 const owner=await createUser(db,{username:'audit.marchand',displayName:'Audit Marchand',roles:['merchant']});
 const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,ordering_enabled) VALUES($1,'Bar test','bar-audit','bar','active',true) RETURNING id",[owner]);
 const {rows:[t]}=await db.query("INSERT INTO service_points(venue_id,label,number) VALUES($1,'Table 01',1) RETURNING id",[v.id]);
 await db.query("INSERT INTO qr_codes(venue_id,service_point_id,public_code,kind) VALUES($1,$2,'auditqrtable','table')",[v.id,t.id]);
 const {rows:[p]}=await db.query("INSERT INTO products(venue_id,name,price_xof,track_stock,stock_quantity) VALUES($1,'Jus test',500,true,3) RETURNING id",[v.id]);
 s=await startServer(db);const route='/api/public/qr/auditqrtable';
 function visitor(){const cookies=new Map();return async(path,method='GET',body)=>{const r=await fetch(s.base+path,{method,headers:{cookie:[...cookies.values()].join('; '),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});for(const line of r.headers.getSetCookie()){const pair=line.split(';')[0];cookies.set(pair.split('=')[0],pair);}return {status:r.status,body:await r.json()};};}
 const a=visitor(),b=visitor(),merchant=client(s.base);A.equal((await merchant.post('/api/auth/login',{identifier:'audit.marchand',password:TEST_PASSWORD})).status,200);
 const jpg='data:image/jpeg;base64,'+(await require('sharp')({create:{width:700,height:260,channels:3,background:'#252831'}}).jpeg().toBuffer()).toString('base64');
 const saved=await merchant.patch('/api/merchant/venue',{coverSignature:'Vivre le prestige à tous les prix',cover:jpg});A.equal(saved.status,200,JSON.stringify(saved.body));
 await db.query("INSERT INTO qr_codes(venue_id,public_code,kind) VALUES($1,'auditcover','venue')",[v.id]);
 const chromium=require('playwright').chromium,browser=await chromium.launch();try{
  for(const width of [360,430]){const page=await browser.newPage({viewport:{width,height:780}});page.on('pageerror',e=>console.log('BROWSER',e.message));await page.goto(s.base+'/q/auditcover');const sig=page.getByText('Vivre le prestige à tous les prix',{exact:true});await sig.waitFor({timeout:5000});A.ok((await page.locator('#couverture').boundingBox()).height>=164);await page.close();}
 }finally{await browser.close();}
 const list=(await merchant.get('/api/venues/'+v.id+'/qr-codes')).body.data;const q=list.find(x=>x.service_point_id===t.id);A.ok(q);
 const edit='/api/venues/'+v.id+'/tables/'+t.id+'/qr-code';
 for(const [action,state] of [['block',404],['unblock',200],['delete',404]]){
  const done=await merchant.patch(edit,{action,qrId:q.id});A.equal(done.status,200,JSON.stringify(done.body));A.equal((await a(route)).status,state);
 }
 const {rows:[h]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel test','hotel-audit','hotel','active') RETURNING id",[owner]);
 const {rows:[room]}=await db.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,'101',2,10000,'available') RETURNING id",[h.id]);
 const general='/api/venues/'+h.id+'/hotel/arrival-qr',check='/api/public/hotel/hotel-audit/arrival-check?a=';A.equal((await a(check+'1')).status,200);
 for(const [action,state] of [['block',404],['unblock',200],['rotate',404]]){const r=await merchant.patch(general,{action});A.equal(r.status,200,JSON.stringify(r.body));A.equal((await a(check+'1')).status,state);}
 const {rows:[arrival]}=await db.query('SELECT arrival_qr_token FROM hotel_activities WHERE venue_id=$1',[h.id]);A.equal((await a(check+arrival.arrival_qr_token)).status,200);
 const roomQr='/api/venues/'+h.id+'/hotel/rooms/'+room.id+'/service-qr',identity=id=>'/api/public/hotel-room/'+id+'/identity';
 A.equal((await a(identity(room.id))).status,200);
 for(const [action,state] of [['block',404],['unblock',200],['rotate',404]]){
  const done=await merchant.patch(roomQr,{action});A.equal(done.status,200,JSON.stringify(done.body));A.equal((await a(identity(room.id))).status,state);
 }
 const {rows:[rotated]}=await db.query('SELECT service_qr_token FROM hotel_rooms WHERE id=$1',[room.id]);A.equal((await a(identity(rotated.service_qr_token))).status,200);
 A.equal((await merchant.patch(roomQr,{action:'delete'})).status,200);A.equal((await a(identity(rotated.service_qr_token))).status,404);
 await db.query("UPDATE qr_codes SET is_active=false,deleted_at=now() WHERE public_code='auditcover'");const pub='/api/venues/'+v.id+'/qr-public';const created=await merchant.post(pub,{});A.equal(created.status,201,JSON.stringify(created.body));
 const publicCode=created.body.data.publicCode;for(const [action,status] of [['block',404],['unblock',200],['delete',404]]){const change=await merchant.patch(pub,{action,qrId:created.body.data.id});A.equal(change.status,200,JSON.stringify(change.body));A.equal((await a('/api/public/qr/'+publicCode)).status,status);}
 }finally{await s?.close();await db.end();}
});
