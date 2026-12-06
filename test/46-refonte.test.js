'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const {freshDatabase,startServer,client,createUser,TEST_PASSWORD}=require('./helpers');
test('Crédit multi-lignes, remboursement dédupliqué et reçu journalier',async t=>{
 const pool=await freshDatabase();t.after(()=>pool.end());const server=await startServer(pool);t.after(()=>server.close());
 const owner=await createUser(pool,{email:'credit-owner@example.com',username:'creditowner',displayName:'Propriétaire crédit',roles:['merchant']});
 const {rows:[v]}=await pool.query(`INSERT INTO venues(name,slug,venue_type,owner_id,status) VALUES('Test Crédit','test-credit','maquis',$1,'active') RETURNING id`,[owner]);
 const {rows:[p]}=await pool.query(`INSERT INTO products(venue_id,name,price_xof) VALUES($1,'Jus test',750) RETURNING id`,[v.id]);
 const c=client(server.base);const login=await c.post('/api/auth/login',{identifier:'creditowner',password:TEST_PASSWORD});assert.equal(login.status,200,JSON.stringify(login.body));
 const root=`/api/venues/${v.id}/credits`;const create=await c.post(root,{requestKey:randomUUID(),customer:'Client test',items:[{productId:p.id,quantity:2},{productId:p.id,quantity:1}]});assert.equal(create.status,201,JSON.stringify(create.body));const id=create.body.data.id;
 const before=await c.get('/api/merchant/dashboard');assert.equal(before.status,200,JSON.stringify(before.body));assert.equal(Number(before.body.data.encaisseJour),0);
 const payment={requestKey:randomUUID(),amount:1000,method:'cash'};const paid=await c.post(`${root}/${id}/payments`,payment);assert.equal(paid.status,201,JSON.stringify(paid.body));assert.equal((await c.post(`${root}/${id}/payments`,payment)).status,200);
 assert.equal((await c.post(`${root}/${id}/payments`,{...payment,amount:2000,requestKey:randomUUID()})).status,409);
 const detail=await c.get(`${root}/${id}`);assert.equal(detail.body.data.items.length,2);assert.equal(detail.body.data.balance,1250);assert.equal(detail.body.data.payments.length,1);
 const daily=await c.get('/api/merchant/daily-receipts');assert.equal(daily.status,200,JSON.stringify(daily.body));assert.equal(Number(daily.body.data.days[0].total),1000);
});

test('QR Gallerie : demande privée, publication PDG et référence stable',async t=>{
 const pool=await freshDatabase();t.after(()=>pool.end());const server=await startServer(pool);t.after(()=>server.close());
 const owner=await createUser(pool,{email:'gallery-owner@example.com',username:'galleryowner',displayName:'Propriétaire galerie',roles:['merchant']});
 await createUser(pool,{email:'gallery-admin@example.com',username:'galleryadmin',displayName:'PDG galerie',admin:true});
 await pool.query(`INSERT INTO venues(name,slug,venue_type,owner_id,status) VALUES('Test Galerie','test-galerie','maquis',$1,'active')`,[owner]);
 const shop=client(server.base),admin=client(server.base),publicClient=client(server.base),root='/api/qr-gallery';
 for(const [c,identifier] of [[shop,'galleryowner'],[admin,'galleryadmin']])assert.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);
 const data=await require('sharp')({create:{width:40,height:40,channels:3,background:'#e6b921'}}).png().toBuffer();
 const submission=await shop.post(root+'/requests',{name:'Jus test',category:'Boissons',image:'data:image/png;base64,'+data.toString('base64')});assert.equal(submission.status,201,JSON.stringify(submission.body));
 assert.equal((await shop.get(root+'/admin')).status,403);assert.deepEqual((await shop.get(root)).body.data,[]);
 const pending=(await admin.get(root+'/admin')).body.data[0];assert.equal(pending.id,submission.body.data.id);assert.equal((await publicClient.get(root+'/image/'+pending.blob_id)).status,404);
 const approved=await admin.post(root+'/admin/publish',{id:pending.id,name:pending.name,category:pending.category});assert.equal(approved.status,200,JSON.stringify(approved.body));
 const found=(await shop.get(root+'?q=jus')).body.data[0];assert.equal(found.id,pending.id);assert.match((await publicClient.get(found.imageUrl)).headers.get('content-type'),/image\/webp/);
 const withdrawal=await admin.post(root+'/admin/'+pending.id+'/decision',{state:'withdrawn',reason:'Image retirée du catalogue de test'});assert.equal(withdrawal.status,200,JSON.stringify(withdrawal.body));assert.deepEqual((await shop.get(root)).body.data,[]);assert.equal((await publicClient.get(found.imageUrl)).status,200);
});

test('Cadrage produit validé et transmis au menu QR',async t=>{
 const pool=await freshDatabase();t.after(()=>pool.end());const server=await startServer(pool);t.after(()=>server.close());
 const owner=await createUser(pool,{email:'framing@example.com',username:'framing-test',displayName:'Cadrage test',roles:['merchant']});
 const {rows:[v]}=await pool.query(`INSERT INTO venues(name,slug,venue_type,owner_id,status) VALUES('Test Cadrage','test-cadrage','maquis',$1,'active') RETURNING id`,[owner]);
 await pool.query(`INSERT INTO qr_codes(venue_id,public_code,kind,label) VALUES($1,'cadragetestqr','venue','Accueil')`,[v.id]);
 const c=client(server.base);assert.equal((await c.post('/api/auth/login',{identifier:'framing-test',password:TEST_PASSWORD})).status,200);
 const product={name:'Produit test',price:500,imageFraming:{fit:'cover',x:80,y:20}};
 const made=await c.post('/api/merchant/products',product);assert.equal(made.status,201,JSON.stringify(made.body));
 const bad=await c.patch('/api/merchant/products/'+made.body.data.id,{imageFraming:{fit:'cover',x:120,y:0}});assert.equal(bad.status,400);
 const menu=await client(server.base).get('/api/public/qr/cadragetestqr');assert.equal(menu.status,200,JSON.stringify(menu.body));assert.deepEqual(menu.body.data.categories[0].products[0].imageFraming,product.imageFraming);
});

