'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {createSessionService}=require('../src/modules/auth/sessions');
const {createAuthService}=require('../src/modules/auth/service');
const {validateManagerPassword,validatePassword,hashPassword,verifyPassword}=require('../src/modules/security/passwords');
const ids=['1','2','3'].map(x=>`00000000-0000-4000-8000-00000000000${x}`);
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`CREATE TABLE users(id uuid primary key,status text default 'active',deleted_at timestamptz,concurrent_session_limit int default 1,is_platform_admin boolean default false,display_name text,password_hash text,password_algo text,password_updated_at timestamptz,must_change_password boolean default false);
 CREATE TABLE user_roles(user_id uuid,role_code text);
 CREATE TABLE sessions(id uuid primary key default gen_random_uuid(),user_id uuid,venue_id uuid,token_hash text,user_agent text,ip_hash text,created_at timestamptz default now(),last_seen_at timestamptz default now(),idle_expires_at timestamptz,absolute_expires_at timestamptz,revoked_at timestamptz,revoked_reason text);`);
 for (const [i,role] of ['merchant','platform_manager','waiter'].entries()) {
  await db.query('insert into users(id) values($1)',[ids[i]]);
  await db.query('insert into user_roles values($1,$2)',[ids[i],role]);
 }
 // PGlite renvoie les lignes, sans rowCount SELECT à la manière de pg.
 const pool={query:async (...args)=>{const r=await db.query(...args);return {...r,rowCount:r.rows.length||r.affectedRows||0};}};
 const config={sessionIdleMinutes:30,sessionMaxHours:12};
 return {pool,sessions:createSessionService({pool,config}), config};
}

test('marchands et gestionnaires : seules les interactions prolongent ; l’expiration libère la connexion',async t=>{
 const {pool,sessions}=await fixture(t);
 for (const id of ids.slice(0,2)) {
  const {token,session}=await sessions.create(id,{},pool);
  const sid=session.id;
  const age=mins=>pool.query("update sessions set last_seen_at=now()-($2||' minutes')::interval,idle_expires_at=now()+interval '20 minutes' where id=$1",[sid,mins]);
  await age(9);
  const before=await sessions.verify(token);
  assert.equal(before.interaction_idle,true);
  assert.deepEqual((await sessions.verify(token)).interaction_deadline,before.interaction_deadline);
  const after=await sessions.recordInteraction(sid);
  assert.ok(after>before.interaction_deadline);
  await age(10);
  assert.equal(await sessions.verify(token),null);
  assert.equal(await sessions.recordInteraction(sid),null);
  assert.notEqual((await sessions.create(id,{existingToken:token},pool)).token,token);
 }
 const staff=await sessions.create(ids[2],{},pool);
 await pool.query("update sessions set last_seen_at=now()-interval '11 minutes' where id=$1",[staff.session.id]);
 assert.equal((await sessions.verify(staff.token)).interaction_idle,false);
 assert.equal(await sessions.recordInteraction(staff.session.id),null);
});

test('validation : exactement huit, catégories obligatoires, autres comptes inchangés',()=>{
 assert.equal(validateManagerPassword('R7!K2M9Q').ok,true);
 for (const invalid of ['123456','r7!k2m9q','RA!KPMXQ','R7AK2M9Q','R7!K2M9','R7!K2M9QQ','R7!K2M9 ','R7!K2M9Q\n']) assert.equal(validateManagerPassword(invalid).ok,false,invalid);
 assert.equal(validatePassword('123456').ok,true);
 assert.equal(validatePassword('R7!K2M9Q').ok,false);
});

test('l’ancien mot de passe reste utilisable pour le changement ; nouveau format obligatoire côté serveur',async t=>{
 const {pool,sessions,config}=await fixture(t);
 const auth=createAuthService({pool,sessions,config});
 const oldHash=await hashPassword('123456');
 await pool.query('update users set password_hash=$1 where id=$2',[oldHash,ids[1]]);
 await assert.rejects(auth.changePassword(ids[1],{currentPassword:'123456',newPassword:'234567'}),/8 caractères/);
 assert.equal((await pool.query('select password_hash from users where id=$1',[ids[1]])).rows[0].password_hash,oldHash);
 await auth.changePassword(ids[1],{currentPassword:'123456',newPassword:'R7!K2M9Q'});
 const {rows:[row]}=await pool.query('select password_hash from users where id=$1',[ids[1]]);
 assert.equal(await verifyPassword('R7!K2M9Q',row.password_hash),true);
 assert.equal(await verifyPassword('123456',row.password_hash),false);
});
