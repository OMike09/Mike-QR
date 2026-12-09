'use strict';
const {badRequest}=require('../../http/http');
const {modeRecette}=require('./mode');
async function paysActifs(db){return (await db.query('SELECT code,name FROM platform_countries WHERE is_active ORDER BY name')).rows;}
async function paysObligatoire(db,code){
 if(typeof code!=='string'||!/^[A-Z]{2}$/.test(code))throw badRequest('Sélectionnez votre pays.','COUNTRY_REQUIRED');
 const {rows:[p]}=await db.query('SELECT code,name FROM platform_countries WHERE code=$1 AND is_active',[code]);
 if(!p)throw badRequest('Ce pays n’est pas disponible.','COUNTRY_UNAVAILABLE');return p;
}
async function responsableInscription(db,code){
 const {rows:[r]}=await db.query(`SELECT u.id FROM country_registration_routing r JOIN users u ON u.id=r.manager_id AND u.country_code=r.country_code
 WHERE r.country_code=$1 AND u.status IN ('active','activated') AND u.deleted_at IS NULL AND NOT u.is_platform_admin
 AND EXISTS(SELECT 1 FROM user_roles m WHERE m.user_id=u.id AND m.role_code='platform_manager') FOR SHARE OF r,u`,[code]);return r?.id||null;
}
module.exports={paysActifs,paysObligatoire,responsableInscription,modeRecette};
