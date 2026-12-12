'use strict';
const {badRequest,forbidden,notFound,unauthorized}=require('../http/http');
const scope=require('../modules/admin/merchant-scope');
const {withTransaction}=require('../db/pool');
const keys={orders:'Commandes et historique',tables:'Mes tables',catalog:'Mes produits et catégories',credits:'Consignations et crédit',hotel_reservations:'Réservations et réception Hôtel'};
const disabledMessage='Cette fonctionnalité a été désactivée pour votre établissement. Contactez votre gestionnaire.';
const hiddenMessage='Cette fonctionnalité n’est pas accessible depuis votre compte personnel.';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function registerVenueFeatures(app,{pool,venues,workspace}){
 const path='/api/venues/:venueId/feature-controls';
 const actor=c=>{c.res.setHeader('Cache-Control','no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword)throw forbidden();return a;};
 const target=c=>{const id=c.params.venueId;if(!uuid.test(id))throw badRequest('Établissement invalide.');return id;};
 const admin=a=>a.isPlatformAdmin||(scope.manager(a)&&(a.can('venue.manage_settings')||a.can('staff.quotas')));
 const administrative=async(c,a,id)=>{if(!admin(a))throw forbidden();await scope.verifierLieu(pool,id,a);};
 app.get(path,async c=>{const a=actor(c),id=target(c);let owner=false;if(admin(a)){await administrative(c,a,id);}else{const v=await venues.getVenueOr404(a,id);owner=v.is_owner;}
  const {rows}=await pool.query('SELECT feature,admin_disabled,staff_hidden FROM venue_feature_controls WHERE venue_id=$1',[id]);return {data:{admin:admin(a),owner,features:Object.entries(keys).map(([key,label])=>({key,label,admin_disabled:false,staff_hidden:false,...rows.find(r=>r.feature===key)}))}};
 });
 app.put(path+'/:key',async c=>{const a=actor(c),id=target(c),key=c.params.key,d=c.body||{};if(!Object.hasOwn(keys,key)||typeof d.value!=='boolean'||!['admin','staff'].includes(d.mode))throw badRequest('Réglage invalide.');
  if(d.mode==='admin')await administrative(c,a,id);else if(!(await venues.getVenueOr404(a,id)).is_owner)throw forbidden('Réglage réservé au Marchant propriétaire.');
  const field=d.mode==='admin'?'admin_disabled':'staff_hidden';return withTransaction(pool,async db=>{
   await db.query(`INSERT INTO venue_feature_controls(venue_id,feature,${field}) VALUES($1,$2,$3) ON CONFLICT(venue_id,feature) DO UPDATE SET ${field}=excluded.${field}`,[id,key,d.value]);
   await db.query("INSERT INTO audit_log(venue_id,actor_id,action,entity_type,entity_id,summary) VALUES($1,$2,'venue.feature_control','venue',$1::identifiant::text,$3)",[id,a.userId,keys[key]+' : '+d.mode+' = '+d.value]);return {data:{ok:true}};
  });
 });
 app.use(async c=>{
  const a=c.auth?.access;if(!a||admin(a))return;
  const m=c.path.match(/^\/api\/venues\/([^/]+)\/(.+)$/);let id,key;
  if(m&&uuid.test(m[1])){id=m[1];const tail=m[2];
   if(/^(orders(?:-|\/|$)|circuit(?:\/|$))/.test(tail))key='orders';
   else if(/^(tables(?:-|\/|$)|table-assignments(?:\/|$))/.test(tail))key='tables';
   else if(/^(products|categories)(?:\/|$)/.test(tail))key='catalog';
   else if(/^(consignments|credits)(?:\/|$)/.test(tail))key='credits';
   else if(/^hotel\/(reservations|reception|room-requests|guests|calendar)(?:\/|$)/.test(tail))key='hotel_reservations';
  }else if(/^\/api\/merchant\/(products|categories)(?:\/|$)/.test(c.path)){key='catalog';try{id=(await workspace.etablissementDe(a)).id;}catch{return;}}
  if(!key)return;
  const {rows:[r]}=await pool.query('SELECT f.admin_disabled,f.staff_hidden,v.owner_id FROM venue_feature_controls f JOIN venues v ON v.id=f.venue_id WHERE f.venue_id=$1 AND f.feature=$2',[id,key]);
  if(!r||!r.admin_disabled&&!r.staff_hidden)return;
  // Ne pas révéler l’état d’une rubrique d’un établissement étranger.
  if(!(await venues.venueAccess(a,id)))throw notFound();
  if(r.admin_disabled)throw forbidden(disabledMessage,'FEATURE_ADMIN_DISABLED');
  if(r.staff_hidden&&r.owner_id!==a.userId&&a.roles.some(role=>['hotel_employee','waiter','waitress','venue_manager'].includes(role)))throw forbidden(hiddenMessage,'FEATURE_STAFF_HIDDEN');
 });
}
module.exports={registerVenueFeatures};
