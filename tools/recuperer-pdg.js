'use strict';
// Exécution manuelle par l'opérateur habilité, depuis un terminal privé relié à la base.
const {randomBytes,createHash}=require('node:crypto');
const {createPool,withTransaction}=require('../src/db/pool');
async function emettre(pool,username){
 const code=randomBytes(32).toString('base64url');
 await withTransaction(pool,async db=>{
  const {rows:[u]}=await db.query(`SELECT id FROM users WHERE username=$1 AND is_platform_admin AND deleted_at IS NULL AND status='blocked' AND status_reason='login_failures' FOR UPDATE`,[username]);
  if(!u)throw Error('Aucun compte PDG bloqué par échecs ne correspond.');
  await db.query('UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',[u.id]);
  await db.query(`UPDATE sessions SET revoked_at=now(),revoked_reason='pdg_recovery' WHERE user_id=$1 AND revoked_at IS NULL`,[u.id]);
  if((await db.query("SELECT to_regclass('user_password_extras') IS NOT NULL AS present")).rows[0].present)await db.query('DELETE FROM user_password_extras WHERE user_id=$1',[u.id]);
  await db.query(`INSERT INTO one_time_tokens(user_id,purpose,token_hash,expires_at,metadata)
   VALUES($1,'password_reset',$2,now()+interval '30 minutes','{"adminIssued":true}')`,[u.id,createHash('sha256').update(code).digest('hex')]);
  await db.query(`INSERT INTO audit_log(actor_label,action,entity_type,entity_id,summary)
   VALUES('Opérateur base','account.pdg_recovery_issued','user',$1,'Code de récupération du PDG émis depuis un terminal opérateur.')`,[u.id]);
 });
 return code;
}
if(require.main===module){
 const username=process.argv[2];
 if(!process.stdin.isTTY||!process.stdout.isTTY||!username||!process.env.DATABASE_URL){
  console.error('Terminal privé et DATABASE_URL requis. Usage : node tools/recuperer-pdg.js IDENTIFIANT');process.exitCode=1;
 }else{
  const pool=createPool();emettre(pool,username).then(code=>{
   console.log(`Code à usage unique, valable 30 minutes : ${code}\nSaisissez-le sur /reinitialiser/ puis effacez-le du terminal.`);
  }).catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>pool.end());
 }
}
module.exports={emettre};
