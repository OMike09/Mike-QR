'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('PDG et gestionnaire : compteurs et listes partagent les règles sans réécrire les commandes',async()=>{
 const pool=await freshDatabase(), serveur=await startServer(pool);
 try{
  const owner=await createUser(pool,{username:'recette.marchand',displayName:'Marchand',roles:['merchant']});
  const manager=await createUser(pool,{username:'recette.gestionnaire',displayName:'Gestionnaire',roles:['platform_manager']});
  await createUser(pool,{username:'recette.pdg',displayName:'PDG',admin:true});
  const {rows:[v]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Établissement recette','etablissement-recette','maquis','active') RETURNING id",[owner]);
  const cases=[['pending','unpaid'],['pending','paid'],['confirmed','unpaid'],['preparing','paid'],['ready','unpaid'],['served','unpaid'],['completed','unpaid'],['cancelled','paid'],['refused','paid'],['served','refunded']];
  const ids=[];
  for(const [i,[statut,paiement]] of cases.entries()) ids.push((await pool.query(`INSERT INTO orders(venue_id,reference,idempotency_key,status,payment_status,subtotal_xof,total_xof,created_at) VALUES($1,$2,$2,$3,$4,1000,1000,now()-$5::interval) RETURNING id`,[v.id,`REC-${i}`,statut,paiement,i===0?'2 days':'1 hour'])).rows[0].id);
  const connexion=async identifier=>{const c=client(serveur.base);assert.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);return c;};
  const pdg=await connexion('recette.pdg'), gestionnaire=await connexion('recette.gestionnaire');
  const url='/api/admin/dashboard';assert.equal((await gestionnaire.get(url+'/orders-open')).status,403);
  await pool.query("INSERT INTO user_permissions(user_id,permission_code,allowed) VALUES($1,'stats.view_platform',true)",[manager]);
  assert.equal((await pdg.put(`/api/admin/merchants/${owner}/responsable`,{managerId:manager})).status,200);
  const lire=async(c,chemin)=>{const r=await c.get(url+chemin);assert.equal(r.status,200,JSON.stringify(r.body));return r.body.data;};
  const marchand=await connexion('recette.marchand');
  const m=(await marchand.get('/api/merchant/dashboard')).body.data;
  assert.deepEqual([m.commandesNouvelles,m.commandesConfirmees],[2,3]);
  for(const role of ['venue_manager','waiter','waitress']){
   const user=await createUser(pool,{username:'recette.'+role,displayName:role,roles:[role]});
   const {rows:[membre]}=await pool.query('INSERT INTO venue_members(venue_id,user_id,role_code) VALUES($1,$2,$3) RETURNING id',[v.id,user,role]);
   const employe=await connexion('recette.'+role);
   const compteurs=`/api/venues/${v.id}/orders/compteurs`;
   const initial=await employe.get(compteurs);
   assert.equal(initial.status,200);
   assert.deepEqual([initial.body.data.nouvelles,initial.body.data.acceptees+initial.body.data.en_preparation+initial.body.data.pretes],[2,3]);
   assert.equal((await marchand.put(`/api/venues/${v.id}/staff/${membre.id}/permissions`,{retirer:['orders.view']})).status,200);
   assert.equal((await employe.get(compteurs)).status,403);
  }
  for(const c of [pdg,gestionnaire]){
   const d=await lire(c,'');assert.equal(d.merchants.active,1);assert.equal(d.orders.confirmed,3);assert.deepEqual([d.orders.total,d.orders.pending,d.orders.pending_24h,d.orders.paid,Number(d.orders.revenue)],[10,2,1,4,3000]);
   const attente=await lire(c,'/orders-open'), payees=await lire(c,'/orders-paid');
   assert.deepEqual(attente.map(x=>x.id).sort(),[ids[0],ids[1]].sort());
   assert.deepEqual(payees.map(x=>x.id).sort(),[3,5,6,9].map(i=>ids[i]).sort());
   assert.equal(payees.find(x=>x.id===ids[5]).payment_status,'unpaid');
   assert.equal(payees.find(x=>x.id===ids[5]).validated_paid,true);
   assert.equal(payees.reduce((s,x)=>s+Number(x.dashboard_amount_xof),0),Number(d.orders.revenue));
   assert.equal((await lire(c,'/orders')).length,10);
  }
  const autre=await createUser(pool,{username:'recette.hors',displayName:'Hors portefeuille',roles:['merchant']});
  const {rows:[autreLieu]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hors portefeuille','hors-confirm','maquis','active') RETURNING id",[autre]);
  await pool.query("INSERT INTO orders(venue_id,reference,idempotency_key,status,payment_status,subtotal_xof,total_xof) VALUES($1,'HORS-001','HORS-001','confirmed','unpaid',1000,1000)",[autreLieu.id]);
  assert.equal((await lire(pdg,'')).orders.confirmed,4);
  assert.equal((await lire(gestionnaire,'')).orders.confirmed,3);
 }finally{await serveur.close();await pool.end();}
});
