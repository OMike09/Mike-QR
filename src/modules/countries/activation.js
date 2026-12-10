'use strict';
const mode=require('./mode');
async function blockers(db){
 const {rows:[r]}=await db.query(`WITH m AS (
  SELECT u.id,u.country_code,u.merchant_manager_id FROM users u WHERE u.deleted_at IS NULL AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='merchant')
 ), g AS (
  SELECT u.id,u.country_code,u.status FROM users u WHERE u.deleted_at IS NULL AND NOT u.is_platform_admin AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role_code='platform_manager')
 ) SELECT
 (SELECT count(*)::int FROM m WHERE NOT EXISTS(SELECT 1 FROM platform_countries p WHERE p.code=m.country_code AND p.is_active)) AS marchands,
 (SELECT count(*)::int FROM g WHERE g.status IN ('active','activated') AND NOT EXISTS(SELECT 1 FROM platform_countries p WHERE p.code=g.country_code AND p.is_active)) AS gestionnaires,
 (SELECT count(*)::int FROM m LEFT JOIN g ON g.id=m.merchant_manager_id WHERE m.merchant_manager_id IS NOT NULL AND (g.id IS NULL OR g.country_code IS DISTINCT FROM m.country_code OR m.country_code IS NULL)) AS rattachements,
 (SELECT count(*)::int FROM venues v JOIN m ON m.id=v.owner_id WHERE v.deleted_at IS NULL AND (v.country_code IS NULL OR v.country_code IS DISTINCT FROM m.country_code)) AS etablissements,
 (SELECT count(*)::int FROM qr_gallery_entries e WHERE e.state IN ('pending','published') AND NOT EXISTS(SELECT 1 FROM platform_countries p WHERE p.code=e.country_code AND p.is_active)) AS galerie,
 (SELECT 4-count(*)::int FROM platform_countries p WHERE p.code IN ('CI','BF','ML','TG') AND p.is_active) AS pays_manquants,
 (SELECT 2-count(*)::int FROM schema_migrations WHERE version IN (71,72)) AS migrations_manquantes`);
 return r;
}
async function initialiser(pool,env=process.env,log=console){
 if(!mode.productionDemandee(env))return false;
 try{
  const r=await blockers(pool);
  if(!r||Object.values(r).some(n=>n!==0)){log.warn('[multipays] activation bloquée ; mode historique maintenu.',r);return false;}
  mode.validerActivationProduction(env);log.info('[multipays] actif en production : vérification préalable réussie.');return true;
 }catch(e){log.warn('[multipays] vérification indisponible ; mode historique maintenu.',e.code||'ERREUR');return false;}
}
module.exports={blockers,initialiser};