test('Popularité manuelle : ordre des produits sans exposer de quantités vendues',async t=>{
 const pool=await freshDatabase();t.after(()=>pool.end());const server=await startServer(pool);t.after(()=>server.close());
 const owner=await createUser(pool,{username:'rank-owner',displayName:'Chef classement',roles:['merchant']});
 const {rows:[v]}=await pool.query(`INSERT INTO venues(name,slug,venue_type,owner_id,status) VALUES('Test Rang','test-rang','maquis',$1,'active') RETURNING id`,[owner]);
 await pool.query(`INSERT INTO qr_codes(venue_id,public_code,kind,label) VALUES($1,'rankmanqrtest','venue','Accueil')`,[v.id]);
 const {rows:[newProduct,best]}=await pool.query(`INSERT INTO products(venue_id,name,price_xof) VALUES($1,'A Nouveau',500),($1,'Z Sélectionné',500) RETURNING id`,[v.id]);
 const c=client(server.base);assert.equal((await c.post('/api/auth/login',{identifier:'rank-owner',password:TEST_PASSWORD})).status,200);
 const configured=await c.post('/api/merchant/menu-popularity',{mode:'manual',period:30,top:10,ids:[best.id]});assert.equal(configured.status,200,JSON.stringify(configured.body));
 const load=async()=>{const r=await client(server.base).get('/api/public/qr/rankmanqrtest');assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data.categories[0].products;};
 let products=await load();assert.deepEqual(products.map(p=>p.id),[best.id,newProduct.id]);assert.equal(products[0].popular,true);assert.ok(!Object.hasOwn(products[0],'quantity'));
 const auto=await c.post('/api/merchant/menu-popularity',{mode:'automatic',period:7,top:10,ids:[]});assert.equal(auto.status,200,JSON.stringify(auto.body));
 products=await load();assert.equal(products.length,2);assert.ok(products.every(p=>!p.popular));
 async function sale(product,qty,status,days,paid){const key=randomUUID();const {rows:[o]}=await pool.query(`INSERT INTO orders(venue_id,reference,idempotency_key,status,subtotal_xof,total_xof,payment_status) VALUES($1,$2,$3,$4,$5,$5,$6) RETURNING id`,[v.id,'R-'+key.slice(0,12),key,status,500*qty,paid?'paid':'unpaid']);await pool.query(`INSERT INTO order_items(order_id,product_id,product_name,unit_price_xof,quantity,line_total_xof) VALUES($1,$2,'Fixture',500,$3,500*$3::integer)`,[o.id,product,qty]);if(paid)await pool.query(`INSERT INTO cash_receipts(order_id,venue_id,amount_xof,received_at) VALUES($1,$2,$3,now()-make_interval(days=>$4))`,[o.id,v.id,500*qty,days]);}
 await sale(newProduct.id,2,'served',0,true);await sale(best.id,22,'cancelled',0,true);await sale(best.id,21,'served',0,false);await sale(best.id,20,'served',10,true);
 products=await load();assert.equal(products[0].id,newProduct.id);assert.equal(products[0].popular,true);assert.ok(!products[1].popular);

});

test('Droits d’encaissement indépendants et appliqués aux requêtes directes',async t=>{
 const pool=await freshDatabase();t.after(()=>pool.end());const server=await startServer(pool);t.after(()=>server.close());
 const owner=await createUser(pool,{username:'cash-owner',displayName:'Propriétaire caisse',roles:['merchant']});
 const member=await createUser(pool,{username:'cash-member',displayName:'Membre caisse',roles:['waiter']});
 const {rows:[v]}=await pool.query(`INSERT INTO venues(name,slug,venue_type,owner_id,status) VALUES('Test Caisse','test-caisse','maquis',$1,'active') RETURNING id`,[owner]);
 await pool.query(`INSERT INTO venue_members(venue_id,user_id,role_code,status) VALUES($1,$2,'waiter','active')`,[v.id,member]);
 const c=client(server.base),m=client(server.base);for(const [session,identifier] of [[c,'cash-owner'],[m,'cash-member']])assert.equal((await session.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);
 const path='/api/merchant/cash-visibility',daily='/api/merchant/daily-receipts',dashboard='/api/merchant/dashboard';
 const grant=async (day,total)=>{const r=await c.post(path,{daily:true,total:true,grants:[{id:member,daily:day,total}]});assert.equal(r.status,200,JSON.stringify(r.body));};
 assert.equal((await m.get(path)).status,403);await grant(true,false);
 let r=await m.get(dashboard);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(Number(r.body.data.encaisseJour),0);assert.equal(r.body.data.encaisse,null);
 assert.equal((await m.get(daily+'?from=2026-01-01&to=2026-12-31')).status,200);assert.equal((await m.get(daily+'?from=2026-12-31&to=2026-01-01')).status,400);
 await grant(false,true);r=await m.get(dashboard);assert.equal(r.body.data.encaisseJour,null);assert.equal(Number(r.body.data.encaisse),0);assert.equal((await m.get(daily)).status,403);
 assert.equal((await c.get(daily)).status,200);
});
