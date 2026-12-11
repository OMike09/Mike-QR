'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Réinitialisation Marchand : portée pays et portefeuille, parcours existant et code à usage unique',async()=>{
 const db=await freshDatabase();const prev=process.env.KLEAN_COUNTRIES_TEST;process.env.KLEAN_COUNTRIES_TEST='1';let s;
 try{
 const manager=await createUser(db,{username:'gestion.reset',displayName:'Gestionnaire BF',roles:['platform_manager']});await db.query("UPDATE users SET country_code='BF' WHERE id=$1",[manager]);
 const fixtures={};for(const [nom,code] of [['local','BF'],['hors','CI'],['sans','BF']]){
   const id=await createUser(db,{username:'marchand.'+nom,displayName:'Marchand '+nom,roles:['merchant']});
   await db.query('UPDATE users SET country_code=$2,merchant_manager_id=$3 WHERE id=$1',[id,code,nom==='sans'?null:manager]);
   await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,country_code) VALUES($1,$2,$3,'maquis','active',$4)",[id,nom,'reset-'+nom,code]);fixtures[nom]=id;
 }
 s=await startServer(db);const connexion=async identifier=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);return c;};
 const gestion=await connexion('gestion.reset'),ancien=await connexion('marchand.local');const route=id=>`/api/admin/merchants/${id}/reset-access`;
 A.equal((await gestion.post(route(fixtures.local),{confirm:true})).status,403);
 await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed) VALUES($1,'merchants.reset_access',true)",[manager]);
 A.equal((await gestion.post(route(fixtures.hors),{confirm:true})).status,404);A.equal((await gestion.post(route(fixtures.sans),{confirm:true})).status,404);
 A.equal((await gestion.post(route(fixtures.local),{})).body.code,'RESET_CONFIRMATION_REQUIRED');
 const {rows:[avant]}=await db.query('SELECT id,status,country_code,merchant_manager_id FROM users WHERE id=$1',[fixtures.local]);
 const reset=await gestion.post(route(fixtures.local),{confirm:true});A.equal(reset.status,200,JSON.stringify(reset.body));const {code,validiteMinutes}=reset.body.data;A.match(code,/^\d{6}$/);A.equal(validiteMinutes,30);
 A.equal((await ancien.get('/api/auth/me')).status,401);
 const nouveau=client(s.base),identifier='marchand.local';
 A.equal((await nouveau.post('/api/auth/login',{identifier,password:code})).body.data.managerResetRequired,true);
 const password=code==='793462'?'482915':'793462';
 A.equal((await nouveau.post('/api/auth/manager-reset/confirm',{identifier,code,password})).status,200);
 A.equal((await nouveau.post('/api/auth/manager-reset/confirm',{identifier,code,password})).status,400);
 A.equal((await nouveau.post('/api/auth/login',{identifier,password})).status,200);
 const {rows:[apres]}=await db.query('SELECT id,status,country_code,merchant_manager_id FROM users WHERE id=$1',[fixtures.local]);A.deepEqual(apres,avant);
 A.equal((await db.query("SELECT count(*)::int n FROM audit_log WHERE entity_id=$1 AND action IN ('merchant.access_reset','merchant.reset_completed')",[fixtures.local])).rows[0].n,2);
 const expire=await gestion.post(route(fixtures.local),{confirm:true});A.equal(expire.status,200);
 await db.query("UPDATE manager_password_resets SET expires_at=now()-interval '1 second' WHERE user_id=$1",[fixtures.local]);
 A.equal((await nouveau.post('/api/auth/manager-reset/confirm',{identifier,code:expire.body.data.code,password:'584163'})).status,400);

 }finally{if(prev===undefined)delete process.env.KLEAN_COUNTRIES_TEST;else process.env.KLEAN_COUNTRIES_TEST=prev;await s?.close();await db.end();}
});
