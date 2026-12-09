'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Gestionnaire : mot de passe choisi, code éphémère et même formulaire de connexion',async()=>{
 const db=await freshDatabase(),s=await startServer(db);
 try{
 const admin=await createUser(db,{username:'pdg.mdp',displayName:'PDG',admin:true});
 const manager=await createUser(db,{username:'gestion.mdp',displayName:'Gestion Mdp',roles:['platform_manager']});
 await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed) VALUES($1,'stats.view_platform',true)",[manager]);
 const p=client(s.base),a=client(s.base),m=client(s.base);
 const login=(c,identifier,password)=>c.post('/api/auth/login',{identifier,password});
 assert.equal((await login(p,'pdg.mdp',TEST_PASSWORD)).status,200);assert.equal((await login(m,'gestion.mdp',TEST_PASSWORD)).status,200);
 const path=`/api/admin/managers/${manager}`;
 const snapshot=async()=> (await db.query(`SELECT username,display_name,email,phone,status,(SELECT allowed FROM user_permissions WHERE user_id=u.id AND permission_code='stats.view_platform') AS droit FROM users u WHERE id=$1`,[manager])).rows[0];
 const before=await snapshot();
 assert.equal((await m.patch(path,{newPassword:'484951',confirmPassword:'484951'})).status,403);
 assert.equal((await p.patch(path,{newPassword:'484951',confirmPassword:'484952'})).status,400);
 assert.equal((await p.patch(path,{newPassword:'484951',confirmPassword:'484951'})).status,200);
 assert.equal((await m.get('/api/auth/me')).status,401);assert.equal((await login(m,'gestion.mdp',TEST_PASSWORD)).status,401);assert.equal((await login(m,'gestion.mdp','484951')).status,200);
 const issue=async()=>{const r=await p.post(path+'/reset-access',{});assert.equal(r.status,200);assert.match(r.body.data.code,/^[0-9]{6}$/);return r.body.data.code;};
 const first=await issue(),second=await issue();assert.notEqual(first,second);
 assert.equal((await login(a,'gestion.mdp',first)).status,400);
 await db.query('UPDATE manager_password_resets SET expires_at=now() WHERE user_id=$1',[manager]);
 assert.equal((await login(a,'gestion.mdp',second)).status,400);
 const code=await issue(),pin=code==='051946'?'051947':'051946';
 const probe=await login(a,'gestion.mdp',code);assert.equal(probe.status,200);assert.equal(probe.body.data.managerResetRequired,true);assert.equal((await a.get('/api/auth/me')).status,401);
 const confirm=()=>a.post('/api/auth/manager-reset/confirm',{identifier:'gestion.mdp',code,password:pin});assert.equal((await confirm()).status,200);assert.equal((await confirm()).status,400);
 assert.equal((await login(a,'gestion.mdp',pin)).status,200);assert.deepEqual(await snapshot(),before);
 const {rows}=await db.query("SELECT actor_id,summary FROM audit_log WHERE entity_id=$1 AND action='manager.password_set'",[manager]);assert.equal(rows[0].actor_id,admin);assert.ok(!rows[0].summary.includes('484951'));
 }finally{await s.close();await db.end();}
});
