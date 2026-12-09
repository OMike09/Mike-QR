'use strict';
const {defaults,verifier}=require('../../../public/navigation-palette');
const {badRequest}=require('../../http/http');
const {withTransaction}=require('../../db/pool');
const cle='navigation.palette';
async function lire(pool){
 const {rows:[r]}=await pool.query('SELECT value FROM platform_settings WHERE key=$1',[cle]);
 return r&&!verifier(r.value)?r.value:defaults;
}
async function enregistrer(pool,couleurs,actor,requestId){
 const erreur=verifier(couleurs);if(erreur)throw badRequest(erreur,'NAVIGATION_CONTRAST');
 const valeur=Object.fromEntries(Object.keys(defaults).map(k=>[k,couleurs[k].toLowerCase()]));
 return withTransaction(pool,async db=>{
  await db.query(`INSERT INTO platform_settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`,[cle,JSON.stringify(valeur)]);
  await db.query(`INSERT INTO audit_log(actor_id,actor_label,actor_role,action,entity_type,entity_id,summary,request_id) VALUES($1,$2,$3,'navigation.palette_updated','platform_setting','','Couleurs des menus latéraux enregistrées.',$4)`,[actor.userId,actor.displayName,(actor.roles||[]).join(''),requestId]);
  return valeur;
 });
}
module.exports={lire,enregistrer};
