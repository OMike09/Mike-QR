'use strict';
const {randomInt,randomBytes,createHmac}=require('node:crypto');
const {withTransaction}=require('../../db/pool');
const {hashPassword,verifyPassword,validatePassword,validateManagerPassword}=require('../security/passwords');
const {badRequest,forbidden,notFound,tooMany}=require('../../http/http');
const config=require('../../config');
const role="EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='platform_manager')";
async function audit(db,actor,id,action,summary,requestId){
 await db.query("INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,request_id) VALUES($1,$2,$3,'user',$4,$5,$6)",[actor?.userId||null,actor?.displayName||'Gestionnaire',action,id,summary,requestId]);
}
async function invalidate(db,id){
 await db.query("UPDATE sessions SET revoked_at=now(),revoked_reason='password_reset' WHERE user_id=$1 AND revoked_at IS NULL",[id]);
 await db.query("UPDATE one_time_tokens SET used_at=now() WHERE user_id=$1 AND purpose='password_reset' AND used_at IS NULL",[id]);
 if((await db.query("SELECT to_regclass('user_password_extras') AS t")).rows[0].t)await db.query('DELETE FROM user_password_extras WHERE user_id=$1',[id]);
}
const modePays=require('../countries/service').modeRecette;
const marchand="EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant')";
async function issue(pool,{id,actor,requestId,merchant=false}){
 if((merchant?!modePays()||!(actor?.isPlatformAdmin||actor?.roles?.includes('platform_manager')&&actor.can('merchants.reset_access')):!actor?.isPlatformAdmin) || id===actor.userId)throw forbidden('Action réservée au PDG.');
 return withTransaction(pool,async db=>{
  if(merchant)await require('../admin/merchant-scope').verifierMarchand(db,id,actor,true);
  const {rows:[u]}=await db.query(`SELECT id, username,email,display_name,is_platform_admin FROM users u WHERE id=$1 AND deleted_at IS NULL AND ${merchant?marchand+" AND (status IN ('active','activated') OR (status='blocked' AND status_reason='login_failures'))":role} FOR UPDATE`,[id]);
  if(!u)throw notFound(merchant?'Marchand actif introuvable.':'Gestionnaire introuvable.');
  if(u.is_platform_admin)throw forbidden('Le compte principal est protégé.');
  await db.query('SELECT pg_advisory_xact_lock(69098)');
  let code,fingerprint;
  do {
   code=String(randomInt(1000000)).padStart(6,'0');
   fingerprint=createHmac('sha256',config.tokenSecret).update('manager-reset-v1:'+code).digest('hex');
  }while((await db.query('SELECT 1 FROM manager_password_resets WHERE fingerprint=$1',[fingerprint])).rowCount);
  const hash=await hashPassword(code), inaccessible=await hashPassword(randomBytes(32).toString('hex'));
  await db.query("UPDATE users SET password_hash=$2,password_algo='bcrypt',password_updated_at=now(),must_change_password=true,failed_login_count=0,locked_until=NULL WHERE id=$1",[id,inaccessible]);
  await invalidate(db,id);
  await db.query("INSERT INTO manager_password_resets(user_id,code_hash,fingerprint,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes') ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,fingerprint=excluded.fingerprint,expires_at=excluded.expires_at,used_at=NULL,attempts=0,blocked_until=NULL",[id,hash,fingerprint]);
  await audit(db,actor,id,merchant?'merchant.access_reset':'manager.access_reset','Code provisoire émis, anciennes sessions révoquées.',requestId);
  return {code,identifiant:u.username||u.email,nom:u.display_name,validiteMinutes:30};
 });
}
async function confirm(pool,{identifier,code,password,requestId,verifyOnly=false}){
 if(typeof identifier!=='string'||!identifier.trim()||identifier.length>160||typeof code!=='string'||!/^\d{6}$/.test(code)||(!verifyOnly&&(typeof password!=='string'||password.length>72)))throw badRequest('Indiquez votre identifiant et le code provisoire à six chiffres.');
 const result=await withTransaction(pool,async db=>{
  const {rows:[u]}=await db.query(`SELECT id, ${marchand} AS merchant, ${role} AS manager FROM users u WHERE deleted_at IS NULL AND NOT is_platform_admin AND (status IN ('active','activated') OR (status='blocked' AND status_reason='login_failures')) AND (lower(username)=lower($1) OR lower(email)=lower($1)) AND (${role}${modePays()?` OR (${marchand} AND EXISTS(SELECT 1 FROM manager_password_resets t WHERE t.user_id=u.id AND t.used_at IS NULL))`: ''}) ORDER BY id LIMIT 1 FOR UPDATE`,[identifier.trim()]);
  if(!u)return verifyOnly?'normal':'invalid';
  const {rows:[r]}=await db.query(`SELECT *,blocked_until>now() AS blocked,expires_at<=now() AS expired FROM manager_password_resets WHERE user_id=$1`,[u.id]);
  if(!r||r.used_at)return verifyOnly?'normal':'invalid';
  if(r.expired)return 'invalid';
  if(r.blocked)return 'blocked';
  if(!await verifyPassword(code,r.code_hash)){
   const n=r.blocked_until?1:r.attempts+1;
   await db.query("UPDATE manager_password_resets SET attempts=$2,blocked_until=CASE WHEN $2>=5 THEN now()+interval '15 minutes' ELSE NULL END WHERE user_id=$1",[u.id,n]);
   if(n>=5)await audit(db,null,u.id,'manager.reset_locked','Procédure temporairement bloquée après cinq échecs.',requestId);
   return n>=5?'blocked':'invalid';
  }
  if(verifyOnly)return {managerResetRequired:true, managerPassword:u.manager};
  const check=(u.manager?validateManagerPassword:validatePassword)(password);
  if(!check.ok)throw badRequest(check.message,'WEAK_PASSWORD');
  if(code===password)return 'same';
  await db.query("UPDATE users SET password_hash=$2,password_algo='bcrypt',password_updated_at=now(),must_change_password=false,failed_login_count=0,locked_until=NULL,status=CASE WHEN status='blocked' AND status_reason='login_failures' THEN 'active' ELSE status END,status_reason=CASE WHEN status='blocked' AND status_reason='login_failures' THEN '' ELSE status_reason END WHERE id=$1",[u.id,await hashPassword(password)]);
  await db.query('UPDATE manager_password_resets SET used_at=now() WHERE user_id=$1',[u.id]);
  await invalidate(db,u.id);
  await audit(db,{userId:u.id},u.id,u.merchant&&modePays()?'merchant.reset_completed':'manager.reset_completed','Code consommé ; nouveau mot de passe enregistré.',requestId);
  return 'ok';
 });
 if(result==='normal')return null;
 if(result?.managerResetRequired)return result;
 if(result==='blocked')throw tooMany('Trop de tentatives. Réessayez dans 15 minutes.');
 if(result==='same')throw badRequest('Choisissez un mot de passe différent du code provisoire.');
 if(result!=='ok')throw badRequest('Identifiant ou code incorrect, expiré ou déjà utilisé.');
 return {ok:true};
}
async function setPersonal(db,{id,hash,actor,requestId}){
 const {rows:[u]}=await db.query(`SELECT u.id,u.is_platform_admin FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND ${role} FOR UPDATE`,[id]);
 if(!u)throw notFound('Gestionnaire introuvable.');
 if(u.is_platform_admin||actor.userId===id)throw forbidden('Compte principal protégé.');
 await db.query("UPDATE users SET password_hash=$2,password_algo='bcrypt',password_updated_at=now(),must_change_password=false,failed_login_count=0,locked_until=NULL,status=CASE WHEN status='blocked' AND status_reason='login_failures' THEN 'active' ELSE status END,status_reason=CASE WHEN status='blocked' AND status_reason='login_failures' THEN '' ELSE status_reason END WHERE id=$1",[id,hash]);
 await db.query('UPDATE manager_password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',[id]);
 await invalidate(db,id);
 await audit(db,actor,id,'manager.password_set','Mot de passe personnel défini ; sessions et codes provisoires invalidés.',requestId);
}
module.exports={issue,confirm,setPersonal};
