'use strict';
const {badRequest,notFound,conflict}=require('../../http/http');
const {withTransaction}=require('../../db/pool');
const {paysActifs,paysObligatoire}=require('./service');
const {modeRecette}=require('./mode');
const roles={manager:'platform_manager',merchant:'merchant'};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
async function inventory(pool){
 const [countries,users,gallery]=await Promise.all([paysActifs(pool),pool.query(`SELECT u.id,u.display_name AS name,u.country_code AS country,u.merchant_manager_id AS manager,
  CASE WHEN r.role_code='platform_manager' THEN 'manager' ELSE 'merchant' END AS type,
  g.country_code AS manager_country,g.display_name AS manager_name
  FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role_code IN ('platform_manager','merchant')
  LEFT JOIN users g ON g.id=u.merchant_manager_id AND g.deleted_at IS NULL
  LEFT JOIN platform_countries p ON p.code=u.country_code AND p.is_active
  WHERE u.deleted_at IS NULL AND NOT u.is_platform_admin AND (p.code IS NULL OR (r.role_code='merchant' AND (
    (u.merchant_manager_id IS NOT NULL AND (g.id IS NULL OR g.country_code IS DISTINCT FROM u.country_code OR NOT EXISTS(SELECT 1 FROM user_roles gr WHERE gr.user_id=g.id AND gr.role_code='platform_manager')))
    OR EXISTS(SELECT 1 FROM venues v WHERE v.owner_id=u.id AND v.deleted_at IS NULL AND v.country_code IS DISTINCT FROM u.country_code))))
  ORDER BY type,u.display_name,u.id LIMIT 200`),pool.query(`SELECT e.id,e.name,e.country_code AS country,e.state FROM qr_gallery_entries e
  LEFT JOIN platform_countries p ON p.code=e.country_code AND p.is_active WHERE e.state IN ('published','pending') AND p.code IS NULL ORDER BY e.name,e.id LIMIT 200`)]);
 return {countries,users:users.rows,gallery:gallery.rows};
}
async function qualify(pool,{type,id,data,actor}){
 if(!uuid.test(id||'')||!['merchant','manager','gallery'].includes(type)||data?.confirm!==true||!Object.hasOwn(data,'expectedCountry')||typeof data.reason!=='string'||data.reason.trim().length<4||data.reason.length>300)throw badRequest('Choisissez le pays, confirmez et renseignez un motif.','COUNTRY_REVIEW_REQUIRED');
 return withTransaction(pool,async db=>{
  if(modeRecette())throw conflict('La régularisation préalable est réservée au mode multipays désactivé.');
  await db.query('SELECT pg_advisory_xact_lock(720071)');
  const {code}=await paysObligatoire(db,data.countryCode);let previous,next;
  if(type==='gallery'){
   const {rows:[e]}=await db.query(`SELECT e.id,e.country_code,e.state,e.venue_id,e.name,e.brand_name,e.category FROM qr_gallery_entries e WHERE e.id=$1 AND e.state IN ('published','pending') FOR UPDATE`,[id]);
   if(!e)throw notFound();if(e.country_code!==data.expectedCountry)throw conflict('L’entrée a changé. Rechargez la liste.');
   if(e.venue_id){const {rows:[v]}=await db.query(`SELECT v.country_code AS venue,u.country_code AS owner FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.deleted_at IS NULL AND u.deleted_at IS NULL FOR SHARE OF v,u`,[e.venue_id]);if(!v||[v.venue,v.owner].some(c=>c&&c!==code))throw conflict('Le pays contredit celui de l’établissement ou de son compte.');}
   if(e.state==='published'&&(await db.query(`SELECT 1 FROM qr_gallery_entries WHERE country_code=$1 AND state='published' AND id<>$2 AND lower(name)=lower($3) AND lower(brand_name)=lower($4) AND lower(category)=lower($5) LIMIT 1`,[code,id,e.name,e.brand_name,e.category])).rowCount)throw conflict('Une publication équivalente existe déjà dans ce pays.','GALLERY_DUPLICATE');
   await db.query('UPDATE qr_gallery_entries SET country_code=$2 WHERE id=$1',[id,code]);previous={country:e.country_code,state:e.state};next={country:code,state:e.state};
  }else{
   if(type==='merchant'&&data.expectedManager!==null&&!uuid.test(data.expectedManager||''))throw badRequest('Rattachement attendu invalide.');
   const compatible=type==='merchant'&&data.expectedManager?(await db.query(`SELECT 1 FROM users g WHERE g.id=$1 AND g.country_code=$2 AND g.deleted_at IS NULL AND NOT g.is_platform_admin AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=g.id AND r.role_code='platform_manager') FOR SHARE`,[data.expectedManager,code])).rowCount>0:false;
   const {rows:[u]}=await db.query(`SELECT country_code,merchant_manager_id FROM users u WHERE id=$1 AND deleted_at IS NULL AND NOT is_platform_admin
    AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code=$2) FOR UPDATE`,[id,roles[type]]);
   if(!u)throw notFound();if(u.country_code!==data.expectedCountry||(type==='merchant'&&u.merchant_manager_id!==data.expectedManager))throw conflict('Le dossier a changé. Rechargez la liste.');
   previous={country:u.country_code,manager:u.merchant_manager_id};let manager=u.merchant_manager_id;
   if(type==='manager'){
    const {rows:[r]}=await db.query(`SELECT EXISTS(SELECT 1 FROM country_registration_routing WHERE manager_id=$1 AND country_code<>$2) OR EXISTS(SELECT 1 FROM users WHERE merchant_manager_id=$1 AND deleted_at IS NULL AND country_code IS NOT NULL AND country_code<>$2) AS blocked`,[id,code]);
    if(r.blocked)throw conflict('Le dossier a un routage ou un portefeuille déjà qualifié dans un autre pays.');
   }else if(manager&&!compatible){
    if(data.detachIncompatible!==true)throw conflict('Qualifiez d’abord le Gestionnaire, ou confirmez explicitement le retrait du rattachement incompatible.','COUNTRY_REVIEW_MANAGER_CONFLICT');
    manager=null;
   }
   if(type==='merchant'){
    const {rows:venues}=await db.query('SELECT id,country_code AS country FROM venues WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY id FOR UPDATE',[id]);
    previous.venues=venues;
    await db.query('UPDATE venues SET country_code=$2 WHERE owner_id=$1 AND deleted_at IS NULL AND country_code IS DISTINCT FROM $2',[id,code]);
   }
   await db.query('UPDATE users SET country_code=$2,merchant_manager_id=$3 WHERE id=$1',[id,code,manager]);next={country:code,manager};
   if(previous.venues)next.venues=previous.venues.map(v=>({...v,country:code}));
  }
  await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,before_data,after_data) VALUES($1,$2,'country.legacy_qualified',$3,$4,'Pays historique vérifié par le PDG',$5,$6)`,[actor.userId,actor.displayName||'',type==='gallery'?'qr_gallery_entry':'user',id,JSON.stringify(previous),JSON.stringify({...next,reason:data.reason.trim()})]);
  return {id,...next};
 });
}
module.exports={inventory,qualify};
