'use strict';
const {notFound}=require('../../http/http');
const manager=access=>access?.roles?.includes('platform_manager')&&!access.isPlatformAdmin?access.userId:null;
async function verifierMarchand(db,id,access,verrou=false){
 const responsable=manager(access);
 const {rowCount}=await db.query(`SELECT 1 FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR u.merchant_manager_id=$2) AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant') ${verrou?'FOR UPDATE OF u':''}`,[id,responsable]);
 if(!rowCount)throw notFound('Marchand introuvable.');
}
// Arguments SQL internes uniquement : jamais construits à partir d'une valeur HTTP.
const lieux=(id,param)=>`(${param}::uuid IS NULL OR EXISTS(SELECT 1 FROM venues sv JOIN users su ON su.id=sv.owner_id WHERE sv.id=${id} AND su.merchant_manager_id=${param} AND su.deleted_at IS NULL))`;
const audit=(alias,param)=>`(${param}::uuid IS NULL OR (${alias}.venue_id IS NOT NULL AND ${lieux(alias+'.venue_id',param)}) OR (${alias}.venue_id IS NULL AND EXISTS(SELECT 1 FROM users su WHERE su.merchant_manager_id=${param} AND su.deleted_at IS NULL AND (su.id=${alias}.actor_id OR (${alias}.entity_type='user' AND su.id::text=${alias}.entity_id)))))`;
async function verifierLieu(db,id,access,verrou=false){
 const responsable=manager(access);if(!responsable)return;
 const {rowCount}=await db.query(`SELECT 1 FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.merchant_manager_id=$2 ${verrou?'FOR UPDATE OF u':''}`,[id,responsable]);
 if(!rowCount)throw notFound('Établissement introuvable.');
}
module.exports={manager,verifierMarchand,verifierLieu,lieux,audit};
