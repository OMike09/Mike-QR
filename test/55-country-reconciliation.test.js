'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Régularisation PDG, confirmation et retrait explicites, sans activation du multipays',async()=>{
 const db=await freshDatabase();let s;
 try{
  const pdg=await createUser(db,{username:'pdg.reg',displayName:'PDG',admin:true});
  const manager=await createUser(db,{username:'gestion.reg',displayName:'Gestionnaire',roles:['platform_manager']});
  const merchant=await createUser(db,{username:'marchand.reg',displayName:'Marchand',roles:['merchant']});
  await db.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[merchant,manager]);
  const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Établissement test','regularisation-fixture','maquis','active') RETURNING id",[merchant]);
  const {rows:[g]}=await db.query(`WITH b AS (INSERT INTO qr_gallery_blobs(fingerprint,image) VALUES($1,decode('0102','hex')) RETURNING id) INSERT INTO qr_gallery_entries(actor_id,name,category,blob_id,state) SELECT $2,'Historique','Test',id,'pending' FROM b RETURNING id`,['0'.repeat(64),pdg]);
  s=await startServer(db);const login=async identifier=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);return c;};
  const admin=await login('pdg.reg'),gestion=await login('gestion.reg'),api='/api/admin/country-reconciliation';
  A.equal((await client(s.base).get(api)).status,401);A.equal((await gestion.get(api)).status,403);
  const liste=(await admin.get(api)).body.data;A.equal(liste.countries.length,4);A.equal(liste.users.length,2);A.equal(liste.gallery.length,1);
  const val={confirm:true,expectedCountry:null,expectedManager:manager,reason:'Vérifié dans le dossier'};
  A.equal((await admin.put(api+'/manager/'+manager,{...val,countryCode:'BF',confirm:false})).status,400);
  A.equal((await admin.put(api+'/manager/'+manager,{...val,countryCode:'BF'})).status,200);
  A.equal((await admin.put(api+'/merchant/'+merchant,{...val,countryCode:'CI'})).body.code,'COUNTRY_REVIEW_MANAGER_CONFLICT');
  A.equal((await admin.put(api+'/merchant/'+merchant,{...val,countryCode:'CI',detachIncompatible:true})).status,200);
  A.equal((await admin.put(api+'/merchant/'+merchant,{...val,countryCode:'TG',detachIncompatible:true})).status,409);
  A.equal((await admin.put(api+'/gallery/'+g.id,{...val,countryCode:'TG'})).status,200);
  const {rows:[d]}=await db.query('SELECT u.country_code AS compte,u.merchant_manager_id,v.country_code AS lieu,v.status FROM users u JOIN venues v ON v.owner_id=u.id WHERE v.id=$1',[v.id]);
  A.deepEqual(d,{compte:'CI',merchant_manager_id:null,lieu:'CI',status:'active'});
  A.equal((await db.query('SELECT state FROM qr_gallery_entries WHERE id=$1',[g.id])).rows[0].state,'pending');
  A.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE action='country.legacy_qualified'")).rows[0].n,3);
  A.equal((await admin.get('/api/public/registration/options')).body.data.countryRequired,false);
  A.equal((await admin.get(api)).body.data.users.length,0);
 }finally{await s?.close();await db.end();}
});
