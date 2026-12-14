'use strict';
// Intervention locale par l’opérateur PostgreSQL autorisé. Pas de route web ni de mot de passe prédéfini.
const {randomInt}=require('node:crypto');
const {createInterface}=require('node:readline/promises');
const {hashPassword}=require('../src/modules/security/passwords');
const {withTransaction}=require('../src/db/pool');

function nouveauCode(){
 const communs=new Set(['123456','654321','012345','543210','987654','000000','112233','123123','121212','696969','420420','101010']);
 for(;;){const code=String(randomInt(100000,1000000));if(new Set(code).size>=4&&!communs.has(code))return code;}
}
async function intervention(pool,{identifiant,mode='sessions',appliquer=false,compteAttendu=null}){
 if(typeof identifiant!=='string'||!identifiant.trim()||identifiant.length>160||!['sessions','mot-de-passe'].includes(mode))throw Error('Identifiant ou mode invalide.');
 const username=identifiant.trim();
 return withTransaction(pool,async db=>{
  const {rows}=await db.query(`SELECT id,username,is_platform_admin,status,status_reason,concurrent_session_limit FROM users
    WHERE lower(username)=lower($1) AND deleted_at IS NULL ${appliquer?'FOR UPDATE':''}`,[username]);
  if(rows.length!==1||!rows[0].is_platform_admin)throw Error('Aucun compte administrateur général unique ne correspond à cet identifiant.');
  const u=rows[0];if(compteAttendu&&u.id!==compteAttendu)throw Error('Le compte a changé depuis la vérification. Aucune intervention.');
  const active=['active','activated'].includes(u.status),loginBlocked=u.status==='blocked'&&u.status_reason==='login_failures';
  if(!active&&!(mode==='mot-de-passe'&&loginBlocked))throw Error('Ce compte n’est pas actif. Le script ne réactive pas un compte suspendu ou bloqué administrativement.');
  const {rows:[count]}=await db.query(`SELECT count(*)::int AS n FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND idle_expires_at>now() AND absolute_expires_at>now()`,[u.id]);
  const result={id:u.id,username:u.username,active:count.n,limit:u.concurrent_session_limit};if(!appliquer)return result;
  if(mode==='mot-de-passe'){
   const code=nouveauCode();const hash=await hashPassword(code);
   await db.query(`UPDATE users SET password_hash=$2,password_algo='bcrypt',password_updated_at=now(),must_change_password=true,
      status=CASE WHEN $3 THEN 'active' ELSE status END,status_reason=CASE WHEN $3 THEN '' ELSE status_reason END,
      failed_login_count=0,locked_until=NULL WHERE id=$1`,[u.id,hash,loginBlocked]);
   await db.query('UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',[u.id]);
   for(const [table,sql] of [
    ['user_password_extras','DELETE FROM user_password_extras WHERE user_id=$1'],
    ['admin_session_recovery','DELETE FROM admin_session_recovery WHERE user_id=$1']]){
    if((await db.query('SELECT to_regclass($1) AS present',[table])).rows[0].present)await db.query(sql,[u.id]);
   }
   result.code=code;
  }
  const {rowCount}=await db.query(`UPDATE sessions SET revoked_at=now(),revoked_reason=$2 WHERE user_id=$1 AND revoked_at IS NULL`,[u.id,mode==='mot-de-passe'?'operator_password_reset':'operator_session_revoke']);
  if((await db.query("SELECT to_regclass('order_push_subscriptions') AS present")).rows[0].present)await db.query('DELETE FROM order_push_subscriptions WHERE session_id IN(SELECT id FROM sessions WHERE user_id=$1)',[u.id]);
  await db.query(`INSERT INTO audit_log(actor_label,action,entity_type,entity_id,summary) VALUES('Console hébergement',$1,'user',$2,$3)`,[mode==='mot-de-passe'?'auth.operator_password_reset':'auth.operator_sessions_revoked',u.id,`${rowCount} session(s) révoquée(s) pour ce compte par l’opérateur.`]);
  return {...result,revoked:rowCount};
 });
}
async function main(){
 const args=process.argv.slice(2),[identifiant,mode='sessions',option]=args;
 if(!identifiant||!['sessions','mot-de-passe'].includes(mode)||args.length>3||option!==undefined&&option!=='--appliquer')throw Error('Usage : node tools/recuperer-pdg.js <identifiant> [sessions|mot-de-passe] [--appliquer]');
 if(!process.env.DATABASE_URL)throw Error('DATABASE_URL doit être fournie par l’environnement de l’hébergement.');
 const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000,max:1});
 try{
  const preview=await intervention(pool,{identifiant,mode});console.log(`Compte : ${preview.username} (${preview.id}) · Sessions actives : ${preview.active} · Limite : ${preview.limit}`);
  if(option!=='--appliquer'){console.log('Vérification seule : rien n’a été modifié.');return;}
  if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Un terminal privé interactif est requis. N’utilisez pas les journaux publics de déploiement.');
  const rl=createInterface({input:process.stdin,output:process.stdout});let confirmation;try{confirmation=await rl.question(`Saisissez exactement CONFIRMER ${preview.username} pour appliquer le mode ${mode} : `);}finally{rl.close();}
  if(confirmation!==`CONFIRMER ${preview.username}`){console.log('Annulé : rien n’a été modifié.');return;}
  const r=await intervention(pool,{identifiant,mode,appliquer:true,compteAttendu:preview.id});console.log(`${r.revoked} session(s) révoquée(s). Limite de connexions inchangée.`);
  if(r.code){console.log('Code provisoire (affiché une seule fois) : '+r.code);console.log('Transmettez-le uniquement au titulaire par un canal privé. Changement imposé à la connexion.');}
 }finally{await pool.end();}
}
if(require.main===module)main().catch(e=>{console.error(e.code?'Intervention interrompue : erreur de base ('+e.code+'). Vérifiez la configuration et l’état de la base.':e.message);process.exitCode=1;});
module.exports={intervention};
