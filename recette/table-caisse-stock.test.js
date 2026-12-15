'use strict';
const A=require('node:assert/strict'),{test}=require('node:test');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('QR table → commande → caisse : session réelle, idempotence et stock',async()=>{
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
 const payload={idempotencyKey:'audit-stock-order-1',customerPhone:'0708123456',items:[{productId:p.id,quantity:2}]};
 A.equal((await a(route+'/orders','POST',payload)).status,409);
 A.equal((await a(route)).status,200);A.equal((await b(route)).status,409);
 const placed=await a(route+'/orders','POST',payload);A.equal(placed.status,201,JSON.stringify(placed.body));const o=placed.body.data;
 A.equal(o.orderNumber,o.trackingToken);A.match(o.orderNumber,/^[A-Z0-9]{6}$/);
 A.equal((await a(route+'/orders','POST',payload)).body.data.id,o.id);
 const stock=async()=> (await db.query('SELECT stock_quantity FROM products WHERE id=$1',[p.id])).rows[0].stock_quantity;
 A.equal(await stock(),1);A.equal((await a('/api/public/suivi/'+o.trackingToken)).body.data.order.total,1000);
 A.equal((await b('/api/public/suivi/'+o.trackingToken)).body.data.limited,true);
 A.equal((await b(route)).status,200);const over=await b(route+'/orders','POST',{...payload,idempotencyKey:'audit-stock-order-2'});A.ok([400,409].includes(over.status),JSON.stringify(over));A.equal(await stock(),1);
 const c='/api/venues/'+v.id+'/circuit/'+o.id;
 A.equal((await merchant.post(c+'/servir')).status,409);A.equal((await merchant.post(c+'/accepter')).status,200);A.equal((await merchant.post(c+'/servir')).status,200);A.equal((await merchant.post(c+'/servir')).status,200);
 const {rows:[cash]}=await db.query('SELECT count(*)::int AS n,sum(amount_xof)::int AS total FROM cash_receipts WHERE order_id=$1',[o.id]);A.deepEqual(cash,{n:1,total:1000});
 }finally{await s?.close();await db.end();}
});
