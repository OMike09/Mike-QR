'use strict';
const {badRequest,notFound,conflict}=require('../../http/http');
const {withTransaction}=require('../../db/pool');
const {paysObligatoire}=require('./service');
const profils=`u.deleted_at IS NULL AND NOT u.is_platform_admin AND EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role_code='platform_manager')`;
async function gestionnaire(db,id){
 if(typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))throw badRequest('Gestionnaire invalide.');
 const {rows:[g]}=await db.query(`SELECT u.id,u.country_code,u.status FROM users u WHERE u.id=$1 AND ${profils} FOR UPDATE`,[id]);
 if(!g)throw notFound('Gestionnaire introuvable.');return g;
}
async function trace(db,a,action,type,id,avant,apres){
 await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,before_data,after_data)
 VALUES($1,$2,$3,$4,$5,'Configuration pays',$6,$7)`,[a.userId,a.displayName||'',action,type,id,JSON.stringify(avant),JSON.stringify(apres)]);
}
const gestionnaires=async db=>(await db.query(`SELECT u.id,u.display_name AS name,u.status,u.country_code AS "countryCode" FROM users u WHERE ${profils} ORDER BY u.display_name,u.id`)).rows;
const liste=async db=>(await db.query(`SELECT c.code,c.name,r.manager_id AS "managerId",(SELECT count(*)::int FROM users u WHERE u.country_code=c.code AND u.status='pending' AND u.merchant_manager_id IS NULL AND u.deleted_at IS NULL AND EXISTS(SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id AND ur.role_code='merchant')) AS "pendingUnassigned" FROM platform_countries c LEFT JOIN country_registration_routing r ON r.country_code=c.code WHERE c.is_active ORDER BY c.name`)).rows;
async function affecterPays(pool,{managerId,countryCode,actor}){
 return withTransaction(pool,async db=>{
  const p=await paysObligatoire(db,countryCode),g=await gestionnaire(db,managerId);
  if(g.country_code===p.code)return {managerId,countryCode:p.code};
  const {rows:[impact]}=await db.query(`SELECT EXISTS(SELECT 1 FROM country_registration_routing WHERE manager_id=$1) OR EXISTS(SELECT 1 FROM users WHERE merchant_manager_id=$1 AND deleted_at IS NULL AND country_code IS DISTINCT FROM $2) AS blocked`,[managerId,p.code]);
  if(impact.blocked)throw conflict('Retirez le routage et régularisez les dossiers incompatibles.','COUNTRY_MANAGER_HAS_ASSIGNMENTS');
  await db.query('UPDATE users SET country_code=$2 WHERE id=$1',[managerId,p.code]);
  await trace(db,actor,'country.manager_changed','user',managerId,{countryCode:g.country_code},{countryCode:p.code});return {managerId,countryCode:p.code};
 });
}
async function reglerRoutage(pool,{countryCode,managerId,actor}){
 return withTransaction(pool,async db=>{
  const p=await paysObligatoire(db,countryCode);
  if(managerId!==null){const g=await gestionnaire(db,managerId);if(g.country_code!==p.code||!['active','activated'].includes(g.status))throw conflict('Choisissez un Gestionnaire actif de ce pays.','COUNTRY_MANAGER_INELIGIBLE');}
  await db.query('SELECT code FROM platform_countries WHERE code=$1 FOR UPDATE',[p.code]);
  const {rows:[avant]}=await db.query('SELECT manager_id FROM country_registration_routing WHERE country_code=$1',[p.code]);
  if((avant?.manager_id||null)===managerId)return {countryCode:p.code,managerId};
  if(managerId===null)await db.query('DELETE FROM country_registration_routing WHERE country_code=$1',[p.code]);
  else await db.query(`INSERT INTO country_registration_routing(country_code,manager_id,updated_by) VALUES($1,$2,$3) ON CONFLICT(country_code) DO UPDATE SET manager_id=EXCLUDED.manager_id,updated_by=EXCLUDED.updated_by,updated_at=now()`,[p.code,managerId,actor.userId]);
  await trace(db,actor,'country.routing_changed','country',p.code,{managerId:avant?.manager_id||null},{managerId});return {countryCode:p.code,managerId};
 });
}
module.exports={gestionnaires,liste,affecterPays,reglerRoutage};
