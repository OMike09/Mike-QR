'use strict';
const assert=require('node:assert/strict');const {test}=require('node:test');const {freshDatabase,startServer,client,createUser,TEST_PASSWORD}=require('./helpers');
test('Ouverture assistée immédiate ; dépôt particulier en attente et validation par le PDG',async()=>{
 const pool=await freshDatabase();let s;try{
 const pdgId=await createUser(pool,{username:'pdg40',displayName:'PDG recette',admin:true});const manager=await createUser(pool,{username:'manager40',displayName:'Gestionnaire recette',roles:['platform_manager']});
 await createUser(pool,{username:'sansdroit40',displayName:'Sans droit',roles:['platform_manager']});
 await pool.query("INSERT INTO user_permissions(user_id,permission_code,allowed,reason,granted_by) SELECT $1,x,true,'Recette',$2 FROM unnest(ARRAY['merchants.validate','merchants.view','platform.manage_venues']) x",[manager,pdgId]);
 s=await startServer(pool);const login=async id=>{const c=client(s.base);assert.equal((await c.post('/api/auth/login',{identifier:id,password:TEST_PASSWORD})).status,200);return c;};
 const pdg=await login('pdg40'),gestion=await login('manager40'),sans=await login('sansdroit40'),publicClient=client(s.base);
 const payload=i=>({displayName:'Responsable '+i,username:'responsable40'+i,venueName:'Restaurant recette '+i,password:'817426',city:'Abidjan'});
 for(const [c,i] of [[pdg,1],[gestion,2]]){const r=await c.post('/api/admin/merchants',payload(i));assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.data.status,'active');assert.equal(r.body.data.venue.status,'active');const access=await client(s.base).post('/api/auth/login',{identifier:payload(i).username,password:'817426'});assert.equal(access.status,200,JSON.stringify(access.body));const {rows:[account]}=await pool.query('SELECT must_change_password FROM users WHERE id=$1',[r.body.data.id]);assert.equal(account.must_change_password,true);}
 assert.equal((await sans.post('/api/admin/merchants',payload(3))).status,403);
 assert.equal((await gestion.post('/api/venues',{name:'Lieu direct 40'})).body.data.status,'active');
 const r=await publicClient.post('/api/public/registration',{venueName:'Maquis inscription 40',venueType:'maquis',ownerName:'Client demande',phone:'0707000011',city:'Abidjan',address:'Cocody',password:'817426',status:'active'});assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.data.status,'pending');
 const id=r.body.data.id;await pool.query('UPDATE users SET merchant_manager_id=$1 WHERE id=$2',[manager,id]);
 for(const route of ['validation','status']){const denied=await gestion.post('/api/admin/merchants/'+id+'/'+route,{status:'active'});assert.equal(denied.status,403);assert.equal(denied.body.code,'ADMIN_ONLY');}
 assert.equal((await publicClient.post('/api/auth/login',{identifier:r.body.data.username,password:'817426'})).status,403);
 assert.equal((await pdg.post('/api/admin/merchants/'+id+'/validation',{})).status,200);const {rows:[v]}=await pool.query('SELECT status FROM venues WHERE id=$1',[r.body.data.venueId]);assert.equal(v.status,'active');
 }finally{await s?.close();await pool.end();}
});
