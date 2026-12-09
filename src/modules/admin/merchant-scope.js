'use strict';
const {notFound}=require('../../http/http');
const manager=access=>access?.roles?.includes('platform_manager')&&!access.isPlatformAdmin?access.userId:null;
const modePays=require('../countries/service').modeRecette;
const portefeuille=(u,p)=>`${u}.merchant_manager_id=${p}${modePays()?` AND EXISTS(SELECT 1 FROM users mg JOIN platform_countries cp ON cp.code=mg.country_code AND cp.is_active WHERE mg.id=${p} AND mg.country_code=${u}.country_code AND mg.deleted_at IS NULL AND mg.status IN ('active','activated') AND EXISTS(SELECT 1 FROM user_roles mr WHERE mr.user_id=mg.id AND mr.role_code='platform_manager'))`:''}`;
const memePaysLieu=(v,u)=>modePays()?` AND ${v}.country_code=${u}.country_code`:'';
async function verifierMarchand(db,id,access,verrou=false){
 const responsable=manager(access);
 const {rowCount}=await db.query(`SELECT 1 FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR ${portefeuille('u','$2')}) AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant') ${verrou?'FOR UPDATE OF u':''}`,[id,responsable]);
 if(!rowCount)throw notFound('Marchand introuvable.');
}
// Arguments SQL internes uniquement : jamais construits à partir d'une valeur HTTP.
const lieux=(id,param)=>`(${param}::uuid IS NULL OR EXISTS(SELECT 1 FROM venues sv JOIN users su ON su.id=sv.owner_id WHERE sv.id=${id} ${memePaysLieu('sv','su')} AND ${portefeuille('su',param)} AND su.deleted_at IS NULL))`;
const audit=(alias,param)=>`(${param}::uuid IS NULL OR (${alias}.venue_id IS NOT NULL AND ${lieux(alias+'.venue_id',param)}) OR (${alias}.venue_id IS NULL AND EXISTS(SELECT 1 FROM users su WHERE ${portefeuille('su',param)} AND su.deleted_at IS NULL AND (su.id=${alias}.actor_id OR (${alias}.entity_type='user' AND su.id::text=${alias}.entity_id)))))`;
async function verifierLieu(db,id,access,verrou=false){
 const responsable=manager(access);if(!responsable)return;
 const {rowCount}=await db.query(`SELECT 1 FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND ${portefeuille('u','$2')} ${memePaysLieu('v','u')} ${verrou?'FOR UPDATE OF u':''}`,[id,responsable]);
 if(!rowCount)throw notFound('Établissement introuvable.');
}
module.exports={manager,portefeuille,memePaysLieu,verifierMarchand,verifierLieu,lieux,audit};
