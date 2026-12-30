'use strict';
const {randomBytes,randomInt,createHash}=require('node:crypto');
const {badRequest,forbidden,notFound,unauthorized,conflict}=require('../http/http');
const {withTransaction}=require('../db/pool');
const {hashPassword,validatePassword,verifyPassword}=require('../modules/security/passwords');
const {encoder}=require('../modules/qr/encodeur');
const {planchePdf}=require('../modules/qr/planche');
const sharp=require('sharp');
const zlib=require('node:zlib');
const {habillerQr}=require('../modules/qr/plaquette');
const {rendreQr}=require('../modules/qr/logo');
const scope=require('../modules/admin/merchant-scope');
const tableLeases=require('../modules/qr/table-leases');
const directoryVenue=require('../modules/qr/directory-venue');
const identifiant=v=>{if(typeof v!=='string'||!/^\w{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v)||!/^[a-f0-9]{8}/i.test(v))throw notFound();return v;};
const texte=(v,max,obligatoire=false)=>{const s=typeof v==='string'?v.trim():'';if(s.length>max||(obligatoire&&!s))throw badRequest('Vérifiez les champs du formulaire.');return s;};
const entier=(v,min,max)=>{if(v===''||v==null||typeof v==='boolean'||!Number.isSafeInteger(Number(v))||Number(v)<min||Number(v)>max)throw badRequest('Valeur numérique invalide.');return Number(v);};
function reservationAccessCode(draw=randomInt){
 const alphabet=[...'23456789ABCDEFGHJKLMNPQRSTUVWXYZ'];const out=[];
 const take=list=>list.splice(draw(list.length),1)[0];
 const digit=take(alphabet.filter(c=>/[0-9]/.test(c))),letter=take(alphabet.filter(c=>/[A-Z]/.test(c)));out.push(digit,letter);alphabet.splice(alphabet.indexOf(digit),1);alphabet.splice(alphabet.indexOf(letter),1);
 while(out.length<6)out.push(take(alphabet));for(let i=out.length-1;i>0;i--){const j=draw(i+1);[out[i],out[j]]=[out[j],out[i]];}return 'RES-'+out.join('');
}
async function consumeReservationAccessCode(db,venue,value){
 const code=typeof value==='string'?value.trim().toUpperCase():'';
 if(!/^RES-[A-Z0-9]{6}$/.test(code))throw forbidden('Saisissez un code d’accès RES- valide.');
 const {rowCount}=await db.query(`UPDATE hotel_directory_access_codes c SET used_at=now() WHERE c.code=$1 AND c.venue_id=$2 AND c.used_at IS NULL AND c.disabled_at IS NULL AND EXISTS(SELECT 1 FROM users u WHERE u.id=c.recipient_id AND u.deleted_at IS NULL AND u.status IN ('active','activated') AND EXISTS(SELECT 1 FROM venues v WHERE v.id=c.venue_id AND (v.owner_id=u.id OR EXISTS(SELECT 1 FROM venue_members m WHERE m.venue_id=v.id AND m.user_id=u.id AND m.role_code='venue_manager' AND m.status='active') OR EXISTS(SELECT 1 FROM venue_merchant_accounts m WHERE m.venue_id=v.id AND m.user_id=u.id AND m.status='active')))) RETURNING c.code`,[code,venue]);
 if(!rowCount)throw forbidden('Ce code est invalide ou a déjà été utilisé.');
}
function occupancy(room,guests,kind,units){
 if(guests>room.capacity)throw badRequest(`Cette chambre ne peut pas accueillir ${guests} personnes. Capacité maximale : ${room.capacity}.`,'HOTEL_CAPACITY');
 const extraGuests=Math.max(0,guests-(room.included_guests??room.capacity));
 const extraGuestXof=kind==='nightly'?extraGuests*units*Number(room.extra_guest_nightly_xof||0):0;
 return {extraGuests,extraGuestXof};
}
function occupancyInput(d,capacity,old){
 const included=d.includedGuests===undefined?old?.included_guests??null:d.includedGuests===''||d.includedGuests===null?null:entier(d.includedGuests,1,capacity);
 if(included!==null&&included>capacity)throw badRequest('Le nombre inclus ne peut pas dépasser la capacité maximale.');
 return [included,d.extraGuestNightlyXof===undefined?old?.extra_guest_nightly_xof??0:entier(d.extraGuestNightlyXof,0,100000000)];
}
const salleSql=`r.id,r.name,r.room_number,r.category_id,r.description,r.equipment,r.capacity,r.included_guests,r.extra_guest_nightly_xof,r.nightly_xof,r.hourly_xof,r.state,r.beds,r.room_terms,r.archived_at,r.book_from,r.book_until,
 CASE WHEN r.photo_1 IS NOT NULL THEN '/api/media/'||r.photo_1 END AS photo_1,
 CASE WHEN r.photo_2 IS NOT NULL THEN '/api/media/'||r.photo_2 END AS photo_2`;
function registerHotelRoutes(app,{pool,venues,media,config,orders}){
 require('./gifts.routes').registerGifts(app,{pool,venues});
 const menuClient=require('../modules/client/service').createClientService({pool});
 const prefix='/api/venues/:venueId/hotel';
 function acteur(c){c.res.setHeader('Cache-Control','no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword)throw forbidden('Changez d’abord votre mot de passe.');return a;}
 async function lieu(c,droit=null,actif=true){const a=acteur(c),v=await venues.getVenueOr404(a,identifiant(c.params.venueId));
  if(!v.owner_activated||v.status!=='active')throw forbidden('L’établissement doit être validé et actif.');
  const personnel=Boolean(v.member_role)&&!scope.manager(a)&&!a.isPlatformAdmin;
  if(droit&&!(v.is_owner||(personnel&&v.member_permissions?.[droit]===true)))throw forbidden('Vous ne disposez pas de ce droit hôtelier.');
  if(actif&&!(await pool.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1',[v.id])).rowCount)throw forbidden('L’activité Hôtellerie n’est pas activée.');
  return {v,a};
 }
 async function trace(db,a,v,action,id,summary){await db.query('INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,venue_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.userId,a.displayName||'',action,'hotel',id??'',summary,v]);}
 function examinateur(c){const a=acteur(c);if(!a.isPlatformAdmin&&(!scope.manager(a)||!a.can('hotel.review')))throw forbidden('Autorisation d’examen Hôtellerie requise.');return a;}
 // Le périmètre hôtelier exige le portefeuille ET la concordance des pays, même hors mode multipays.
 const pays=(param)=>`(${param}::uuid IS NULL OR EXISTS (SELECT 1 FROM users g JOIN users m ON m.id=v.owner_id WHERE g.id=${param} AND g.country_code IS NOT DISTINCT FROM m.country_code AND m.country_code IS NOT DISTINCT FROM v.country_code))`;
 async function verifierLieu(db,id,a){await scope.verifierLieu(db,id,a,true);if(!(await db.query(`SELECT 1 FROM venues v WHERE v.id=$1 AND v.deleted_at IS NULL AND ${pays('$2')}`,[id,scope.manager(a)])).rowCount)throw notFound('Établissement introuvable.');}
 function accesAnnuaire(c){const a=acteur(c);if(!a.isPlatformAdmin&&!(scope.manager(a)&&a.can('settings.general')))throw forbidden('Réglages réservés au PDG ou à un gestionnaire autorisé.');return a;}
 const annuaire='/api/admin/hotel-directory/preparation',directory='/api/public/hotel-directory';
 const passCookie='klean_hotel_test_pass';
 app.get(annuaire,async c=>{const a=accesAnnuaire(c);const {rows:[r]}=await pool.query('SELECT price_xof,pass_minutes,enabled FROM hotel_directory_preparation WHERE singleton');return {data:{...r,canSetPrice:a.isPlatformAdmin}};});
 app.put(annuaire,async c=>{const a=accesAnnuaire(c),d=c.body||{};
  if(d.enabled!==undefined&&typeof d.enabled!=='boolean')throw badRequest('État du mode test invalide.');
  const minutes=entier(d.passMinutes,1,10080),setPrice=Object.hasOwn(d,'priceXof');
  if(setPrice&&!a.isPlatformAdmin)throw forbidden('Seul le PDG peut fixer le tarif unique.');
  const price=setPrice&&d.priceXof!==null?entier(d.priceXof,1,1000000):null;
  const {rows:[r]}=await pool.query(`UPDATE hotel_directory_preparation SET pass_minutes=$1,price_xof=CASE WHEN $2 THEN $3 ELSE price_xof END,updated_by=$4,updated_at=now(),
   revision=revision+CASE WHEN $5::boolean IS NOT NULL AND enabled<>$5 THEN 1 ELSE 0 END,enabled=COALESCE($5,enabled) WHERE singleton RETURNING price_xof,pass_minutes,enabled`,[minutes,setPrice,price,a.userId,d.enabled??null]);
  return {data:{...r,canSetPrice:a.isPlatformAdmin}};
 });
 const codesRoot='/api/reservation-codes';
 async function codeIssuer(db,a,venue){
  if(a.isPlatformAdmin||(scope.manager(a)&&a.can('settings.general'))){await verifierLieu(db,venue,a);return;}
  const {rowCount}=await db.query(`SELECT 1 FROM hotel_directory_code_issuers i WHERE i.venue_id=$1 AND i.user_id=$2 AND EXISTS(SELECT 1 FROM venue_members m JOIN hotel_activities h ON h.venue_id=m.venue_id WHERE m.user_id=i.user_id AND m.role_code='hotel_employee' AND m.status='active' AND m.permissions->'hotel.reservations'='true'::jsonb AND h.suspended_at IS NULL)`,[venue,a.userId]);
  if(!rowCount)throw forbidden('Vous n’êtes pas désigné pour les codes de cet établissement.');
 }
 async function codeVenue(db,id){const {rows:[v]}=await db.query("SELECT id,name,venue_type,hotel_directory_only FROM venues WHERE id=$1 AND deleted_at IS NULL AND status='active' AND venue_type IN ('bar','restaurant','maquis','plein_air')",[id]);if(!v)throw notFound('Établissement non admissible.');return v;}
 async function codeRecipients(db,id){return (await db.query(`SELECT u.id,u.display_name FROM users u JOIN venues v ON v.id=$1 WHERE u.deleted_at IS NULL AND u.status IN ('active','activated') AND (v.owner_id=u.id OR EXISTS(SELECT 1 FROM venue_merchant_accounts m WHERE m.venue_id=v.id AND m.user_id=u.id AND m.status='active')) ORDER BY u.display_name,u.id`,[id])).rows;}
 app.get(codesRoot+'/venues',async c=>{const a=acteur(c);const {rows}=await pool.query(`SELECT v.id,v.name,v.hotel_directory_only FROM venues v WHERE v.deleted_at IS NULL AND v.status='active' AND v.venue_type IN ('bar','restaurant','maquis','plein_air') AND ($2::boolean OR ${portefeuilleCodes()} OR EXISTS(SELECT 1 FROM hotel_directory_code_issuers i JOIN venue_members m ON m.user_id=i.user_id JOIN hotel_activities h ON h.venue_id=m.venue_id WHERE i.venue_id=v.id AND i.user_id=$1 AND m.role_code='hotel_employee' AND m.status='active' AND m.permissions->'hotel.reservations'='true'::jsonb AND h.suspended_at IS NULL)) ORDER BY v.name LIMIT 500`,[a.userId,a.isPlatformAdmin,Boolean(scope.manager(a)&&a.can('settings.general'))]);return {data:rows};});
 app.get(codesRoot+'/targets',async c=>{
  const a=acteur(c), manager=Boolean(scope.manager(a)&&a.can('settings.general'));
  const {rows}=await pool.query(`SELECT v.id AS venue_id,v.name AS venue_name,v.city,v.venue_type,u.id AS recipient_id,u.display_name AS recipient_name FROM venues v JOIN users u ON (u.id=v.owner_id OR EXISTS(SELECT 1 FROM venue_merchant_accounts ma WHERE ma.venue_id=v.id AND ma.user_id=u.id AND ma.status='active')) WHERE v.deleted_at IS NULL AND v.status='active' AND v.venue_type IN ('bar','maquis','restaurant','plein_air') AND u.deleted_at IS NULL AND u.status IN ('active','activated') AND ($2::boolean OR ${portefeuilleCodes()} OR EXISTS(SELECT 1 FROM hotel_directory_code_issuers i JOIN venue_members m ON m.user_id=i.user_id JOIN hotel_activities h ON h.venue_id=m.venue_id WHERE i.venue_id=v.id AND i.user_id=$1 AND m.role_code='hotel_employee' AND m.status='active' AND m.permissions->'hotel.reservations'='true'::jsonb AND h.suspended_at IS NULL)) ORDER BY v.name,u.display_name,v.id,u.id`,[a.userId,a.isPlatformAdmin,manager]);return {data:rows};
 });
 function portefeuilleCodes(){return `($3::boolean AND ${pays('$1')} AND EXISTS(SELECT 1 FROM users m WHERE m.id=v.owner_id AND ${scope.portefeuille('m','$1')}))`;}
 const platformAgents=require('../modules/admin/platform-agents');
 const isModeAdmin=a=>a.isPlatformAdmin||Boolean(scope.manager(a)&&a.can('settings.general'));
 const modePath='/api/admin/settings/directory-access-mode',modes=['code','code_preview','electronic_preview'];
 app.get(modePath,async c=>{const a=acteur(c);if(!isModeAdmin(a))throw forbidden();const d=await directoryMode(pool);return {data:{mode:d.access_mode,priceXof:500,electronicAvailable:false}};});
 app.put(modePath,async c=>{const a=acteur(c),mode=c.body?.mode;if(!isModeAdmin(a))throw forbidden();if(!modes.includes(mode))throw badRequest('Mode invalide.');return withTransaction(pool,async db=>{await db.query(`UPDATE hotel_directory_preparation SET access_mode=$1,access_code_required=($1<>'electronic_preview'),revision=revision+CASE WHEN access_mode<>$1 THEN 1 ELSE 0 END WHERE singleton`,[mode]);await trace(db,a,null,'hotel.directory_access_mode',null,'Mode global : '+mode);return {data:{mode,priceXof:500,electronicAvailable:false}};});});
 const qrPath=codesRoot+'/reservation-qr';
 const qrScope=a=>a.isPlatformAdmin?null:{...a,roles:['platform_manager']};
 async function forQr(db,a,lock=false){if(isModeAdmin(a))return a;if(!a.roles?.includes('platform_agent'))throw forbidden();const g=await platformAgents.grant(db,a,'create_reservation_qr',lock);return {...qrScope(a),userId:g.supervisor_id,isPlatformAdmin:false};}
 function qrLink(code){return '/annuaire-hotels/qr-reservation.html?qr='+encodeURIComponent(code);}
 app.get(qrPath,async c=>{const a=acteur(c),access=await forQr(pool,a);const {rows}=await pool.query(`SELECT v.id,v.name,v.city,v.hotel_directory_only,v.hotel_directory_state,q.public_code FROM venues v LEFT JOIN hotel_directory_print_qrs q ON q.venue_id=v.id WHERE v.status='active' AND v.deleted_at IS NULL AND v.venue_type IN ('bar','maquis','plein_air') AND ($2::boolean OR ${portefeuilleCodes()}) ORDER BY v.name,v.id`,[access.userId,access.isPlatformAdmin,true]);return {data:rows.map(v=>({...v,url:v.public_code?qrLink(v.public_code):null}))};});
 app.post(qrPath+'/:venueId',async c=>{const a=acteur(c),id=identifiant(c.params.venueId);return withTransaction(pool,async db=>{const access=await forQr(db,a,true);await verifierLieu(db,id,access);const {rows:[v]}=await db.query(`SELECT name,hotel_directory_only,hotel_directory_state FROM venues WHERE id=$1 AND status='active' AND deleted_at IS NULL AND venue_type IN ('bar','maquis','plein_air') FOR UPDATE`,[id]);if(!v)throw notFound('Établissement non admissible.');const {rows:[old]}=await db.query('SELECT public_code FROM hotel_directory_print_qrs WHERE venue_id=$1',[id]);let code=old?.public_code;if(!code){code='RQR'+randomBytes(10).toString('hex');await db.query('INSERT INTO hotel_directory_print_qrs(venue_id,public_code,created_by) VALUES($1,$2,$3)',[id,code,a.userId]);await trace(db,a,id,'hotel.directory_qr_created',id,'QR Réservation créé.');}return {data:{name:v.name,url:qrLink(code),image:qrPath+'/'+id+'/image',ready:v.hotel_directory_only&&v.hotel_directory_state==='enabled'}};});});
 app.get(qrPath+'/:venueId/image',async c=>{const a=acteur(c),id=identifiant(c.params.venueId),access=await forQr(pool,a);await verifierLieu(pool,id,access);const {rows:[q]}=await pool.query('SELECT public_code FROM hotel_directory_print_qrs WHERE venue_id=$1',[id]);if(!q)throw notFound();const {versSvg}=require('../modules/qr/rendu');const url='https://qr.klean-services.com'+qrLink(q.public_code);return {raw:Buffer.from(versSvg(encoder(url),{taillePixels:560})),contentType:'image/svg+xml; charset=utf-8'};});
 app.get(codesRoot+'/policy',async c=>{const a=acteur(c);if(!a.isPlatformAdmin)return {data:{manage:false}};const mode=await directoryMode(pool);return {data:{manage:true,required:mode.access_code_required,enabled:mode.enabled}};});
 app.put(codesRoot+'/venues/:venueId/exclusive',async c=>{
  const a=acteur(c),id=identifiant(c.params.venueId),enabled=c.body?.enabled;if(!a.isPlatformAdmin)throw forbidden('Réglage réservé au PDG.');if(typeof enabled!=='boolean')throw badRequest('Indiquez si le mode est actif.');
  return withTransaction(pool,async db=>{
   const {rows:[v]}=await db.query("SELECT id,hotel_directory_only FROM venues WHERE id=$1 AND venue_type IN ('maquis','bar','plein_air') AND status='active' AND deleted_at IS NULL FOR UPDATE",[id]);if(!v)throw notFound('Établissement admissible introuvable.');
   if(v.hotel_directory_only===enabled)return {data:{enabled}};
   if(enabled){const {rowCount}=await db.query("SELECT 1 FROM qr_codes WHERE venue_id=$1 AND kind='venue' AND service_point_id IS NULL AND is_active AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at>now())",[id]);if(!rowCount&&!(await db.query('SELECT 1 FROM hotel_directory_print_qrs WHERE venue_id=$1',[id])).rowCount)throw conflict('Créez d’abord un QR Réservation ou un QR public actif.');
    if((await db.query("SELECT 1 FROM orders WHERE venue_id=$1 AND status NOT IN ('completed','cancelled','served','rejected') LIMIT 1",[id])).rowCount)throw conflict('Clôturez les commandes ouvertes avant de changer de mode.');
    await db.query('UPDATE venues SET hotel_directory_only=true,hotel_directory_previous_ordering=ordering_enabled,ordering_enabled=false WHERE id=$1',[id]);
   }else await db.query('UPDATE venues SET hotel_directory_only=false,ordering_enabled=COALESCE(hotel_directory_previous_ordering,ordering_enabled),hotel_directory_previous_ordering=NULL WHERE id=$1',[id]);
   await trace(db,a,id,'hotel.directory_exclusive',id,enabled?'Mode Hôtels et Résidences uniquement activé.':'Mode Hôtels et Résidences uniquement désactivé.');return {data:{enabled}};
  });
 });
 app.get(codesRoot+'/eligible-issuers',async c=>{const a=acteur(c);if(!a.isPlatformAdmin)throw forbidden('Désignation réservée au PDG.');return {data:(await pool.query(`SELECT DISTINCT u.id,u.display_name FROM users u JOIN venue_members m ON m.user_id=u.id JOIN hotel_activities h ON h.venue_id=m.venue_id WHERE u.deleted_at IS NULL AND u.status IN ('active','activated') AND m.role_code='hotel_employee' AND m.status='active' AND m.permissions->'hotel.reservations'='true'::jsonb AND h.suspended_at IS NULL ORDER BY u.display_name LIMIT 500`)).rows};});
 app.put(codesRoot+'/require-code',async c=>{acteur(c);throw conflict('Le mode d’accès se règle désormais dans Paramètres → Accès Hôtels et Résidences.');});
 app.get(codesRoot+'/received',async c=>{const a=acteur(c);return {data:(await pool.query(`SELECT x.code,x.created_at,x.used_at,x.seen_at,x.disabled_at,x.distributed_at,v.name AS venue_name FROM hotel_directory_access_codes x JOIN venues v ON v.id=x.venue_id JOIN users u ON u.id=x.recipient_id WHERE x.recipient_id=$1 AND v.status='active' AND v.deleted_at IS NULL AND (v.owner_id=u.id OR EXISTS(SELECT 1 FROM venue_members m WHERE m.venue_id=v.id AND m.user_id=u.id AND m.role_code='venue_manager' AND m.status='active') OR EXISTS(SELECT 1 FROM venue_merchant_accounts m WHERE m.venue_id=v.id AND m.user_id=u.id AND m.status='active')) ORDER BY x.created_at DESC LIMIT 500`,[a.userId])).rows};});
 app.get(codesRoot+'/venues/:venueId',async c=>{const a=acteur(c),id=identifiant(c.params.venueId);await codeIssuer(pool,a,id);const venue=await codeVenue(pool,id),recipients=await codeRecipients(pool,id);const {rows:codes}=await pool.query(`SELECT c.code,c.created_at,c.used_at,c.disabled_at,c.distributed_at,c.recipient_id,u.display_name AS recipient FROM hotel_directory_access_codes c JOIN users u ON u.id=c.recipient_id WHERE c.venue_id=$1 ORDER BY c.created_at DESC LIMIT 500`,[id]);const {rows:[qr]}=await pool.query("SELECT public_code FROM qr_codes WHERE venue_id=$1 AND kind='venue' AND service_point_id IS NULL AND is_active AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at>now()) ORDER BY created_at DESC LIMIT 1",[id]);return {data:{venue,recipients,codes,publicQr:qr?.public_code||null}};});
 const staffJoin=`m.venue_id=v.id AND m.status='active' AND m.role_code NOT IN ('merchant','customer','platform_admin','platform_manager')`;
 const delegated=`EXISTS(SELECT 1 FROM hotel_directory_distributors d JOIN venue_members m ON m.user_id=$1 WHERE d.venue_id=v.id AND ${staffJoin} AND (d.all_staff OR $1=ANY(d.selected)))`;
 app.get(codesRoot+'/unread',async c=>{const a=acteur(c);const {rows:[r]}=await pool.query(`SELECT count(*)::int AS count FROM hotel_directory_access_codes x JOIN venues v ON v.id=x.venue_id WHERE x.recipient_id=$1 AND x.seen_at IS NULL AND x.disabled_at IS NULL AND v.status='active' AND v.deleted_at IS NULL`,[a.userId]);return {data:r};});
 app.post(codesRoot+'/seen',async c=>{const a=acteur(c);const codes=c.body?.codes;if(!Array.isArray(codes)||codes.length>500||codes.some(x=>typeof x!=='string'||!/^RES-[A-Z0-9]{6}$/.test(x)))throw badRequest('Liste invalide.');await pool.query('UPDATE hotel_directory_access_codes SET seen_at=now() WHERE recipient_id=$1 AND code=ANY($2::text[]) AND seen_at IS NULL',[a.userId,codes]);return {data:{ok:true}};});
 app.get(codesRoot+'/distribution',async c=>{const a=acteur(c);const venues=(await pool.query(`SELECT v.id,v.name,v.owner_id=$1::uuid AS owner,EXISTS(SELECT 1 FROM venue_merchant_accounts ma WHERE ma.venue_id=v.id AND ma.user_id=$1 AND ma.status='active') AS merchant,COALESCE(d.all_staff,false) AS all_staff,COALESCE(d.selected,'{}') AS selected,(SELECT count(*)::int FROM hotel_directory_access_codes x WHERE x.venue_id=v.id AND x.used_at IS NULL AND x.disabled_at IS NULL AND x.distributed_at IS NULL AND (x.recipient_id=$1 OR x.recipient_id=v.owner_id AND ${delegated})) AS available FROM venues v LEFT JOIN hotel_directory_distributors d ON d.venue_id=v.id WHERE v.status='active' AND v.deleted_at IS NULL AND v.venue_type IN ('bar','maquis','restaurant','plein_air') AND (v.owner_id=$1 OR ${delegated} OR EXISTS(SELECT 1 FROM venue_merchant_accounts ma WHERE ma.venue_id=v.id AND ma.user_id=$1 AND ma.status='active')) ORDER BY v.name`,[a.userId])).rows;return {data:await Promise.all(venues.map(async v=>({...v,staff:v.owner?(await pool.query(`SELECT DISTINCT u.id,u.display_name FROM venues v JOIN venue_members m ON ${staffJoin} JOIN users u ON u.id=m.user_id WHERE v.id=$1 AND u.deleted_at IS NULL AND u.status IN ('active','activated') ORDER BY u.display_name`,[v.id])).rows:[]})))};});
 app.put(codesRoot+'/distribution/:venueId',async c=>{const a=acteur(c),id=identifiant(c.params.venueId),d=c.body||{};if(typeof d.allStaff!=='boolean'||!Array.isArray(d.selected)||d.selected.length>500)throw badRequest('Sélection invalide.');const selected=[...new Set(d.selected.map(identifiant))];return withTransaction(pool,async db=>{const {rows:[v]}=await db.query("SELECT owner_id FROM venues WHERE id=$1 AND status='active' AND deleted_at IS NULL FOR UPDATE",[id]);if(v?.owner_id!==a.userId)throw forbidden('Réglage réservé au marchand propriétaire.');const {rows}=await db.query(`SELECT DISTINCT u.id FROM venues v JOIN venue_members m ON ${staffJoin} JOIN users u ON u.id=m.user_id WHERE v.id=$1 AND u.id=ANY($2::uuid[]) AND u.deleted_at IS NULL AND u.status IN ('active','activated')`,[id,selected]);if(rows.length!==selected.length)throw badRequest('Choisissez uniquement du personnel actif du lieu.');await db.query(`INSERT INTO hotel_directory_distributors(venue_id,all_staff,selected) VALUES($1,$2,$3) ON CONFLICT(venue_id) DO UPDATE SET all_staff=EXCLUDED.all_staff,selected=EXCLUDED.selected`,[id,d.allStaff,selected]);return {data:{ok:true}};});});
 app.post(codesRoot+'/distribution/:venueId/next',async c=>{const a=acteur(c),id=identifiant(c.params.venueId);return withTransaction(pool,async db=>{const {rows:[row]}=await db.query(`UPDATE hotel_directory_access_codes SET distributed_at=now(),distributed_by=$1 WHERE code=(SELECT x.code FROM hotel_directory_access_codes x JOIN venues v ON v.id=x.venue_id WHERE v.id=$2 AND v.status='active' AND v.deleted_at IS NULL AND ((x.recipient_id=$1 AND (v.owner_id=$1 OR EXISTS(SELECT 1 FROM venue_merchant_accounts ma WHERE ma.venue_id=v.id AND ma.user_id=$1 AND ma.status='active'))) OR (x.recipient_id=v.owner_id AND ${delegated})) AND x.used_at IS NULL AND x.disabled_at IS NULL AND x.distributed_at IS NULL ORDER BY x.created_at,x.code LIMIT 1 FOR UPDATE OF x SKIP LOCKED) AND used_at IS NULL AND disabled_at IS NULL AND distributed_at IS NULL RETURNING code`,[a.userId,id]);if(!row)throw conflict('Aucun code disponible à distribuer.');return {data:row};});});
 function canAdjust(a){if(!a.isPlatformAdmin&&!(scope.manager(a)&&a.can('settings.general')))throw forbidden('Modification réservée au PDG ou à un gestionnaire autorisé.');}
 app.get(codesRoot+'/adjust-permission',async c=>{const a=acteur(c);return {data:{allowed:Boolean(a.isPlatformAdmin||scope.manager(a)&&a.can('settings.general'))}};});
 app.post(codesRoot+'/venues/:venueId/reduce',async c=>{const a=acteur(c),id=identifiant(c.params.venueId),recipient=identifiant(c.body?.recipientId),count=entier(c.body?.count,1,100);canAdjust(a);return withTransaction(pool,async db=>{
  await codeIssuer(db,a,id);await codeVenue(db,id);
  const {rows}=await db.query(`WITH chosen AS (SELECT code FROM hotel_directory_access_codes WHERE venue_id=$1 AND recipient_id=$2 AND used_at IS NULL AND disabled_at IS NULL AND distributed_at IS NULL ORDER BY created_at DESC,code DESC LIMIT $3 FOR UPDATE) UPDATE hotel_directory_access_codes x SET disabled_at=now(),disabled_by=$4 FROM chosen WHERE x.code=chosen.code RETURNING x.code`,[id,recipient,count,a.userId]);
  if(rows.length!==count)throw conflict('Pas assez de codes actifs non distribués. Pour bloquer un code déjà distribué, désactivez-le dans l’historique.');
  await trace(db,a,id,'hotel.directory_codes_reduced',recipient,`${count} code(s) non distribué(s) désactivé(s).`);return {data:{count:rows.length}};
 });});
 app.post(codesRoot+'/venues/:venueId/disable',async c=>{const a=acteur(c),id=identifiant(c.params.venueId),code=c.body?.code;canAdjust(a);if(typeof code!=='string'||!/^RES-[A-Z0-9]{6}$/.test(code))throw badRequest('Code invalide.');return withTransaction(pool,async db=>{
  await codeIssuer(db,a,id);await codeVenue(db,id);
  const {rows:[r]}=await db.query(`UPDATE hotel_directory_access_codes SET disabled_at=now(),disabled_by=$3 WHERE venue_id=$1 AND code=$2 AND used_at IS NULL AND disabled_at IS NULL RETURNING recipient_id`,[id,code,a.userId]);
  if(!r)throw conflict('Le code est déjà utilisé, désactivé ou introuvable.');await trace(db,a,id,'hotel.directory_code_disabled',r.recipient_id,'Un code actif a été désactivé.');return {data:{ok:true}};
 });});
 async function issueBatch(c,targets,count){const a=acteur(c);if(!targets.length||targets.length*count>100)throw badRequest('Choisissez vos destinataires : 100 codes maximum par envoi.');return withTransaction(pool,async db=>{const codes=[];for(const {id,recipient} of targets){await codeIssuer(db,a,id);await codeVenue(db,id);if(!(await codeRecipients(db,id)).some(r=>r.id===recipient))throw forbidden('Choisissez un marchand actif de cet établissement.');for(let i=0;i<count;i++){let row;for(let n=0;n<12&&!row;n++)row=(await db.query('INSERT INTO hotel_directory_access_codes(code,venue_id,recipient_id,issuer_id) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO NOTHING RETURNING code,created_at,used_at',[reservationAccessCode(),id,recipient,a.userId])).rows[0];if(!row)throw conflict('Impossible de créer tous les codes. Réessayez.');codes.push(row);}await trace(db,a,id,'hotel.directory_codes_issued',recipient,`${count} code(s) d’accès attribué(s).`);}return {status:201,data:codes};});}
 app.post(codesRoot+'/venues/:venueId',async c=>{const id=identifiant(c.params.venueId),d=c.body||{},ids=d.recipientIds??[d.recipientId];if(!Array.isArray(ids)||ids.length>100)throw badRequest('Sélection invalide.');return issueBatch(c,[...new Set(ids.map(identifiant))].map(recipient=>({id,recipient})),entier(d.count,1,100));});
 app.post(codesRoot+'/batch',async c=>{const d=c.body||{};if(!Array.isArray(d.targets)||d.targets.length>100)throw badRequest('Sélection invalide.');const targets=d.targets.map(x=>({id:identifiant(x?.venueId),recipient:identifiant(x?.recipientId)}));return issueBatch(c,[...new Map(targets.map(x=>[x.id+':'+x.recipient,x])).values()],entier(d.count,1,100));});
 app.put(codesRoot+'/venues/:venueId/issuer',async c=>{const a=acteur(c),id=identifiant(c.params.venueId),employee=identifiant(c.body?.employeeId);if(!a.isPlatformAdmin)throw forbidden('Désignation réservée au PDG.');if(typeof c.body?.enabled!=='boolean')throw badRequest('Indiquez si le droit est actif.');
  return withTransaction(pool,async db=>{await codeVenue(db,id);if(c.body.enabled){const {rowCount}=await db.query(`INSERT INTO hotel_directory_code_issuers(user_id,venue_id) SELECT u.id,$2 FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.status IN ('active','activated') AND EXISTS(SELECT 1 FROM venue_members m JOIN hotel_activities h ON h.venue_id=m.venue_id WHERE m.user_id=u.id AND m.status='active' AND m.role_code='hotel_employee' AND m.permissions->'hotel.reservations'='true'::jsonb AND h.suspended_at IS NULL) ON CONFLICT(user_id,venue_id) DO UPDATE SET venue_id=EXCLUDED.venue_id RETURNING user_id`,[employee,id]);if(!rowCount)throw badRequest('Choisissez un employé hôtelier actif autorisé aux réservations.');}else await db.query('DELETE FROM hotel_directory_code_issuers WHERE user_id=$1 AND venue_id=$2',[employee,id]);await trace(db,a,id,'hotel.directory_code_issuer',employee,'Désignation pour les codes d’accès mise à jour.');return {data:{enabled:c.body.enabled}};});
 });
 function directoryHeaders(c){c.res.setHeader('Cache-Control','private, no-store');c.res.setHeader('X-Robots-Tag','noindex, nofollow');}
 async function sourceDirectory(db,code,lock=false){if(typeof code!=='string'||!/^[A-Za-z0-9]{4,24}$/.test(code))return null;
 if(/^RQR[a-f0-9]{20}$/.test(code))return (await db.query(`SELECT v.id,v.name,v.venue_type,v.hotel_directory_only,v.hotel_directory_state,v.hotel_directory_revision,'print' AS kind,NULL AS service_point_id FROM hotel_directory_print_qrs q JOIN venues v ON v.id=q.venue_id JOIN users u ON u.id=v.owner_id WHERE q.public_code=$1 AND v.hotel_directory_only AND v.status='active' AND v.deleted_at IS NULL AND v.hotel_directory_state='enabled' AND v.venue_type IN ('bar','maquis','plein_air') AND u.deleted_at IS NULL AND u.status IN ('active','activated') ${lock?'FOR SHARE OF v':''}`,[code])).rows[0];
  return (await db.query(`SELECT v.id,v.venue_type,v.hotel_directory_only,v.hotel_directory_state,v.hotel_directory_revision,q.kind,q.service_point_id FROM qr_codes q JOIN venues v ON v.id=q.venue_id LEFT JOIN service_points t ON t.id=q.service_point_id AND t.venue_id=v.id JOIN users u ON u.id=v.owner_id
   WHERE q.public_code=$1 AND (q.kind='venue' AND q.service_point_id IS NULL OR q.kind='table' AND t.id IS NOT NULL AND t.is_active AND t.deleted_at IS NULL) AND q.is_active AND q.deleted_at IS NULL AND (q.expires_at IS NULL OR q.expires_at>now()) AND v.status='active' AND v.deleted_at IS NULL AND v.venue_type IN ('bar','restaurant','maquis','plein_air') AND v.hotel_directory_state='enabled' AND u.deleted_at IS NULL AND u.status IN ('active','activated') ${lock?'FOR SHARE OF v':''}`,[code])).rows[0];}
 async function directoryMode(db,lock=false){return (await db.query('SELECT enabled,pass_minutes,revision,access_code_required,access_mode FROM hotel_directory_preparation WHERE singleton'+(lock?' FOR SHARE':''))).rows[0];}
 async function directoryPass(db,c,lock=false){directoryHeaders(c);const mode=await directoryMode(db,lock);if(!mode?.enabled)throw notFound('Le service de recherche est fermé.');
  const token=c.cookies[passCookie];if(typeof token!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(token))throw forbidden('Ouvrez un pass depuis le QR de votre établissement ou de votre table.');
  const {rows:[pass]}=await db.query('SELECT token_hash,expires_at,used_at,revision,source_venue_id,source_revision FROM hotel_directory_test_passes WHERE token_hash=$1'+(lock?' FOR UPDATE':''),[empreinte(token)]);
  if(!pass||pass.used_at||pass.revision!==mode.revision||pass.expires_at<=new Date())throw forbidden('Ce pass est terminé ou expiré. Revenez au menu ouvert par le QR.');
  const {rows:[v]}=await db.query('SELECT venue_type,status,hotel_directory_state,hotel_directory_revision FROM venues WHERE id=$1 AND deleted_at IS NULL '+(lock?'FOR SHARE':''),[pass.source_venue_id]);
  if(!directoryVenue.passEligible(v,pass.source_revision))throw forbidden('L’accès à l’annuaire a été désactivé dans l’établissement d’origine.');return pass;
 }
 app.get(directory+'/status',async c=>{directoryHeaders(c);const mode=await directoryMode(pool),source=await sourceDirectory(pool,c.query.get('qr'));return {data:{enabled:!!(mode?.enabled&&source),codeRequired:mode?.access_mode!=='electronic_preview',electronicPreview:mode?.access_mode!=='code',electronicOnly:mode?.access_mode==='electronic_preview',priceXof:500,venueName:source?.kind==='print'?source.name:null}};});
 app.post(directory+'/pass',async c=>{directoryHeaders(c);
  const before=await directoryMode(pool);
  if(before?.enabled&&before.access_mode!=='electronic_preview'){const {rowCount}=await pool.query(`INSERT INTO hotel_directory_code_attempts AS a(ip_hash,window_start,attempts) VALUES($1,date_bin('15 minutes',now(),'2000-01-01'::timestamptz),1) ON CONFLICT(ip_hash,window_start) DO UPDATE SET attempts=a.attempts+1 WHERE a.attempts<20 RETURNING attempts`,[empreinte(c.ip||'unknown')]);if(!rowCount)throw conflict('Trop de tentatives. Réessayez dans quelques minutes.');}
  return withTransaction(pool,async db=>{
  const mode=await directoryMode(db,true);if(!mode?.enabled)throw notFound('Le service de recherche est fermé.');if(mode.access_mode==='electronic_preview')throw conflict('Le paiement électronique n’est pas encore disponible.');const source=await sourceDirectory(db,c.body?.qr,true);if(!source)throw notFound('QR d’établissement ou de table introuvable.');if(source.kind==='table'&&!source.hotel_directory_only)await tableLeases.requireLive(db,source.service_point_id,c.cookies.md_visitor);
  const prior=c.cookies[passCookie];if(typeof prior==='string'&&/^[A-Za-z0-9_-]{32}$/.test(prior)){
   const {rows:[p]}=await db.query(`SELECT expires_at FROM hotel_directory_test_passes WHERE token_hash=$1 AND revision=$2 AND used_at IS NULL AND expires_at>now() AND source_venue_id=$3 AND source_revision=$4` ,[empreinte(prior),mode.revision,source.id,source.hotel_directory_revision]);if(p)return {data:{expiresAt:p.expires_at}};
  }
  await consumeReservationAccessCode(db,source.id,c.body?.accessCode);
  const token=jeton();const {rows:[p]}=await db.query(`INSERT INTO hotel_directory_test_passes(token_hash,source_venue_id,revision,expires_at,source_revision) VALUES($1,$2,$3,now()+$4::int*interval '1 minute',$5) RETURNING expires_at`,[empreinte(token),source.id,mode.revision,mode.pass_minutes,source.hotel_directory_revision]);
  c.setCookie(passCookie,token,{httpOnly:true,secure:config.cookieSecure,sameSite:'Strict',maxAge:mode.pass_minutes*60});return {data:{expiresAt:p.expires_at}};
 });});
 app.get(directory+'/venues',async c=>{const pass=await directoryPass(pool,c);const q=texte(c.query.get('area'),120),kind=c.query.get('kind')||'',max=c.query.get('max')?entier(c.query.get('max'),1,2147483647):null;
  if(!['','hotel','residence'].includes(kind))throw badRequest('Type d’établissement invalide.');
  const {rows}=await pool.query(`WITH eligibles AS (
    SELECT v.id,v.slug,COALESCE(NULLIF(h.public_name,''),v.name) AS name,v.city,COALESCE(NULLIF(h.public_address,''),CASE WHEN v.venue_type='hotel' THEN v.address ELSE '' END) AS address,h.directory_type,h.check_out,v.timezone
    FROM hotel_activities h JOIN venues v ON v.id=h.venue_id JOIN users u ON u.id=v.owner_id WHERE h.suspended_at IS NULL AND v.deleted_at IS NULL AND v.status='active' AND u.deleted_at IS NULL AND u.status IN ('active','activated') AND ($2='' OR h.directory_type=$2)
   ), categories AS (
    SELECT e.id,e.slug,e.name,e.city,e.address,e.directory_type,COALESCE(cat.name,'Non classée') AS category,count(*)::int AS count,min(r.nightly_xof) AS price
    FROM eligibles e JOIN hotel_rooms r ON r.venue_id=e.id AND r.archived_at IS NULL AND r.state='available' LEFT JOIN hotel_room_categories cat ON cat.id=r.category_id AND cat.venue_id=e.id
    CROSS JOIN LATERAL (SELECT ((now() AT TIME ZONE e.timezone)::date+1+e.check_out::time) AT TIME ZONE e.timezone AS ends_at) t
    WHERE ($1='' OR strpos(lower(concat_ws(' ',e.name,e.city,e.address)),lower($1))>0) AND ($3::int IS NULL OR r.nightly_xof<=$3)
    AND (r.book_from IS NULL OR r.book_from<=now()) AND (r.book_until IS NULL OR r.book_until>=t.ends_at)
    AND NOT EXISTS (SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.state IN ('confirmed','completed') AND s.starts_at<t.ends_at AND s.ends_at>now())
    GROUP BY e.id,e.slug,e.name,e.city,e.address,e.directory_type,cat.name)
   SELECT slug,name,city,address,directory_type,min(price) AS price,json_agg(json_build_object('label',category,'count',count) ORDER BY category) AS categories FROM categories GROUP BY slug,name,city,address,directory_type ORDER BY name,slug LIMIT 200`,[q,kind,max]);
  return {data:{rows,expiresAt:pass.expires_at,watermark:pass.token_hash.slice(0,10).toUpperCase()}};
 });
 app.get('/api/hotel/workspaces',async c=>{const a=acteur(c);
  const {rows}=await pool.query(`SELECT v.id,v.name,v.slug,v.venue_type,v.city,v.logo_url,CASE WHEN h.photo_1 IS NOT NULL THEN '/api/media/' || h.photo_1::text END AS cover_url,h.suspended_at,(v.owner_id=$1) AS owner,
   CASE WHEN v.owner_id=$1 THEN NULL ELSE NULLIF(btrim(vm.permissions->>'hotel_title'),'') END AS staff_title,
   (v.owner_id=$1 OR vm.permissions->'hotel.rooms'='true'::jsonb) IS TRUE AS rooms,
   (v.owner_id=$1 OR vm.permissions->'hotel.reservations'='true'::jsonb) IS TRUE AS reservations,
   (vm.permissions->'hotel.cleaning'='true'::jsonb) IS TRUE AS cleaning,
   (v.owner_id=$1 OR vm.permissions->'hotel.finance'='true'::jsonb) IS TRUE AS finance,
   (v.owner_id=$1 OR vm.permissions->'hotel.gate'='true'::jsonb) IS TRUE AS gate,
   (v.owner_id=$1 OR vm.permissions->'hotel.restaurant'='true'::jsonb) IS TRUE AS restaurant
   FROM hotel_activities h JOIN venues v ON v.id=h.venue_id JOIN users u ON u.id=v.owner_id
   LEFT JOIN venue_members vm ON vm.venue_id=v.id AND vm.user_id=$1 AND vm.status='active'
   WHERE v.deleted_at IS NULL AND v.status='active' AND u.deleted_at IS NULL AND u.status IN ('active','activated')
   AND (v.owner_id=$1 OR vm.permissions->'hotel.rooms'='true'::jsonb OR vm.permissions->'hotel.reservations'='true'::jsonb OR vm.permissions->'hotel.cleaning'='true'::jsonb OR vm.permissions->'hotel.finance'='true'::jsonb OR vm.permissions->'hotel.gate'='true'::jsonb OR vm.permissions->'hotel.restaurant'='true'::jsonb)
   ORDER BY v.name`,[a.userId]);return {data:rows};});
 const hotelDroits=['hotel.rooms','hotel.reservations','hotel.cleaning','hotel.finance','hotel.gate','hotel.restaurant'];
 const droitsEquipe=d=>{if(!Array.isArray(d)||d.some(x=>!hotelDroits.includes(x)))throw badRequest('Droits hôteliers invalides.');return Object.fromEntries(hotelDroits.map(x=>[x,d.includes(x)]));};
 const fonctionsHotel=Object.freeze({
  reception:{title:'Réceptionniste',rights:['hotel.rooms','hotel.reservations']},
  housekeeping:{title:'Femme ou homme de chambre',rights:['hotel.cleaning']},
  security:{title:'Vigile',rights:['hotel.gate']}
 });
 function permissionsEquipe(d){
  if(d.job===undefined)return {...droitsEquipe(d.permissions),hotel_title:texte(d.title,100,true)};
  if(typeof d.job!=='string'||!Object.hasOwn(fonctionsHotel,d.job))throw badRequest('Fonction hôtelière invalide.');
  const f=fonctionsHotel[d.job];return {...droitsEquipe([...f.rights,...(d.permissions?.includes('hotel.restaurant')?['hotel.restaurant']:[])]),hotel_title:f.title,hotel_job:d.job};
 }
 function proprietaire(v){if(!v.is_owner)throw forbidden('Cette opération est réservée au propriétaire.');}
 app.post(prefix+'/gate/verify',async c=>{const {v,a}=await lieu(c,'hotel.gate');c.res.setHeader('Cache-Control','no-store');const code=codeReservation(c.body?.code);
  if(!referenceValide(code))return {data:{valid:false}};
  return withTransaction(pool,async db=>{
   const {rows:[r]}=await db.query(`SELECT s.id,s.starts_at,s.ends_at,r.name AS room_name FROM hotel_room_schedule s JOIN hotel_activities h ON h.venue_id=s.venue_id JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id
      WHERE r.archived_at IS NULL AND s.venue_id=$1 AND s.reference=$2 AND s.kind<>'block' AND s.state='confirmed' AND h.suspended_at IS NULL
        AND s.checked_out_at IS NULL AND s.ends_at>now() AND NOT s.gate_disabled`,[v.id,code]);
   if(r)await trace(db,a,v.id,'hotel.gate_verified',r.id,'Référence vérifiée à l’entrée.');
   return {data:r?{valid:true,stay:{room_name:r.room_name,starts_at:r.starts_at,ends_at:r.ends_at,timezone:v.timezone}}:{valid:false}};
  });});
 app.get(prefix+'/team',async c=>{const {v}=await lieu(c);proprietaire(v);
  const [{rows:members},{rows:rooms}]=await Promise.all([pool.query(`SELECT m.user_id,u.display_name,u.username,m.status,m.permissions FROM venue_members m JOIN users u ON u.id=m.user_id WHERE m.venue_id=$1 AND m.role_code='hotel_employee' AND m.status<>'removed' AND u.deleted_at IS NULL ORDER BY u.display_name`,[v.id]),pool.query(`SELECT r.id,r.name,ARRAY(SELECT h.user_id FROM hotel_housekeeping h WHERE h.venue_id=r.venue_id AND h.room_id=r.id ORDER BY h.user_id) AS user_ids FROM hotel_rooms r WHERE r.venue_id=$1 AND r.archived_at IS NULL ORDER BY r.name,r.id`,[v.id])]);return {data:{members,rooms}};});
 app.post(prefix+'/team',async c=>{const {v,a}=await lieu(c);proprietaire(v);const d=c.body||{},permissions=permissionsEquipe(d),name=texte(d.name,120,true),username=texte(d.username,40,true),password=d.password;
  if(!/^[A-Za-z0-9._-]{2,40}$/.test(username))throw badRequest('Identifiant invalide.');const check=validatePassword(password);if(!check.ok)throw badRequest(check.message);
  const hash=await hashPassword(password);
  try{return await withTransaction(pool,async db=>{const {rows:[quota]}=await db.query('SELECT max_hotel_staff FROM venues WHERE id=$1 FOR UPDATE',[v.id]);const {rows:[n]}=await db.query("SELECT count(*)::int AS n FROM venue_members WHERE venue_id=$1 AND role_code='hotel_employee' AND status<>'removed'",[v.id]);if(quota.max_hotel_staff!==null&&n.n>=quota.max_hotel_staff)throw conflict('Limite de personnel hôtelier atteinte. Contactez votre gestionnaire.','HOTEL_STAFF_QUOTA');
   const {rows:[u]}=await db.query(`INSERT INTO users(username,display_name,password_hash,password_algo,status,must_change_password) VALUES($1,$2,$3,'bcrypt','active',true) RETURNING id`,[username,name,hash]);
   await db.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'hotel_employee')",[u.id]);
   await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status,permissions,joined_at) VALUES($1,$2,'hotel_employee','active',$3::jsonb,now())",[v.id,u.id,JSON.stringify(permissions)]);await trace(db,a,v.id,'hotel.staff_created',u.id,'Compte hôtelier créé.');return {status:201,data:{id:u.id}};});}catch(e){if(e.code==='23505')throw conflict('Cet identifiant est déjà utilisé.');throw e;}});
 app.put(prefix+'/team/:id',async c=>{const {v,a}=await lieu(c);proprietaire(v);const id=identifiant(c.params.id),d=c.body||{},permissions=permissionsEquipe(d);
 if(!['active','suspended'].includes(d.status))throw badRequest('État du compte invalide.');return withTransaction(pool,async db=>{const {rowCount}=await db.query("UPDATE venue_members SET status=$3,permissions=permissions||$4::jsonb,updated_at=now() WHERE venue_id=$1 AND user_id=$2 AND role_code='hotel_employee' AND status<>'removed'",[v.id,id,d.status,JSON.stringify(permissions)]);if(!rowCount)throw notFound();await trace(db,a,v.id,'hotel.staff_updated',id,'Droits hôteliers mis à jour.');return {data:{id}};});});
 async function affecter(db,v,a,room,users,replace){
  if(!(await db.query('SELECT id FROM hotel_rooms WHERE venue_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE',[v.id,room])).rowCount)throw notFound();
  if(users.length!==(await db.query(`SELECT m.user_id FROM venue_members m JOIN users u ON u.id=m.user_id
   WHERE m.venue_id=$1 AND m.user_id=ANY($2::uuid[]) AND m.role_code='hotel_employee' AND m.status='active'
   AND u.deleted_at IS NULL AND u.status IN ('active','activated')
   AND (m.permissions->'hotel.cleaning'='true'::jsonb OR m.permissions->'hotel.reservations'='true'::jsonb)`,[v.id,users])).rowCount)throw badRequest('Choisissez uniquement des membres actifs de l’entretien ou de la réception.');
  if(replace)await db.query('DELETE FROM hotel_housekeeping WHERE venue_id=$1 AND room_id=$2 AND NOT(user_id=ANY($3::uuid[]))',[v.id,room,users]);
  await db.query('INSERT INTO hotel_housekeeping(venue_id,room_id,user_id) SELECT $1,$2,u FROM unnest($3::uuid[]) AS u ON CONFLICT(room_id,user_id) DO NOTHING',[v.id,room,users]);
  await trace(db,a,v.id,'hotel.cleaning_assignment',room,'Affectation de chambre mise à jour.');
 }
 const roomKey=value=>identifiant(value).toLowerCase();
 const agents=value=>{if(!Array.isArray(value)||value.length>250)throw badRequest('Liste de personnel invalide.');return [...new Set(value.map(roomKey))];};
 app.put(prefix+'/housekeeping/assignments',async c=>{const {v,a}=await lieu(c);proprietaire(v);const list=c.body?.assignments;
  if(!Array.isArray(list)||!list.length||list.length>250)throw badRequest('Sélectionnez entre 1 et 250 chambres.');
  const changes=list.map(x=>[roomKey(x?.roomId),agents(x?.userIds)]).sort(([x],[y])=>x.localeCompare(y));
  if(new Set(changes.map(([r])=>r)).size!==changes.length)throw badRequest('Une chambre figure plusieurs fois.');
  return withTransaction(pool,async db=>{for(const [r,u] of changes)await affecter(db,v,a,r,u,true);return {data:{count:changes.length}};});
 });
 // Client historique : un utilisateur ajoute une affectation, sans écraser les autres.
 app.put(prefix+'/housekeeping/:id/assignment',async c=>{const {v,a}=await lieu(c);proprietaire(v);const room=roomKey(c.params.id),u=c.body?.userId;
  if(!u)throw badRequest('Rechargez cette page pour modifier les affectations.');
  return withTransaction(pool,async db=>{await affecter(db,v,a,room,[roomKey(u)],false);return {data:{id:room}};});
 });
 app.get(prefix+'/housekeeping',async c=>{const {v,a}=await lieu(c);
  const staff=Boolean(v.member_role)&&!scope.manager(a)&&!a.isPlatformAdmin;
  const cleaning=staff&&v.member_permissions?.['hotel.cleaning']===true;
  if(!v.is_owner&&!cleaning&&!(staff&&v.member_permissions?.['hotel.reservations']===true))throw forbidden('Vous ne disposez pas de ce droit hôtelier.');
  return {data:(await pool.query('SELECT r.id,r.name,r.state,$3::boolean AS can_clean FROM hotel_rooms r JOIN hotel_housekeeping h ON h.room_id=r.id WHERE r.venue_id=$1 AND h.venue_id=$1 AND h.user_id=$2 AND r.archived_at IS NULL ORDER BY r.name,r.id',[v.id,a.userId,cleaning])).rows};
 });
 app.put(prefix+'/housekeeping/:id',async c=>{const {v,a}=await lieu(c,'hotel.cleaning');const room=identifiant(c.params.id),state=c.body?.state;if(!['available','cleaning'].includes(state))throw badRequest('État d’entretien invalide.');
 return withTransaction(pool,async db=>{const {rows:[r]}=await db.query('SELECT r.state FROM hotel_rooms r JOIN hotel_housekeeping h ON h.room_id=r.id WHERE r.venue_id=$1 AND r.id=$2 AND h.user_id=$3 AND r.archived_at IS NULL FOR UPDATE OF r,h',[v.id,room,a.userId]);if(!r)throw notFound();if(!['available','cleaning'].includes(r.state))throw conflict('Cette chambre ne peut pas être traitée par l’entretien.');
 if((await db.query("SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND kind<>'block' AND state='confirmed' AND checked_in_at IS NULL AND starts_at<=now() AND ends_at>now() LIMIT 1",[room])).rowCount&&state==='cleaning')throw conflict('Une arrivée est prévue sur le créneau en cours.');
 await db.query('UPDATE hotel_rooms SET state=$2 WHERE id=$1',[room,state]);await trace(db,a,v.id,'hotel.cleaning_status',room,'État d’entretien mis à jour.');return {data:{id:room,state}};});});
 app.get(prefix+'/activity',async c=>{const {v,a}=await lieu(c,null,false);if(!v.is_owner&&!v.member_role)throw forbidden();
  const {rows:[activite]}=await pool.query('SELECT * FROM hotel_activities WHERE venue_id=$1',[v.id]);
  const demande=v.is_owner?(await pool.query('SELECT status,note,created_at FROM hotel_activity_requests WHERE venue_id=$1 ORDER BY created_at DESC LIMIT 1',[v.id])).rows[0]:null;
  return {data:{active:Boolean(activite),suspended:Boolean(activite?.suspended_at),owner:v.is_owner,timezone:v.timezone,demande:demande||null,canRequest:v.is_owner&&!activite,rooms:Boolean(activite)&&(v.is_owner||v.member_permissions?.['hotel.rooms']===true),reservations:Boolean(activite)&&(v.is_owner||v.member_permissions?.['hotel.reservations']===true)}};});
 app.post(prefix+'/activity/request',async c=>{const {v,a}=await lieu(c,null,false);if(!v.is_owner)throw forbidden();
  return withTransaction(pool,async db=>{await db.query('SELECT 1 FROM venues WHERE id=$1 FOR UPDATE',[v.id]);
   if((await db.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1',[v.id])).rowCount)throw conflict('L’activité est déjà activée.');
   const {rows:[r]}=await db.query(`INSERT INTO hotel_activity_requests(venue_id,requester_id,note) VALUES($1,$2,$3)
     ON CONFLICT(venue_id) WHERE status='pending' DO NOTHING RETURNING id,status`,[v.id,a.userId,texte(c.body?.note,1000)]);
   if(!r)throw conflict('Une demande est déjà en attente.');await trace(db,a,v.id,'hotel.activity_requested',r.id,'Demande d’ajout de l’activité Hôtellerie.');return {status:201,data:r};});});
 app.get('/api/admin/hotel/requests',async c=>{const a=examinateur(c);return {data:(await pool.query(`SELECT r.id,r.status,r.note,r.created_at,v.name,v.country_code FROM hotel_activity_requests r JOIN venues v ON v.id=r.venue_id WHERE v.deleted_at IS NULL AND ${scope.lieux('v.id','$1')} AND ${pays('$1')} ORDER BY (r.status='pending') DESC,r.created_at DESC LIMIT 250`,[scope.manager(a)])).rows};});
 app.get('/api/admin/hotel/stats',async c=>{const a=examinateur(c);const {rows:[r]}=await pool.query(`WITH hotels AS(SELECT h.venue_id,h.suspended_at,v.status FROM hotel_activities h JOIN venues v ON v.id=h.venue_id WHERE v.deleted_at IS NULL AND ${scope.lieux('v.id','$1')} AND ${pays('$1')}), stays AS(SELECT s.state,s.ends_at,s.confirm_by FROM hotel_room_schedule s JOIN hotels h ON h.venue_id=s.venue_id WHERE s.kind<>'block')
 SELECT (SELECT count(*)::int FROM hotels) AS hotels,(SELECT count(*)::int FROM hotels WHERE suspended_at IS NULL AND status='active') AS active,(SELECT count(*)::int FROM hotel_rooms r JOIN hotels h ON r.venue_id=h.venue_id WHERE r.archived_at IS NULL) AS rooms,
 count(*) FILTER(WHERE state='pending' AND ends_at>now() AND (confirm_by IS NULL OR confirm_by>now()))::int AS pending,count(*) FILTER(WHERE state='confirmed' AND ends_at>now())::int AS confirmed FROM stays`,[scope.manager(a)]);return {data:r};});
 app.get('/api/admin/hotel/registrations',async c=>{const a=examinateur(c);return {data:(await pool.query(`SELECT v.name,v.country_code,v.created_at,v.owner_id FROM venues v JOIN users u ON u.id=v.owner_id
  WHERE v.venue_type='hotel' AND u.status='pending' AND u.deleted_at IS NULL AND v.deleted_at IS NULL AND ${scope.lieux('v.id','$1')} AND ${pays('$1')} ORDER BY v.created_at DESC LIMIT 250`,[scope.manager(a)])).rows.map(h=>({...h,can_view_merchant:a.isPlatformAdmin||a.can('merchants.view')}))};});
 app.get('/api/admin/hotel/venues',async c=>{const a=examinateur(c);return {data:(await pool.query(`SELECT v.id,v.name,v.slug,v.status,v.country_code,h.suspended_at,
  (SELECT count(*)::int FROM hotel_rooms r WHERE r.venue_id=v.id AND r.archived_at IS NULL) AS rooms,
  (SELECT count(*)::int FROM hotel_room_schedule s WHERE s.venue_id=v.id AND s.kind<>'block' AND s.state='confirmed' AND s.ends_at>now()) AS confirmed
  FROM hotel_activities h JOIN venues v ON v.id=h.venue_id WHERE v.deleted_at IS NULL AND ${scope.lieux('v.id','$1')} AND ${pays('$1')} ORDER BY v.name LIMIT 250`,[scope.manager(a)])).rows.map(h=>({...h,can_manage:a.isPlatformAdmin||a.can('merchants.suspend')}))};});
 app.post('/api/admin/hotel/venues/:id/status',async c=>{const a=examinateur(c),id=identifiant(c.params.id),suspendre=c.body?.suspended;
  if(!a.isPlatformAdmin&&!a.can('merchants.suspend'))throw forbidden('Vous ne pouvez pas suspendre cette activité.');if(typeof suspendre!=='boolean')throw badRequest('État invalide.');
  return withTransaction(pool,async db=>{await verifierLieu(db,id,a);const {rows:[v]}=await db.query('SELECT status FROM venues WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[id]);if(!v)throw notFound();
   if(!suspendre&&v.status!=='active')throw conflict('L’établissement doit être actif pour rouvrir l’hôtel.');
   const {rowCount}=await db.query('UPDATE hotel_activities SET suspended_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE venue_id=$1',[id,suspendre]);if(!rowCount)throw notFound();
   await trace(db,a,id,'hotel.activity_status',id,suspendre?'Activité Hôtellerie suspendue.':'Activité Hôtellerie réactivée.');return {data:{suspended:suspendre}};});});
 app.post('/api/admin/hotel/requests/:id/decision',async c=>{const a=examinateur(c),id=identifiant(c.params.id),decision=c.body?.decision;if(!['approved','refused'].includes(decision))throw badRequest('Décision invalide.');
  return withTransaction(pool,async db=>{const {rows:[ref]}=await db.query('SELECT venue_id FROM hotel_activity_requests WHERE id=$1',[id]);if(!ref)throw notFound();await verifierLieu(db,ref.venue_id,a);
   const {rows:[v]}=await db.query('SELECT id,status FROM venues WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[ref.venue_id]);if(!v)throw notFound();if(decision==='approved'&&v.status!=='active')throw conflict('Activez d’abord l’établissement.');
   const {rows:[r]}=await db.query("UPDATE hotel_activity_requests SET status=$2,reviewed_at=now(),reviewer_id=$3,note=$4 WHERE id=$1 AND status='pending' RETURNING id,status",[id,decision,a.userId,texte(c.body?.note,1000)]);
   if(!r)throw conflict('Cette demande a déjà été traitée.');if(decision==='approved')await db.query('INSERT INTO hotel_activities(venue_id,activated_by) VALUES($1,$2) ON CONFLICT DO NOTHING',[v.id,a.userId]);
   await trace(db,a,v.id,'hotel.activity_reviewed',id,decision==='approved'?'Activité Hôtellerie activée.':'Demande Hôtellerie refusée.');return {data:r};});});
 app.get(prefix+'/rooms',async c=>{const {v}=await lieu(c,'hotel.rooms');return {data:{rooms:(await pool.query(`SELECT ${salleSql},r.service_qr_state, CASE WHEN r.state='available' AND EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.kind<>'block' AND s.state='confirmed' AND s.starts_at<=now() AND s.ends_at>now()) THEN 'reserved' ELSE r.state END AS display_state FROM hotel_rooms r WHERE r.venue_id=$1 AND r.archived_at IS NULL ORDER BY r.name`,[v.id])).rows,categories:(await pool.query('SELECT id,name FROM hotel_room_categories WHERE venue_id=$1 AND archived_at IS NULL ORDER BY name',[v.id])).rows}};});
 app.post(prefix+'/categories/defaults',async c=>{const {v}=await lieu(c,'hotel.rooms');
  const defaults=['Chambre standard','Chambre supérieure','Chambre deluxe','Chambre simple','Chambre double','Chambre twin','Chambre triple','Chambre quadruple','Chambre familiale','Chambres communicantes','Suite junior','Suite','Suite exécutive','Suite présidentielle','Studio','Appartement'];
  const {rowCount}=await pool.query(`INSERT INTO hotel_room_categories(venue_id,name) SELECT $1,name FROM unnest($2::text[]) AS t(name) ON CONFLICT (venue_id,lower(btrim(name))) WHERE archived_at IS NULL DO NOTHING`,[v.id,defaults]);
  return {data:{added:rowCount}};
 });
 app.post(prefix+'/categories',async c=>{const {v}=await lieu(c,'hotel.rooms');try{const {rows:[r]}=await pool.query('INSERT INTO hotel_room_categories(venue_id,name) VALUES($1,$2) RETURNING id,name',[v.id,texte(c.body?.name,100,true)]);return {status:201,data:r};}catch(e){if(e.code==='23505')throw conflict('Cette catégorie existe déjà.');throw e;}});
 async function sauvegarder(c,modif){const {v,a}=await lieu(c,'hotel.rooms'),d=c.body||{},id=modif?identifiant(c.params.id):null;
  const state=d.state??'available';if(!['available','occupied','cleaning','unavailable'].includes(state))throw badRequest('État de la chambre invalide.');
  const category=d.categoryId?identifiant(d.categoryId):null;
  const valeurs=[v.id,category,texte(d.name,100,true),texte(d.description,2000),texte(d.equipment,2000),entier(d.capacity,1,100),entier(d.nightlyXof,0,100000000),d.hourlyXof==null||d.hourlyXof===''?null:entier(d.hourlyXof,0,100000000),state];
  if(d.photos!==undefined&&(!Array.isArray(d.photos)||d.photos.length>2))throw badRequest('Deux photos maximum par chambre.');
  try{return await withTransaction(pool,async db=>{
   if(category&&!(await db.query('SELECT 1 FROM hotel_room_categories WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[category,v.id])).rowCount)throw badRequest('Catégorie de chambre invalide.');
   const old=modif?(await db.query('SELECT id,photo_1,photo_2,included_guests,extra_guest_nightly_xof FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL FOR UPDATE',[id,v.id])).rows[0]:null;if(modif&&!old)throw notFound('Chambre introuvable.');
   if(old&&state!=='occupied'&&(await db.query("SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND state='confirmed' AND checked_in_at IS NOT NULL AND checked_out_at IS NULL LIMIT 1",[old.id])).rowCount)throw conflict('Enregistrez le départ à la réception avant de changer l’état de la chambre.');
   let photos=[old?.photo_1??null,old?.photo_2??null];
   if(d.photos!==undefined){photos=await Promise.all([0,1].map(async i=>{const photo=d.photos[i];if(photo==null)return null;if(photo==='conserver')return old?.[`photo_${i+1}`]??null;
    if(typeof photo!=='string')throw badRequest('Photo invalide.');return (await media.enregistrer({venueId:v.id,ownerId:a.userId,kind:'hotel_room',dataUrl:photo,db})).id;}));}
   const occupation=occupancyInput(d,valeurs[5],old);
   const {rows:[r]}=modif?await db.query(`UPDATE hotel_rooms SET category_id=$2,name=$3,description=$4,equipment=$5,capacity=$6,nightly_xof=$7,hourly_xof=$8,state=$9,photo_1=$10,photo_2=$11,included_guests=$13,extra_guest_nightly_xof=$14 WHERE id=$12 AND venue_id=$1 RETURNING id`,[...valeurs,...photos,id,...occupation]):await db.query(`INSERT INTO hotel_rooms(venue_id,category_id,name,description,equipment,capacity,nightly_xof,hourly_xof,state,photo_1,photo_2,included_guests,extra_guest_nightly_xof) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,[...valeurs,...photos,...occupation]);
   await db.query('UPDATE hotel_rooms SET beds=COALESCE($2,beds),room_terms=COALESCE($3,room_terms) WHERE id=$1',[r.id,d.beds==null?null:entier(d.beds,1,100),d.roomTerms==null?null:texte(d.roomTerms,1500)]);
   if(d.roomNumber!==undefined)await db.query('UPDATE hotel_rooms SET room_number=$2 WHERE id=$1',[r.id,texte(d.roomNumber,24)||null]);
   await trace(db,a,v.id,modif?'hotel.room_updated':'hotel.room_created',r.id,modif?'Chambre modifiée.':'Chambre ajoutée.');return {status:modif?200:201,data:r};});}catch(e){if(e.code==='23505')throw conflict('Ce nom ou numéro de chambre est déjà utilisé.');throw e;}}
 app.get(prefix+'/room-models',async c=>{
  const {v}=await lieu(c,'hotel.rooms');c.res.setHeader('Cache-Control','no-store');
  const from=c.query.get('from'),to=c.query.get('to');let start,end;
  if(from||to){if(!from||!to||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||Date.parse(from)>=Date.parse(to))throw badRequest('Indiquez une période valide.');start=new Date(from);end=new Date(to);}
  else{start=new Date();end=new Date(+start+1000);}
  const {rows}=await pool.query(`SELECT m.id AS model_id,m.name AS model_name,x.id AS variant_id,x.label,COUNT(r.id)::int AS total,
   COUNT(r.id) FILTER (WHERE r.state='available' AND (r.book_from IS NULL OR r.book_from<=$2) AND (r.book_until IS NULL OR r.book_until>=$3) AND NOT EXISTS
     (SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.starts_at<$3 AND s.ends_at>$2 AND (s.state IN ('confirmed','completed') OR (s.state='pending' AND s.confirm_by>now()))))::int AS remaining
   FROM hotel_room_models m JOIN hotel_room_variants x ON x.venue_id=m.venue_id AND x.model_id=m.id
   LEFT JOIN hotel_rooms r ON r.venue_id=x.venue_id AND r.model_variant_id=x.id AND r.archived_at IS NULL
   WHERE m.venue_id=$1 GROUP BY m.id,x.id ORDER BY m.name,x.label`,[v.id,start,end]);return {data:rows};
 });
 app.post(prefix+'/room-models',async c=>{
  const {v,a}=await lieu(c,'hotel.rooms'),d=c.body||{},name=texte(d.name,75,true),description=texte(d.description,2000),capacity=entier(d.capacity,1,100),base=entier(d.nightlyXof,0,100000000);
  if(!Array.isArray(d.variants)||!d.variants.length||d.variants.length>20)throw badRequest('Ajoutez entre 1 et 20 variantes.');
  const occupation=occupancyInput(d,capacity);
  const variants=d.variants.map(r=>({label:texte(r?.label,65,true),count:entier(r?.count,1,100),extra:entier(r?.extra??0,0,100000000)}));
  if(new Set(variants.map(r=>r.label.toLowerCase())).size!==variants.length||variants.reduce((n,r)=>n+r.count,0)>100||variants.some(r=>base+r.extra>100000000))throw badRequest('Vérifiez les variantes, les quantités et les prix.');
  const photos=d.photos??[];if(!Array.isArray(photos)||photos.length>2||photos.some(p=>p!=null&&typeof p!=='string'))throw badRequest('Deux photos maximum par modèle.');
  const category=d.categoryId?identifiant(d.categoryId):null;
  try{return await withTransaction(pool,async db=>{
   if(category&&!(await db.query('SELECT 1 FROM hotel_room_categories WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[category,v.id])).rowCount)throw badRequest('Catégorie de chambre invalide.');
   const {rows:[model]}=await db.query('INSERT INTO hotel_room_models(venue_id,name) VALUES($1,$2) RETURNING id',[v.id,name]);
   const assets=[];for(const img of photos)assets.push(img?(await media.enregistrer({venueId:v.id,ownerId:a.userId,kind:'hotel_room',dataUrl:img,db})).id:null);
   let number=0;
   for(const r of variants){const {rows:[variant]}=await db.query('INSERT INTO hotel_room_variants(venue_id,model_id,label) VALUES($1,$2,$3) RETURNING id',[v.id,model.id,r.label]);
    for(let i=0;i<r.count;i++)await db.query(`INSERT INTO hotel_rooms(venue_id,category_id,name,description,equipment,capacity,nightly_xof,state,photo_1,photo_2,model_variant_id,included_guests,extra_guest_nightly_xof) VALUES($1,$2,$3,$4,$5,$6,$7,'available',$8,$9,$10,$11,$12)`,[v.id,category,name+' · '+(++number),description,r.label,capacity,base+r.extra,assets[0]??null,assets[1]??null,variant.id,...occupation]);
   }
   await trace(db,a,v.id,'hotel.room_model_created',model.id,'Modèle de chambres ajouté.');return {status:201,data:{id:model.id,quantity:number}};
  });}catch(e){if(e.code==='23505')throw conflict('Un nom de chambre est déjà utilisé.');throw e;}
 });
 app.post(prefix+'/rooms',c=>sauvegarder(c,false));app.put(prefix+'/rooms/:id',c=>sauvegarder(c,true));
 async function changerEtatChambre(c,state){
  if(!['available','occupied','cleaning'].includes(state))throw badRequest('État de chambre invalide.');
  const {v,a}=await lieu(c,'hotel.rooms'),id=identifiant(c.params.id);
  return withTransaction(pool,async db=>{
   const {rows:[r]}=await db.query('SELECT state FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL FOR UPDATE',[id,v.id]);
   if(!r)throw notFound('Chambre introuvable.');
   if(state!=='occupied'&&(await db.query("SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND venue_id=$2 AND state='confirmed' AND checked_in_at IS NOT NULL AND checked_out_at IS NULL LIMIT 1",[id,v.id])).rowCount)
    throw conflict('Cette chambre est encore occupée. Enregistrez d’abord le départ à la réception.','HOTEL_CHECKOUT_REQUIRED');
   if(r.state!==state){
    await db.query("UPDATE hotel_rooms SET state=$3 WHERE id=$1 AND venue_id=$2",[id,v.id,state]);
    await trace(db,a,v.id,'hotel.room_updated',id,({available:'Chambre rendue disponible.',occupied:'Chambre marquée occupée.',cleaning:'Chambre mise en nettoyage.'})[state]);
   }
   return {data:{id,state}};
  });
 }
 app.post(prefix+'/rooms/:id/make-available',c=>changerEtatChambre(c,'available'));
 app.post(prefix+'/rooms/:id/state',c=>changerEtatChambre(c,c.body?.state));
 app.put(prefix+'/rooms/:id/availability',async c=>{const {v,a}=await lieu(c,'hotel.rooms'),id=identifiant(c.params.id),d=c.body||{};
  const date=x=>{if(x==null||x==='')return null;if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(x)||!Number.isFinite(Date.parse(x)))throw badRequest('Date de disponibilité invalide.');return new Date(x);};
  const from=date(d.from),until=date(d.until);if(from&&until&&from>=until)throw badRequest('La fin doit être après le début.');
  return withTransaction(pool,async db=>{const {rowCount}=await db.query('UPDATE hotel_rooms SET book_from=$3,book_until=$4 WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[id,v.id,from,until]);if(!rowCount)throw notFound('Chambre introuvable.');
   await trace(db,a,v.id,'hotel.availability_updated',id,'Plage de disponibilité modifiée.');return {data:{id}};});});
 app.delete(prefix+'/rooms/:id',async c=>{const {v,a}=await lieu(c,'hotel.rooms'),id=identifiant(c.params.id);return withTransaction(pool,async db=>{
  const {rowCount}=await db.query('UPDATE hotel_rooms SET archived_at=now() WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[id,v.id]);if(!rowCount)throw notFound('Chambre introuvable.');
  if((await db.query("SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND state='confirmed' AND (ends_at>now() OR checked_in_at IS NOT NULL AND checked_out_at IS NULL) LIMIT 1",[id])).rowCount)throw conflict('Cette chambre a encore des créneaux confirmés.');
  await trace(db,a,v.id,'hotel.room_archived',id,'Chambre archivée sans effacer son historique.');return {data:{id}};});});
 const jeton=()=>randomBytes(24).toString('base64url');
 const empreinte=t=>createHash('sha256').update(t).digest('hex');
 const codeReservation=value=>{const code=typeof value==='string'?value.trim().toUpperCase():'';return code.startsWith('HT-')?code:'HT-'+code;};
 const referenceValide=x=>/^HT-(?:[A-Z0-9]{6}|[0-9A-F]{16})$/.test(x);
 async function reference(db){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for(let n=0;n<32;n++){
   const code=Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('');
   if(!/[A-Z]/.test(code)||!/[0-9]/.test(code))continue;
   const ref='HT-'+code;
   const {rows:[lock]}=await db.query('SELECT pg_try_advisory_xact_lock(hashtext($1),2401) AS ok',[ref]);
   if(lock.ok&&!(await db.query('SELECT 1 FROM hotel_room_schedule WHERE reference=$1',[ref])).rowCount)return ref;
  }
  throw conflict('Impossible de créer une référence. Réessayez.');
 }

 const numero=v=>{const n=texte(v,32,true).replace(/[ .()\-]/g,'');if(!/^\+?\d{8,15}$/.test(n))throw badRequest('Indiquez un numéro de téléphone valide.');return n;};
 async function clientHotel(db,venue,name,phone){const {rows:[g]}=await db.query(`INSERT INTO hotel_guests(venue_id,name,phone) VALUES($1,$2,$3) ON CONFLICT(venue_id,phone) DO UPDATE SET phone=EXCLUDED.phone RETURNING id`,[venue,name,phone]);return g.id;}
 function periode(d,{futur=false}={}){
  const normaliser=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(x)||!Number.isFinite(Date.parse(x)))throw badRequest('Indiquez une date et une heure valides avec fuseau horaire.');return new Date(x);};
  const debut=normaliser(d?.startsAt),fin=normaliser(d?.endsAt);
  if(fin<=debut||fin-debut>366*86400000||(futur&&debut<=Date.now()))throw badRequest('Le créneau doit être futur, dans le bon ordre et durer moins d’un an.');
  return [debut,fin];
 }
 async function hotelPublic(db,slug){const {rows:[h]}=await db.query(`SELECT v.id,v.name,v.slug,v.timezone,v.logo_url,v.cover_signature,h.check_in,h.check_out,h.cancellation_terms,h.confirmation_hours,COALESCE(NULLIF(h.public_name,''),v.name) AS hotel_name,COALESCE(NULLIF(h.presentation,''),CASE WHEN v.venue_type='hotel' THEN v.description ELSE '' END) AS presentation,COALESCE(NULLIF(h.public_address,''),CASE WHEN v.venue_type='hotel' THEN v.address ELSE '' END) AS address,COALESCE(NULLIF(h.public_phone,''),CASE WHEN v.venue_type='hotel' THEN v.phone ELSE '' END) AS phone,h.latitude,h.longitude,h.photo_1,h.photo_2 FROM venues v JOIN hotel_activities h ON h.venue_id=v.id JOIN users u ON u.id=v.owner_id
   WHERE v.slug=$1 AND h.suspended_at IS NULL AND v.status='active' AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated')${db===pool?'':' FOR SHARE OF h'}`,[slug]);if(!h)throw notFound('Hôtel introuvable.');return h;}
 async function datesReservables(db,h,d){
  const kind=d?.kind;if(!['nightly','hourly'].includes(kind))throw badRequest('Choisissez à la nuitée ou à l’heure.');
  const [start,end]=periode(d),now=new Date();if(end<=now)throw badRequest('Le séjour doit se terminer dans le futur.');
  if(kind==='hourly'){if(start<=now||end-start>48*3600000)throw badRequest('Choisissez un créneau horaire futur de 48 heures au maximum.');return {start,end,units:Math.ceil((end-start)/3600000)};}
  const {rows:[t]}=await db.query(`SELECT (($2::timestamptz AT TIME ZONE $3)::date-($1::timestamptz AT TIME ZONE $3)::date)::int AS nights,to_char($1::timestamptz AT TIME ZONE $3,'HH24:MI') AS arrival,to_char($2::timestamptz AT TIME ZONE $3,'HH24:MI') AS departure,($1::timestamptz AT TIME ZONE $3)::date=(now() AT TIME ZONE $3)::date AS today`,[start,end,h.timezone]);
  if(t.nights<1||t.arrival!==h.check_in.slice(0,5)||t.departure!==h.check_out.slice(0,5)||start<=now&&!t.today)throw badRequest('Pour une nuitée, choisissez aujourd’hui ou une date future et respectez les horaires indiqués par l’hôtel.');
  return {start:start<now?now:start,end,units:t.nights,late:start<=now};
 }
 async function tarifSejour(db,h,room,kind,debut,unites,tarif){
  const {rows:[prix]}=await db.query(`WITH jours AS (
   SELECT (($2::timestamptz AT TIME ZONE $3)::date+i) AS d FROM generate_series(0,CASE WHEN $4='nightly' THEN $5::int-1 ELSE 0 END) i
  ) SELECT COALESCE(sum(round($6::numeric*(100+COALESCE(r.adjustment_pct,0))/100)),0)::bigint AS montant
  FROM jours LEFT JOIN LATERAL (SELECT adjustment_pct FROM hotel_price_rules WHERE venue_id=$1 AND kind=$4 AND retired_at IS NULL AND (category_id IS NULL OR category_id=$7::uuid)
  AND d BETWEEN starts_on AND ends_on AND min_units<=$5 AND (NOT weekend OR EXTRACT(isodow FROM d) IN (6,7)) ORDER BY priority DESC,created_at DESC,id LIMIT 1) r ON true`,[h.id,debut,h.timezone,kind,unites,tarif,room.category_id]);
  return Number(prix.montant)*(kind==='hourly'?unites:1);
 }
 async function verifierCreneau(db,h,d,verrou=false,ignore=null){
  const kind=d.kind,{start:debut,end:fin,units:unites,late}=await datesReservables(db,h,d);
  const guestsCount=entier(d.guestsCount??1,1,100);
  const variant=d.variantId?identifiant(d.variantId):null;
  let id=variant?null:identifiant(d?.roomId);
  if(variant){
   const {rowCount}=await db.query('SELECT id FROM hotel_room_variants WHERE venue_id=$1 AND id=$2 '+(verrou?'FOR UPDATE':''),[h.id,variant]);if(!rowCount)throw notFound('Variante introuvable.');
   const {rows:[unit]}=await db.query(`SELECT r.id FROM hotel_rooms r WHERE r.venue_id=$1 AND r.model_variant_id=$2 AND r.archived_at IS NULL AND r.state='available' AND (r.book_from IS NULL OR r.book_from<=$3) AND (r.book_until IS NULL OR r.book_until>=$4) AND r.capacity>=$5 AND ($6='nightly' OR r.hourly_xof IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND (s.state IN ('confirmed','completed') OR (s.state='pending' AND s.confirm_by>now())) AND s.starts_at<$4 AND s.ends_at>$3) ORDER BY r.id LIMIT 1 ${verrou?'FOR UPDATE OF r':''}`,[h.id,variant,debut,fin,entier(d.guestsCount??1,1,100),kind]);
   if(!unit){const {rows:[max]}=await db.query('SELECT max(capacity) AS capacity FROM hotel_rooms WHERE venue_id=$1 AND model_variant_id=$2 AND archived_at IS NULL',[h.id,variant]);if(max?.capacity)occupancy(max,guestsCount,kind,unites);throw conflict('Cette variante n’est plus disponible aux dates choisies.','HOTEL_OVERLAP');}id=unit.id;
  }
  const {rows:[room]}=await db.query(`SELECT id,name,nightly_xof,hourly_xof,capacity,included_guests,extra_guest_nightly_xof,category_id,state,book_from,book_until,model_variant_id FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL ${verrou?'FOR UPDATE':''}`,[id,h.id]);
  if(!room)throw notFound('Chambre introuvable.');if(room.state!=='available')throw conflict('Cette chambre n’est pas réservable actuellement.');
  if((room.book_from&&debut<room.book_from)||(room.book_until&&fin>room.book_until))throw conflict('Ce séjour sort de la plage de disponibilité de la chambre.');
  const extra=occupancy(room,guestsCount,kind,unites);
  const tarif=kind==='nightly'?room.nightly_xof:room.hourly_xof;if(tarif==null)throw badRequest('Cette chambre n’est pas réservable à l’heure.');
  const montant=await tarifSejour(db,h,room,kind,debut,unites,tarif)+extra.extraGuestXof;
  if(montant>2147483647)throw badRequest('Le prix total dépasse le plafond autorisé.');
  if((await db.query(`SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND (state IN ('confirmed','completed') OR ($5::boolean AND state='pending' AND confirm_by>now())) AND starts_at<$3 AND ends_at>$2 AND ($4::uuid IS NULL OR id<>$4) LIMIT 1`,[id,debut,fin,ignore,Boolean(room.model_variant_id)])).rowCount)throw conflict('Cette chambre n’est plus disponible pour les dates choisies.','HOTEL_OVERLAP');
  return {roomId:id,roomName:room.name,kind,debut,fin,unites,tarif,guestsCount,late,...extra,amountXof:montant};
 }
 // Le QR est un accès public au calendrier, jamais un accès à une réservation ou à un compte.
 app.get(prefix+'/qr-branding',async c=>{const {v}=await lieu(c);proprietaire(v);const {rows:[r]}=await pool.query(`SELECT COALESCE(h.qr_image_source,CASE WHEN v.qr_logo_enabled THEN 'logo' ELSE 'simple' END) AS source FROM hotel_activities h JOIN venues v ON v.id=h.venue_id WHERE h.venue_id=$1`,[v.id]);return {data:r};});
 app.put(prefix+'/qr-branding',async c=>{const {v,a}=await lieu(c);proprietaire(v);const source=c.body?.source;if(!['simple','logo','photo'].includes(source))throw badRequest('Choisissez une option valide.');return withTransaction(pool,async db=>{await db.query('UPDATE hotel_activities SET qr_image_source=$2 WHERE venue_id=$1',[v.id,source]);await trace(db,a,v.id,'hotel.qr_branding_updated',v.id,'Personnalisation du QR hôtelier modifiée.');return {data:{source}};});});
 async function chambreDepuisQr(value){
  const token=identifiant(value);const {rows:[r]}=await pool.query(`SELECT id FROM hotel_rooms WHERE archived_at IS NULL AND service_qr_state='active' AND (service_qr_token=$1 OR (service_qr_token IS NULL AND id=$1))`,[token]);
  if(!r)throw notFound('QR de chambre indisponible.');return r.id;
 }
 app.patch(prefix+'/rooms/:id/service-qr',async c=>{
  const {v,a}=await lieu(c,'hotel.rooms');const id=identifiant(c.params.id),action=c.body?.action;
  if(!['block','unblock','delete','rotate'].includes(action))throw badRequest('Action QR invalide.');
  return withTransaction(pool,async db=>{
   const {rows:[r]}=await db.query(`UPDATE hotel_rooms SET service_qr_state=CASE $3 WHEN 'block' THEN 'blocked' WHEN 'delete' THEN 'deleted' ELSE 'active' END,service_qr_token=CASE WHEN $3 IN ('rotate','delete') THEN gen_random_uuid() ELSE service_qr_token END WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL AND ($3<>'unblock' OR service_qr_state='blocked') AND ($3<>'block' OR service_qr_state='active') RETURNING service_qr_state`,[id,v.id,action]);
   if(!r)throw notFound('QR de chambre introuvable ou état non modifiable.');await trace(db,a,v.id,'hotel.service_qr_'+action,id,'État du QR de demandes de chambre modifié.');return {data:r};
  });
 });
 app.get(prefix+'/rooms/:id/service-qr',async c=>{
  const {v}=await lieu(c,'hotel.rooms'),id=identifiant(c.params.id);
  const {rows:[room]}=await pool.query(`SELECT name,service_qr_token FROM hotel_rooms WHERE venue_id=$1 AND id=$2 AND archived_at IS NULL AND service_qr_state='active'`,[v.id,id]);if(!room)throw notFound();
  const url=new URL('/chambre/',config.publicBaseUrl);url.searchParams.set('r',Buffer.from((room.service_qr_token||id).replaceAll('-',''),'hex').toString('base64url'));
  const format=c.query.get('format')||'png';if(!['png','svg','pdf'].includes(format))throw badRequest('Format de QR invalide.');
  const headers={'Cache-Control':'private, no-store'};
  const label=room.name;
  const image=await rendreQr({pool,venueId:v.id,url:url.href,matrice:encoder(url.href,{niveau:'H'}),format:'png',mode:'logo',badgeRond:true,taillePixels:720});
  if(format==='pdf'){
    const ligne={label,url:url.href,roomService:true};
    if(image.logo){
      const [rgb,alpha]=await Promise.all([sharp(image.tile).toColourspace('srgb').removeAlpha().raw().toBuffer(),sharp(image.tile).extractChannel('alpha').raw().toBuffer()]);
      ligne.logo={size:image.cover,offset:image.offset,width:image.width,compressed:zlib.deflateSync(rgb),alpha:zlib.deflateSync(alpha)};
    }
    return {raw:planchePdf(v,[ligne]),contentType:'application/pdf',headers};
  }
  const raw=await habillerQr({sharp,raw:image.raw,label,format,kind:'room'});
  return {raw,contentType:format==='svg'?'image/svg+xml; charset=utf-8':'image/png',headers};
 });
 app.get('/api/public/hotel-room/:room/menu',async c=>{
  c.res.setHeader('Cache-Control','no-store');const id=await chambreDepuisQr(c.params.room);
  const {rows:[room]}=await pool.query(`SELECT v.id AS venue_id,v.name AS venue_name,v.slug,v.venue_type,v.ordering_enabled,v.status AS venue_status FROM hotel_rooms r JOIN hotel_activities h ON h.venue_id=r.venue_id JOIN venues v ON v.id=r.venue_id JOIN users u ON u.id=v.owner_id WHERE r.id=$1 AND r.archived_at IS NULL AND h.suspended_at IS NULL AND v.status='active' AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated')`,[id]);
  if(!room)throw notFound();const menu=await menuClient.cataloguePour(room);return {data:{categories:menu.categories,orderingEnabled:menu.venue.orderingEnabled}};
 });
 app.post('/api/public/hotel-room/:room/orders',async c=>{
  c.res.setHeader('Cache-Control','no-store');const roomId=await chambreDepuisQr(c.params.room),d=c.body||{},key=identifiant(d.key),ref=texte(d.reference,24,true).toUpperCase(),phone=numero(d.phone);
  if(!referenceValide(ref)||!Array.isArray(d.items)||!d.items.length||d.items.length>60)throw badRequest('Vérifiez le code du séjour et votre panier.');
  const items=d.items.map(line=>({productId:identifiant(line?.productId),quantity:entier(line?.quantity,1,99)}));
  return withTransaction(pool,async db=>{
   const {rows:[s]}=await db.query(`SELECT s.id,s.venue_id,s.guest_name,r.name,r.room_number FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id JOIN hotel_activities h ON h.venue_id=s.venue_id JOIN venues v ON v.id=s.venue_id JOIN users u ON u.id=v.owner_id WHERE s.room_id=$1 AND s.reference=$2 AND regexp_replace(s.guest_phone,'[^0-9]','','g')=regexp_replace($3,'[^0-9]','','g') AND s.state='confirmed' AND s.checked_in_at IS NOT NULL AND s.checked_out_at IS NULL AND r.archived_at IS NULL AND h.suspended_at IS NULL AND v.status='active' AND v.ordering_enabled AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated') FOR UPDATE OF s`,[roomId,ref,phone]);
   if(!s)throw forbidden('La commande nécessite un séjour en cours et un service de restauration ouvert.');
   const idempotencyKey=createHash('sha256').update('hotel-room:'+s.id+':'+key).digest('hex');
   const label=s.room_number?'Chambre n° '+s.room_number+' — '+s.name:'Chambre — '+s.name;
   const {order,duplicated}=await orders.createOrderWithClient(db,{venueId:s.venue_id,items,customerName:s.guest_name,customerNote:label,createdBy:null,idempotencyKey});
   if(!duplicated)await db.query('UPDATE orders SET hotel_room_id=$2,table_label=$3 WHERE id=$1',[order.id,roomId,label]);
   const trackingToken=await menuClient.creerJeton(db,order.id);
   return {status:duplicated?200:201,data:{reference:order.reference,total:order.total_xof,trackingToken}};
  });
 });
 app.post('/api/public/hotel-room/:room/extension-status',async c=>{
  c.res.setHeader('Cache-Control','no-store');const room=await chambreDepuisQr(c.params.room),key=identifiant(c.body?.key);
  const {rows:[r]}=await pool.query(`SELECT q.departure_date::text AS "departureDate",q.quoted_extra_xof AS "extraXof",COALESCE(q.extension_decision,'pending') AS status FROM hotel_room_requests q JOIN hotel_rooms r ON r.id=q.room_id AND r.venue_id=q.venue_id WHERE q.room_id=$1 AND q.client_key=$2 AND q.kind='extension' AND r.archived_at IS NULL`,[room,key]);
  if(!r)throw notFound();return {data:r};
 });
 app.get('/api/public/hotel-room/:room/identity',async c=>{
  c.res.setHeader('Cache-Control','no-store');const id=await chambreDepuisQr(c.params.room);
  const {rows:[room]}=await pool.query(`SELECT r.name,r.room_number AS number FROM hotel_rooms r JOIN hotel_activities h ON h.venue_id=r.venue_id JOIN venues v ON v.id=r.venue_id JOIN users u ON u.id=v.owner_id WHERE r.id=$1 AND r.archived_at IS NULL AND h.suspended_at IS NULL AND v.status='active' AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated')`,[id]);
  if(!room)throw notFound();return {data:room};
 });
 async function proposerProlongation(c,submit=false){
  c.res.setHeader('Cache-Control','no-store');const id=await chambreDepuisQr(c.params.room),d=c.body||{},ref=texte(d.reference,24,true).toUpperCase(),phone=numero(d.phone);
  const day=d.departureDate;if(!referenceValide(ref)||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw badRequest('Indiquez une date de départ et un code de séjour valides.');
  const {rows:[stay]}=await pool.query(`SELECT s.id,s.venue_id,s.ends_at,s.amount_xof,r.book_until,r.nightly_xof,r.category_id,v.timezone,h.check_out FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id JOIN venues v ON v.id=s.venue_id JOIN hotel_activities h ON h.venue_id=v.id JOIN users u ON u.id=v.owner_id WHERE s.room_id=$1 AND s.reference=$2 AND regexp_replace(s.guest_phone,'[^0-9]','','g')=regexp_replace($3,'[^0-9]','','g') AND s.kind='nightly' AND s.state='confirmed' AND s.checked_in_at IS NOT NULL AND s.checked_out_at IS NULL AND r.archived_at IS NULL AND v.status='active' AND v.deleted_at IS NULL AND h.suspended_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated')`,[id,ref,phone]);
  if(!stay)throw forbidden('Ce devis nécessite un séjour à la nuitée en cours dans cette chambre.');
  const {rows:[dates]}=await pool.query(`SELECT ($1::date+$2::time) AT TIME ZONE $3 AS end_at,$1::date-($4::timestamptz AT TIME ZONE $3)::date AS nights`,[day,stay.check_out,stay.timezone,stay.ends_at]);
  if(dates.nights<1||dates.nights>365||dates.end_at<=new Date()||stay.book_until&&dates.end_at>stay.book_until)throw badRequest('La nouvelle date doit prolonger le séjour dans la plage autorisée.');
  if((await pool.query(`SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND id<>$2 AND state IN ('confirmed','completed') AND starts_at<$4 AND ends_at>$3 LIMIT 1`,[id,stay.id,stay.ends_at,dates.end_at])).rowCount)throw conflict('Cette chambre n’est pas disponible pour toute la prolongation.','HOTEL_OVERLAP');
  const extraXof=await tarifSejour(pool,{id:stay.venue_id,timezone:stay.timezone},stay,'nightly',stay.ends_at,dates.nights,stay.nightly_xof);
  if(extraXof+stay.amount_xof>2147483647)throw badRequest('Le montant maximal est dépassé.');
  if(!submit)return {data:{departureDate:day,nights:dates.nights,extraXof}};
  if(d.extraXof!==extraXof)throw conflict('Le supplément a changé. Vérifiez le nouveau tarif avant d’envoyer.');
  const {rows:[request]}=await pool.query(`INSERT INTO hotel_room_requests(venue_id,stay_id,room_id,kind,message,client_key,departure_date,quoted_extra_xof)
   SELECT $1,id,room_id,'extension','Demande de prolongation du séjour',$3,$4,$5 FROM hotel_room_schedule WHERE id=$2 AND state='confirmed' AND checked_in_at IS NOT NULL AND checked_out_at IS NULL AND ends_at=$6
   ON CONFLICT DO NOTHING RETURNING id`,[stay.venue_id,stay.id,identifiant(d.key),day,extraXof,stay.ends_at]);
  if(!request)throw conflict('Une prolongation est déjà en attente ou le séjour a changé. Contactez la réception.');
  return {status:201,data:request};
 }
 app.post('/api/public/hotel-room/:room/extension-quote',c=>proposerProlongation(c));
 app.post('/api/public/hotel-room/:room/extension-request',c=>proposerProlongation(c,true));
 app.post('/api/public/hotel-room/:room/requests',async c=>{
  c.res.setHeader('Cache-Control','no-store');const id=await chambreDepuisQr(c.params.room),d=c.body||{},ref=texte(d.reference,24,true).toUpperCase(),message=texte(d.message,500,true),key=identifiant(d.key),phone=ref.length===9?numero(d.phone):null;
  if(!referenceValide(ref)||!['towels','cleaning','assistance','other'].includes(d.kind))throw badRequest('Vérifiez la référence et le type de demande.');
  return withTransaction(pool,async db=>{
   const {rows:[stay]}=await db.query(`SELECT s.id,s.venue_id FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id
    JOIN hotel_activities h ON h.venue_id=s.venue_id JOIN venues v ON v.id=s.venue_id JOIN users u ON u.id=v.owner_id
    WHERE s.room_id=$1 AND s.reference=$2 AND ($3::text IS NULL OR regexp_replace(s.guest_phone,'[^0-9]','','g')=regexp_replace($3,'[^0-9]','','g')) AND s.state='confirmed' AND s.checked_in_at IS NOT NULL AND s.checked_out_at IS NULL
     AND r.archived_at IS NULL AND h.suspended_at IS NULL AND v.status='active' AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated') FOR UPDATE OF s`,[id,ref,phone]);
   if(!stay)throw forbidden('Cette demande nécessite un séjour en cours dans cette chambre. Contactez la réception.');
   const {rows:[existing]}=await db.query('SELECT id,kind,message FROM hotel_room_requests WHERE stay_id=$1 AND client_key=$2',[stay.id,key]);
   if(existing){if(existing.kind!==d.kind||existing.message!==message)throw conflict('Cette demande a déjà été envoyée.');return {data:{id:existing.id}};}
   const {rows:[limit]}=await db.query("SELECT count(*)::int AS n FROM hotel_room_requests WHERE stay_id=$1 AND created_at>now()-interval '10 minutes'",[stay.id]);
   if(limit.n>=5)throw conflict('Trop de demandes récentes. Contactez la réception si nécessaire.');
   const {rows:[request]}=await db.query(`INSERT INTO hotel_room_requests(venue_id,stay_id,room_id,kind,message,client_key)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[stay.venue_id,stay.id,id,d.kind,message,key]);
   return {status:201,data:request};
  });
 });
 app.get(prefix+'/public-ordering',async c=>{const {v}=await lieu(c);proprietaire(v);return {data:{enabled:v.ordering_enabled}};});
 app.put(prefix+'/public-ordering',async c=>{const {v,a}=await lieu(c);proprietaire(v);const enabled=c.body?.enabled;if(typeof enabled!=='boolean')throw badRequest('Réglage invalide.');
  return withTransaction(pool,async db=>{await db.query('UPDATE venues SET ordering_enabled=$2 WHERE id=$1',[v.id,enabled]);await trace(db,a,v.id,'hotel.public_ordering',v.id,enabled?'Commandes publiques ouvertes.':'Nouvelles commandes publiques suspendues.');return {data:{enabled}};});
 });
 app.get(prefix+'/room-requests',async c=>{const {v}=await lieu(c,'hotel.reservations');
  return {data:(await pool.query(`SELECT q.id,r.name AS room_name,q.kind,q.message,q.created_at,q.done_at,q.departure_date::text,q.quoted_extra_xof,q.extension_decision,r.room_number FROM hotel_room_requests q
    JOIN hotel_rooms r ON r.id=q.room_id AND r.venue_id=q.venue_id WHERE q.venue_id=$1 ORDER BY (q.done_at IS NOT NULL),q.created_at DESC LIMIT 100`,[v.id])).rows};
 });
 app.post(prefix+'/room-requests/:id/done',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id);
  const {rows:[r]}=await pool.query(`UPDATE hotel_room_requests SET done_at=COALESCE(done_at,now()),done_by=COALESCE(done_by,$3)
    WHERE id=$1 AND venue_id=$2 AND kind<>'extension' RETURNING id,done_at`,[id,v.id,a.userId]);if(!r)throw notFound();return {data:r};
 });
 app.post(prefix+'/room-requests/:id/extension-decision',async c=>{
  const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),decision=c.body?.decision;
  if(!['accepted','declined'].includes(decision))throw badRequest('Choisissez d’accepter ou de refuser.');
  try{return await withTransaction(pool,async db=>{
   const h=await hotelPrive(db,v);const {rows:[q]}=await db.query("SELECT *,departure_date::text AS day FROM hotel_room_requests WHERE id=$1 AND venue_id=$2 AND kind='extension' FOR UPDATE",[id,v.id]);if(!q)throw notFound();
   if(q.done_at){if(q.extension_decision!==decision)throw conflict('Cette demande a déjà été traitée.');return {data:{id,decision}};}
   if(decision==='accepted'){
    const {rows:[room]}=await db.query('SELECT * FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL FOR UPDATE',[q.room_id,v.id]);
    const {rows:[s]}=await db.query('SELECT * FROM hotel_room_schedule WHERE id=$1 AND room_id=$2 AND venue_id=$3 FOR UPDATE',[q.stay_id,q.room_id,v.id]);
    if(!room||!s||s.kind!=='nightly'||s.state!=='confirmed'||!s.checked_in_at||s.checked_out_at)throw conflict('Ce séjour ne peut plus être prolongé.');
    const {rows:[dates]}=await db.query(`SELECT ($1::date+$2::time) AT TIME ZONE $3 AS end_at,$1::date-($4::timestamptz AT TIME ZONE $3)::date AS nights`,[q.day,h.check_out,h.timezone,s.ends_at]);
    if(dates.nights<1||dates.nights>365||dates.end_at<=new Date()||room.book_until&&dates.end_at>room.book_until)throw conflict('La nouvelle date de départ n’est plus valable.');
    const extra=await tarifSejour(db,{id:v.id,timezone:h.timezone},room,'nightly',s.ends_at,dates.nights,room.nightly_xof);
    if(extra!==q.quoted_extra_xof||extra+s.amount_xof>2147483647)throw conflict('Le tarif a changé. Demandez un nouveau devis au client.');
    await db.query('UPDATE hotel_room_schedule SET ends_at=$2,amount_xof=amount_xof+$3,updated_at=now() WHERE id=$1',[s.id,dates.end_at,extra]);
    await trace(db,a,v.id,'hotel.stay_extended',s.id,'Prolongation client acceptée. Départ précédent : '+s.ends_at.toISOString());
   }
   await db.query('UPDATE hotel_room_requests SET done_at=now(),done_by=$2,extension_decision=$3 WHERE id=$1',[id,a.userId,decision]);return {data:{id,decision}};
  });}catch(e){if(e.code==='23P01')throw conflict('La prolongation chevauche un autre séjour ou blocage.','HOTEL_OVERLAP');throw e;}
 });
 app.patch(prefix+'/arrival-qr',async c=>{
  const {v,a}=await lieu(c,'hotel.rooms');const action=c.body?.action;
  if(!['block','unblock','delete','rotate'].includes(action))throw badRequest('Action QR invalide.');
  return withTransaction(pool,async db=>{const {rows:[r]}=await db.query(`UPDATE hotel_activities SET arrival_qr_state=CASE $2 WHEN 'block' THEN 'blocked' WHEN 'delete' THEN 'deleted' ELSE 'active' END,arrival_qr_token=CASE WHEN $2 IN ('rotate','delete') THEN gen_random_uuid() ELSE arrival_qr_token END WHERE venue_id=$1 AND ($2<>'unblock' OR arrival_qr_state='blocked') AND ($2<>'block' OR arrival_qr_state='active') RETURNING arrival_qr_state`,[v.id,action]);if(!r)throw notFound('État du QR général non modifiable.');await trace(db,a,v.id,'hotel.arrival_qr_'+action,v.id,'État du QR général modifié.');return {data:r};});
 });
 app.get('/api/public/hotel/:slug/arrival-check',async c=>{
  c.res.setHeader('Cache-Control','no-store');const h=await hotelPublic(pool,c.params.slug);const a=c.query.get('a');
  const {rows:[r]}=await pool.query(`SELECT 1 FROM hotel_activities WHERE venue_id=$1 AND arrival_qr_state='active' AND COALESCE(arrival_qr_token::text,'1')=$2`,[h.id,a]);if(!r)throw notFound('Ce QR d’accueil n’est plus disponible.');return {data:{ok:true}};
 });
 app.get(prefix+'/arrival-qr',async c=>{const {v}=await lieu(c,'hotel.rooms');const preview=c.query.get('preview');if(preview)proprietaire(v);const id=c.query.get('room');let room=null;
  if(id){const {rows:[r]}=await pool.query('SELECT id,name FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[identifiant(id),v.id]);if(!r)throw notFound('Chambre introuvable.');room=r;}
  const target=new URL('/hotel/',config.publicBaseUrl);if(room)target.searchParams.set('r',Buffer.from(room.id.replaceAll('-',''),'hex').toString('base64url'));else{target.searchParams.set('e',v.slug);const {rows:[h]}=await pool.query('SELECT arrival_qr_token,arrival_qr_state FROM hotel_activities WHERE venue_id=$1',[v.id]);if(!h||h.arrival_qr_state!=='active')throw notFound('QR général indisponible.');target.searchParams.set('a',h.arrival_qr_token||'1');}
  const {rows:[branding]}=await pool.query(`SELECT h.qr_image_source,m.data FROM hotel_activities h LEFT JOIN media m ON m.id=h.photo_1 AND m.venue_id=h.venue_id AND COALESCE($2,h.qr_image_source)='photo' WHERE h.venue_id=$1`,[v.id,preview]);
  const source=preview||branding?.qr_image_source;if(source&&!['simple','logo','photo'].includes(source))throw badRequest('Aperçu QR invalide.');
  const url=target.href,missing=source==='photo'&&!branding.data,image=await rendreQr({pool,venueId:v.id,matrice:encoder(url,{niveau:'H'}),url,taillePixels:720,format:'png',badgeRond:true,mode:missing?'simple':source==='photo'?'logo':source||'',imageData:source==='photo'?branding.data:null});
  if(missing)image.reason='missing-photo';
  const raw=await habillerQr({sharp,raw:image.raw,label:room?.name||v.name||'Hébergement',format:'png',kind:'hotel'});
  return {raw,contentType:'image/png',headers:{'Cache-Control':'private, no-store','X-QR-Logo':image.logo?'applied':'simple','X-QR-Logo-Reason':image.reason||'applied'}};});
 app.get('/api/public/hotel/arrival/:marker',async c=>{c.res.setHeader('Cache-Control','no-store');const marker=c.params.marker;if(!/^[A-Za-z0-9_-]{22}$/.test(marker))throw notFound('QR hôtel introuvable.');
   const bytes=Buffer.from(marker,'base64url');if(bytes.length!==16||bytes.toString('base64url')!==marker)throw notFound('QR hôtel introuvable.');
   const id=bytes.toString('hex').replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
   const {rows:[r]}=await pool.query('SELECT v.slug,r.id FROM hotel_rooms r JOIN venues v ON v.id=r.venue_id WHERE r.id=$1 AND r.archived_at IS NULL AND v.deleted_at IS NULL',[id]);if(!r)throw notFound('QR hôtel introuvable.');await hotelPublic(pool,r.slug);return {data:{slug:r.slug,roomId:r.id}};
 });
 app.get('/api/public/hotel/:slug/available-now',async c=>{c.res.setHeader('Cache-Control','no-store');if(c.query.get('annuaire')==='1')await directoryPass(pool,c);const h=await hotelPublic(pool,c.params.slug);
  const {rows:[slot]}=await pool.query(`WITH local_day AS (SELECT (now() AT TIME ZONE $1)::date AS day)
   SELECT day::text AS arrival_day,(day+1)::text AS departure_day,
   GREATEST(now(),(day+$2::time) AT TIME ZONE $1) AS starts_at,((day+1+$3::time) AT TIME ZONE $1) AS ends_at FROM local_day`,[h.timezone,h.check_in,h.check_out]);
  const {rows}=await pool.query(`SELECT ${salleSql},r.model_variant_id,m.id AS model_id,m.name AS model_name,x.label AS variant_label,cat.name AS category FROM hotel_rooms r LEFT JOIN hotel_room_variants x ON x.id=r.model_variant_id AND x.venue_id=r.venue_id LEFT JOIN hotel_room_models m ON m.id=x.model_id AND m.venue_id=r.venue_id LEFT JOIN hotel_room_categories cat ON cat.id=r.category_id AND cat.venue_id=r.venue_id
   WHERE r.venue_id=$1 AND r.archived_at IS NULL AND r.state='available'
   AND (r.book_from IS NULL OR r.book_from<=now()) AND (r.book_until IS NULL OR r.book_until>=$2)
   AND NOT EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND (s.state IN ('confirmed','completed') OR (r.model_variant_id IS NOT NULL AND s.state='pending' AND s.confirm_by>now())) AND s.starts_at<$2 AND s.ends_at>now())
   ORDER BY r.name,r.id`,[h.id,slot.ends_at]);return {data:{rooms:rows,slot}};});
 app.post('/api/public/hotel/:slug/availability',async c=>{c.res.setHeader('Cache-Control','no-store');if(c.query.get('annuaire')==='1')await directoryPass(pool,c);const h=await hotelPublic(pool,c.params.slug),d=c.body||{},kind=d.kind;
  const {start,end}=await datesReservables(pool,h,d),count=entier(d.guestsCount??1,1,100);
  const {rows}=await pool.query(`SELECT ${salleSql},r.model_variant_id,m.id AS model_id,m.name AS model_name,x.label AS variant_label,cat.name AS category FROM hotel_rooms r LEFT JOIN hotel_room_variants x ON x.id=r.model_variant_id AND x.venue_id=r.venue_id LEFT JOIN hotel_room_models m ON m.id=x.model_id AND m.venue_id=r.venue_id LEFT JOIN hotel_room_categories cat ON cat.id=r.category_id AND cat.venue_id=r.venue_id
   WHERE r.venue_id=$1 AND r.archived_at IS NULL AND r.state='available' AND r.capacity>=$4 AND ($5='nightly' OR r.hourly_xof IS NOT NULL)
   AND (r.book_from IS NULL OR r.book_from<=$2) AND (r.book_until IS NULL OR r.book_until>=$3)
   AND NOT EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND (s.state IN ('confirmed','completed') OR (r.model_variant_id IS NOT NULL AND s.state='pending' AND s.confirm_by>now())) AND s.starts_at<$3 AND s.ends_at>$2)
   ORDER BY (r.id=$6::uuid) DESC NULLS LAST,r.name LIMIT 500`,[h.id,start,end,count,kind,d.roomMarker?identifiant(d.roomMarker):null]);
  return {data:{rooms:rows}};});
 app.get('/api/public/hotel/:slug',async c=>{c.res.setHeader('Cache-Control','no-store');if(c.query.get('annuaire')==='1')await directoryPass(pool,c);const h=await hotelPublic(pool,c.params.slug);
  const {rows}=await pool.query(`SELECT ${salleSql},r.model_variant_id,m.id AS model_id,m.name AS model_name,x.label AS variant_label, cat.name AS category FROM hotel_rooms r LEFT JOIN hotel_room_variants x ON x.id=r.model_variant_id AND x.venue_id=r.venue_id LEFT JOIN hotel_room_models m ON m.id=x.model_id AND m.venue_id=r.venue_id LEFT JOIN hotel_room_categories cat ON cat.id=r.category_id AND cat.venue_id=r.venue_id WHERE r.venue_id=$1 AND r.archived_at IS NULL AND r.state='available' ORDER BY r.name LIMIT 500`,[h.id]);return {data:{name:h.hotel_name,logoUrl:h.logo_url,coverSignature:h.cover_signature||'',coverUrl:h.photo_1?'/api/media/'+h.photo_1:null,presentation:h.presentation,address:h.address,phone:h.phone,latitude:h.latitude,longitude:h.longitude,photos:[h.photo_1,h.photo_2].filter(Boolean).map(id=>'/api/media/'+id),slug:h.slug,timezone:h.timezone,checkIn:h.check_in.slice(0,5),checkOut:h.check_out.slice(0,5),rooms:rows,terms:h.cancellation_terms,services:(await pool.query('SELECT name,description,conditions,amount_xof FROM hotel_services WHERE venue_id=$1 AND active ORDER BY name',[h.id])).rows}};});
 app.post('/api/public/hotel/:slug/quote',async c=>{c.res.setHeader('Cache-Control','no-store');if(c.query.get('annuaire')==='1')await directoryPass(pool,c);const h=await hotelPublic(pool,c.params.slug);return {data:await verifierCreneau(pool,h,c.body)};});
 app.post('/api/public/hotel/:slug/reservations',async c=>{c.res.setHeader('Cache-Control','no-store');const d=c.body||{},nom=texte(d.guestName,120,true),masque=d.hidePhone===true,tel=numero(d.guestPhone);
  if(!/^\+?\d{8,15}$/.test(tel.replace(/[ .()\-]/g,'')))throw badRequest('Indiquez un numéro de téléphone valide.');
  return withTransaction(pool,async db=>{const pass=c.query.get('annuaire')==='1'?await directoryPass(db,c,true):null;const h=await hotelPublic(db,c.params.slug),q=await verifierCreneau(db,h,d,true);const token=jeton(),guest=masque?null:await clientHotel(db,h.id,nom,tel);
   const {rows:[r]}=await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,guest_name,guest_phone,status_token_hash,amount_xof,guest_id,guests_count,guest_requests,price_terms,confirm_by,gift_directory_origin)
     VALUES($1,$2,$3,$4,'pending',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,LEAST(CASE WHEN $16::boolean THEN $6::timestamptz ELSE $5::timestamptz END,now()+$15::int*interval '1 hour'),$17) RETURNING id,reference,state,amount_xof,confirm_by`,[h.id,q.roomId,await reference(db),q.kind,q.debut,q.fin,nom,masque?'':tel,empreinte(token),q.amountXof,guest,q.guestsCount,texte(d.guestRequests,1000),h.cancellation_terms,h.confirmation_hours,Boolean(q.late),Boolean(pass)]);
   if(masque)await db.query('INSERT INTO hotel_reservation_private_phones(reservation_id,phone) VALUES($1,$2)',[r.id,tel]);
   await db.query(`INSERT INTO audit_log(actor_label,action,entity_type,entity_id,summary,venue_id) VALUES('Réservation publique','hotel.booking_requested','hotel',$1,'Nouvelle demande de réservation.',$2)`,[r.id,h.id]);
   if(pass)await db.query('UPDATE hotel_directory_test_passes SET used_at=now() WHERE token_hash=$1',[pass.token_hash]);
   const {id:_internal,...publicResult}=r;return {status:201,data:{...publicResult,token}};});});
 app.post('/api/public/hotel/status',async c=>{c.res.setHeader('Cache-Control','no-store');const token=c.body?.token;if(typeof token!=='string'||!/^[a-zA-Z0-9_-]{32}$/.test(token))throw notFound('Demande introuvable.');
  const {rows:[r]}=await pool.query(`SELECT s.reference,CASE WHEN s.state='confirmed' AND s.checked_in_at IS NOT NULL THEN 'staying' WHEN s.state='pending' AND s.confirm_by<=now() THEN 'expired' ELSE s.state END AS state,s.kind,s.starts_at,s.ends_at,s.amount_xof,s.confirm_by,r.name AS room_name,v.name AS venue_name FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id JOIN venues v ON v.id=s.venue_id WHERE s.status_token_hash=$1`,[empreinte(token)]);if(!r)throw notFound('Demande introuvable.');return {data:r};});
 app.get(prefix+'/booking-options',async c=>{const {v}=await lieu(c,'hotel.reservations');const [{rows:rooms},{rows:[h]}]=await Promise.all([pool.query('SELECT id,name,capacity,hourly_xof FROM hotel_rooms WHERE venue_id=$1 AND archived_at IS NULL ORDER BY name',[v.id]),pool.query('SELECT check_in,check_out FROM hotel_activities WHERE venue_id=$1',[v.id])]);return {data:{rooms,timezone:v.timezone,checkIn:h.check_in.slice(0,5),checkOut:h.check_out.slice(0,5)}};});
 async function hotelPrive(db,v){const {rows:[h]}=await db.query('SELECT venue_id AS id,check_in,check_out,cancellation_terms FROM hotel_activities WHERE venue_id=$1 AND suspended_at IS NULL FOR SHARE',[v.id]);if(!h)throw conflict('L’activité Hôtellerie est suspendue.');return {...h,timezone:v.timezone};}
 app.post(prefix+'/reservations',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),d=c.body||{},name=texte(d.guestName,120,true),phone=numero(d.guestPhone);
  try{return await withTransaction(pool,async db=>{const h=await hotelPrive(db,v),q=await verifierCreneau(db,h,d,true),guest=await clientHotel(db,v.id,name,phone);
   const {rows:[r]}=await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,guest_name,guest_phone,amount_xof,guest_id,guests_count,guest_requests,price_terms)
   VALUES($1,$2,$3,$4,'confirmed',$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id,reference,amount_xof`,[v.id,q.roomId,await reference(db),q.kind,q.debut,q.fin,name,phone,q.amountXof,guest,q.guestsCount,texte(d.guestRequests,1000),h.cancellation_terms]);
   await trace(db,a,v.id,'hotel.reservation_decision',r.id,'Réservation de réception confirmée.');return {status:201,data:r};});}catch(e){if(e.code==='23P01')throw conflict('Ce créneau est déjà occupé.');throw e;}});
 app.put(prefix+'/reservations/:id',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),d=c.body||{},target=identifiant(d.roomId);
  try{return await withTransaction(pool,async db=>{const h=await hotelPrive(db,v);
   const {rows:[ref]}=await db.query('SELECT room_id FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2',[id,v.id]);if(!ref)throw notFound();
   await db.query('SELECT id FROM hotel_rooms WHERE venue_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[v.id,[ref.room_id,target]]);
   const {rows:[old]}=await db.query('SELECT * FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   if(old.room_id!==ref.room_id||old.kind==='block'||old.checked_in_at||!['confirmed','pending'].includes(old.state))throw conflict('Ce séjour ne peut plus être modifié ici.');
   const q=await verifierCreneau(db,h,d,false,id);
   const {rows:[r]}=await db.query(`UPDATE hotel_room_schedule SET room_id=$3,kind=$4,starts_at=$5,ends_at=$6,guests_count=$7,guest_requests=$8,amount_xof=CASE WHEN state='pending' THEN $9 ELSE amount_xof END,updated_at=now() WHERE id=$1 AND venue_id=$2 RETURNING id,reference,amount_xof`,[id,v.id,q.roomId,q.kind,q.debut,q.fin,q.guestsCount,texte(d.guestRequests,1000),q.amountXof]);
   const before=old.starts_at.toISOString()+' → '+old.ends_at.toISOString();await trace(db,a,v.id,'hotel.reservation_decision',id,'Réservation modifiée. Ancien créneau : '+before);return {data:r};});}catch(e){if(e.code==='23P01')throw conflict('Ce créneau est déjà occupé.');throw e;}});
 app.post(prefix+'/reservations/:id/extend',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),d=c.body||{},extra=entier(d.extraXof??0,0,2147483647);
  try{return await withTransaction(pool,async db=>{await hotelPrive(db,v);const {rows:[ref]}=await db.query('SELECT room_id FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2',[id,v.id]);if(!ref)throw notFound();
   const {rows:[room]}=await db.query('SELECT book_until,archived_at FROM hotel_rooms WHERE id=$1 AND venue_id=$2 FOR UPDATE',[ref.room_id,v.id]);
   const {rows:[s]}=await db.query('SELECT * FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   if(s.room_id!==ref.room_id||s.kind==='block'||s.state!=='confirmed'||!s.checked_in_at||s.checked_out_at||room.archived_at)throw conflict('Seul un séjour en cours peut être prolongé.');
   const [,end]=periode({startsAt:s.starts_at.toISOString().replace(/\.\d{3}Z$/,'Z'),endsAt:d.endsAt});if(end<=s.ends_at||end<=new Date()||room.book_until&&end>room.book_until)throw badRequest('La nouvelle date doit prolonger le séjour dans la plage autorisée.');
   if(s.amount_xof+extra>2147483647)throw badRequest('Le montant maximal est dépassé.');
   await db.query('UPDATE hotel_room_schedule SET ends_at=$2,amount_xof=amount_xof+$3,updated_at=now() WHERE id=$1',[id,end,extra]);
   await trace(db,a,v.id,'hotel.stay_extended',id,'Séjour prolongé. Départ précédent : '+s.ends_at.toISOString());return {data:{id,endsAt:end}};});}catch(e){if(e.code==='23P01')throw conflict('La prolongation chevauche un autre séjour ou blocage.');throw e;}});
 const historiqueReservations=state=>async c=>{const {v}=await lieu(c,'hotel.reservations');c.res.setHeader('Cache-Control','no-store');
  const q=texte(c.query.get('q'),120),offset=entier(c.query.get('offset')??0,0,2147483597);
  const {rows}=await pool.query(`SELECT s.id,s.reference,s.starts_at,s.ends_at,s.guest_name,s.amount_xof,r.name AS room_name
   FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id
   WHERE s.venue_id=$1 AND s.state=$4 AND s.kind<>'block' AND ($2='' OR strpos(lower(s.reference),lower($2))>0 OR strpos(lower(s.guest_name),lower($2))>0 OR strpos(lower(r.name),lower($2))>0)
   ORDER BY s.ends_at DESC,s.id DESC LIMIT 51 OFFSET $3`,[v.id,q,offset,state]);
  return {data:{rows:rows.slice(0,50),more:rows.length>50}};
 };
 app.get(prefix+'/reservations/completed',historiqueReservations('completed'));
 app.get(prefix+'/reservations/cancelled',historiqueReservations('cancelled'));
 app.post(prefix+'/reservations/:id/private-phone',async c=>{
  c.res.setHeader('Cache-Control','no-store');
  const {v,a}=await lieu(c,'hotel.reservations');proprietaire(v);const id=identifiant(c.params.id),password=c.body?.password;
  if(typeof password!=='string'||password.length<1||password.length>72)throw badRequest('Saisissez votre mot de passe.');
  const attempt=await pool.query(`INSERT INTO hotel_phone_reauth_limits AS l(user_id,window_start,attempts) VALUES($1,now(),1)
   ON CONFLICT(user_id) DO UPDATE SET window_start=CASE WHEN l.window_start<=now()-interval '15 minutes' THEN now() ELSE l.window_start END,
   attempts=CASE WHEN l.window_start<=now()-interval '15 minutes' THEN 1 ELSE l.attempts+1 END
   WHERE l.attempts<5 OR l.window_start<=now()-interval '15 minutes' RETURNING attempts`,[a.userId]);
  if(!attempt.rowCount)throw conflict('Trop de tentatives. Réessayez dans 15 minutes.','HOTEL_PHONE_REAUTH_LIMIT');
  const {rows:[u]}=await pool.query("SELECT password_hash FROM users WHERE id=$1 AND deleted_at IS NULL AND status IN ('active','activated')",[a.userId]);
  if(!u?.password_hash||!await verifyPassword(password,u.password_hash))throw forbidden('Mot de passe incorrect.','HOTEL_PHONE_REAUTH_FAILED');
  return withTransaction(pool,async db=>{const {rows:[r]}=await db.query(`SELECT p.phone FROM hotel_reservation_private_phones p JOIN hotel_room_schedule s ON s.id=p.reservation_id JOIN venues v ON v.id=s.venue_id WHERE s.id=$1 AND s.venue_id=$2 AND v.owner_id=$3 AND v.deleted_at IS NULL`,[id,v.id,a.userId]);if(!r)throw notFound('Numéro masqué indisponible.');await trace(db,a,v.id,'hotel.private_phone_viewed',id,'Consultation du numéro masqué par le propriétaire.');return {data:{phone:r.phone}};});
 });
 app.get(prefix+'/reservations',async c=>{const {v}=await lieu(c,'hotel.reservations');
  const lookup=c.query.get('code');const code=lookup===null?null:codeReservation(lookup);
  if(code!==null&&!referenceValide(code))throw badRequest('Saisissez un code de réservation valide (HT-…).');
  const [debut,fin]=code?[null,null]:periode({startsAt:c.query.get('from'),endsAt:c.query.get('to')});
  const filtre=c.query.get('state')||'',client=texte(c.query.get('q'),120),room=c.query.get('room')?identifiant(c.query.get('room')):null;
  return {data:(await pool.query(`SELECT s.id,s.reference,s.kind,CASE WHEN s.state='pending' AND s.confirm_by<=now() THEN 'expired' ELSE s.state END AS state,s.starts_at,s.ends_at,s.guest_name,s.guest_phone,EXISTS(SELECT 1 FROM hotel_reservation_private_phones p WHERE p.reservation_id=s.id) AS phone_masked,s.guests_count,s.guest_requests,s.checked_in_at,s.amount_xof,s.reason,
  ((SELECT count(*) FROM hotel_guest_messages m WHERE m.stay_id=s.id AND m.author_kind='guest' AND (rd.read_at IS NULL OR m.created_at>rd.read_at)) + CASE WHEN rd.read_at IS NULL AND s.status_token_hash IS NOT NULL AND btrim(COALESCE(s.guest_requests,''))<>'' THEN 1 ELSE 0 END)::int AS unread_messages,CASE WHEN $7::boolean THEN (SELECT amount_xof FROM hotel_receipts cr WHERE cr.reservation_id=s.id) END AS received_xof,r.name AS room_name,s.room_id,
  (s.state='confirmed' AND s.checked_out_at IS NULL AND s.ends_at>now() AND NOT s.gate_disabled AND r.archived_at IS NULL AND h.suspended_at IS NULL) AS gate_valid
  FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id JOIN hotel_activities h ON h.venue_id=s.venue_id LEFT JOIN hotel_staff_message_reads rd ON rd.stay_id=s.id AND rd.user_id=$9
  WHERE s.venue_id=$1 AND (($8::text IS NOT NULL AND s.reference=$8 AND s.kind<>'block') OR ($8::text IS NULL AND s.starts_at<$3 AND s.ends_at>$2 AND ($4='' OR $4='expired' AND s.state='pending' AND s.confirm_by<=now() OR $4<>'expired' AND s.state=$4 AND NOT (s.state='pending' AND COALESCE(s.confirm_by<=now(),false))) AND ($5='' OR strpos(lower(s.guest_name),lower($5))>0) AND ($6::uuid IS NULL OR s.room_id=$6))) ORDER BY s.starts_at LIMIT 1000`,[v.id,debut,fin,filtre,client,room,Boolean(v.is_owner),code,c.auth.access.userId])).rows};});
 app.put(prefix+'/settings/gate-code',async c=>{const {v,a}=await lieu(c);proprietaire(v);const code=codeReservation(c.body?.code);
  if(!referenceValide(code))throw badRequest('Saisissez un code de réservation valide (HT-…).');
  return withTransaction(pool,async db=>{
   const {rows:[stay]}=await db.query(`SELECT s.id,s.gate_disabled,(s.state='confirmed' AND s.checked_out_at IS NULL AND s.ends_at>now() AND r.archived_at IS NULL AND h.suspended_at IS NULL) AS eligible
     FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id AND r.venue_id=s.venue_id JOIN hotel_activities h ON h.venue_id=s.venue_id WHERE s.venue_id=$1 AND s.reference=$2 AND s.kind<>'block' FOR UPDATE OF s`,[v.id,code]);
   if(!stay)throw notFound('Aucune réservation ne correspond à ce code dans cet hôtel.');
   if(!stay.eligible)throw conflict('Seul un code de réservation confirmée et non terminée peut être réactivé.');
   if(!stay.gate_disabled)return {data:{changed:false}};
   await db.query('UPDATE hotel_room_schedule SET gate_disabled=false WHERE id=$1',[stay.id]);
   await trace(db,a,v.id,'hotel.gate_reactivated',stay.id,'Code de contrôle réactivé par le marchand propriétaire.');
   return {data:{changed:true}};
  });
 });
 app.post(prefix+'/reservations/:id/decision',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),d=c.body||{},etat=d.state;
  if(!['confirmed','refused','cancelled','completed'].includes(etat))throw badRequest('Décision invalide.');
  try{return await withTransaction(pool,async db=>{if(etat==='confirmed'&&!(await db.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1 AND suspended_at IS NULL FOR SHARE',[v.id])).rowCount)throw conflict('L’activité Hôtellerie est suspendue.');
   const {rows:[s]}=await db.query('SELECT room_id FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2',[id,v.id]);if(!s)throw notFound();
   const {rows:[room]}=await db.query('SELECT id,state,archived_at,book_from,book_until FROM hotel_rooms WHERE id=$1 AND venue_id=$2 FOR UPDATE',[s.room_id,v.id]);
   const {rows:[r]}=await db.query('SELECT state,kind,starts_at,ends_at,checked_in_at,confirm_by FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   const suite={pending:['confirmed','refused','cancelled'],confirmed:r.kind==='block'?['cancelled']:['cancelled','completed']};
   if(r.checked_in_at)throw conflict('Gérez ce séjour depuis la réception.');
   if(!suite[r.state]?.includes(etat))throw conflict('Cette décision n’est plus possible.');
   if(etat==='confirmed'&&(r.confirm_by&&r.confirm_by<=new Date()||room.archived_at||room.state!=='available'||(room.book_from&&r.starts_at<room.book_from)||(room.book_until&&r.ends_at>room.book_until)||new Date(r.ends_at)<=new Date()))throw conflict('Cette chambre ou ce créneau n’est plus réservable.');
   if(etat==='completed'&&new Date(r.ends_at)>new Date())throw conflict('Le séjour n’est pas encore terminé.');
   await db.query('UPDATE hotel_room_schedule SET state=$2,reason=$3,updated_at=now() WHERE id=$1',[id,etat,texte(d.reason,1000)]);
   await trace(db,a,v.id,'hotel.reservation_decision',id,({confirmed:'Réservation confirmée.',refused:'Réservation refusée.',cancelled:'Réservation annulée.',completed:'Séjour terminé.'})[etat]);return {data:{id,state:etat}};});}catch(e){if(e.code==='23P01')throw conflict('Un autre séjour ou blocage occupe ce créneau.','HOTEL_OVERLAP');throw e;}});
 app.post(prefix+'/blocks',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),d=c.body||{},room=identifiant(d.roomId),[debut,fin]=periode(d,{futur:true});
  try{return await withTransaction(pool,async db=>{if(!(await db.query('SELECT 1 FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL FOR UPDATE',[room,v.id])).rowCount)throw notFound('Chambre introuvable.');
   const {rows:[r]}=await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,reason) VALUES($1,$2,$3,'block','confirmed',$4,$5,$6) RETURNING id`,[v.id,room,await reference(db),debut,fin,texte(d.reason,1000,true)]);await trace(db,a,v.id,'hotel.room_blocked',r.id,'Créneau de chambre bloqué.');return {status:201,data:r};});}catch(e){if(e.code==='23P01')throw conflict('Un autre séjour ou blocage occupe ce créneau.','HOTEL_OVERLAP');throw e;}});

 function obstacleArrivee(r,etat,timezone,now){
    if(r.checked_in_at)return conflict('L’arrivée a déjà été enregistrée. Retrouvez le séjour dans Départs.','HOTEL_ARRIVAL_ALREADY_RECORDED');
    const horaire=date=>new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:timezone}).format(date);
    if(now<r.starts_at)return conflict(`L’arrivée ne peut pas être enregistrée avant le ${horaire(r.starts_at)} (heure de l’hôtel).`,'HOTEL_ARRIVAL_TOO_EARLY');
    if(now>=r.ends_at)return conflict(`La réservation a pris fin le ${horaire(r.ends_at)} (heure de l’hôtel).`,'HOTEL_ARRIVAL_ENDED');
    if(etat!=='available'){
     const messages={cleaning:'La chambre est encore en nettoyage. Marquez-la disponible une fois prête.',occupied:'La chambre est occupée. Vérifiez le départ du séjour précédent.',unavailable:'La chambre est indisponible. Vérifiez son état dans Mes chambres.'};
     return conflict(messages[etat]||'La chambre n’est pas prête pour l’arrivée.','HOTEL_ARRIVAL_ROOM_NOT_READY');
    }
    return null;
 }
 app.get(prefix+'/reception',async c=>{const {v}=await lieu(c,'hotel.reservations');const jour=c.query.get('day')||new Intl.DateTimeFormat('fr-CA',{timeZone:v.timezone,dateStyle:'short'}).format(new Date());
  if(!/^\d{4}-\d{2}-\d{2}$/.test(jour)||!Number.isFinite(Date.parse(jour))||new Date(jour).toISOString().slice(0,10)!==jour)throw badRequest('Choisissez une date valide.');
  const {rows}=await pool.query(`SELECT s.id,s.reference,s.guest_name,s.guest_phone,s.guests_count,s.guest_requests,s.starts_at,s.ends_at,s.checked_in_at,s.checked_out_at,s.state,r.name AS room_name,r.state AS room_state,r.archived_at
  FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id WHERE s.venue_id=$1 AND s.kind<>'block' AND s.state IN ('confirmed','completed')
  AND ((s.starts_at AT TIME ZONE $3)::date=$2::date OR (s.ends_at AT TIME ZONE $3)::date=$2::date OR s.checked_in_at IS NOT NULL AND s.checked_out_at IS NULL) ORDER BY s.starts_at LIMIT 500`,[v.id,jour,v.timezone]);const now=new Date();const stays=rows.map(({room_state,archived_at,...r})=>{
   if(r.state!=='confirmed')return {...r,reception_hint:'Le séjour est terminé.'};
   if(r.checked_in_at)return {...r,reception_hint:'Le départ met la chambre en nettoyage.'};
   const refus=archived_at?conflict('Cette chambre est archivée.'):obstacleArrivee(r,room_state,v.timezone,now);
   return {...r,reception_hint:refus?.message||'L’arrivée fera passer la chambre à Occupée.'};
  });return {data:{day:jour,timezone:v.timezone,stays}};});
 app.post(prefix+'/reception/:id/:action',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),action=c.params.action;
  if(!['arrival','departure'].includes(action))throw notFound();
  return withTransaction(pool,async db=>{
   const {rows:[ref]}=await db.query('SELECT room_id FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2',[id,v.id]);if(!ref)throw notFound();
   const {rows:[room]}=await db.query('SELECT * FROM hotel_rooms WHERE id=$1 AND venue_id=$2 FOR UPDATE',[ref.room_id,v.id]);
   const {rows:[r]}=await db.query('SELECT * FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   if(r.kind==='block'||r.state!=='confirmed'||room.archived_at)throw conflict('Ce séjour n’est pas ouvert à la réception.');
   const now=new Date();
   if(action==='arrival'){
    const refus=obstacleArrivee(r,room.state,v.timezone,now);if(refus)throw refus;
    await db.query('UPDATE hotel_room_schedule SET checked_in_at=now(),updated_at=now() WHERE id=$1',[id]);await db.query("UPDATE hotel_rooms SET state='occupied' WHERE id=$1",[room.id]);
   }else{
    if(!r.checked_in_at||r.checked_out_at)throw conflict('Aucune arrivée active pour ce séjour.');
    await db.query("UPDATE hotel_room_schedule SET state='completed',checked_out_at=now(),ends_at=GREATEST(starts_at+interval '1 millisecond',LEAST(ends_at,now())),updated_at=now() WHERE id=$1",[id]);
    await db.query("UPDATE hotel_rooms SET state='cleaning' WHERE id=$1",[room.id]);
   }
   await trace(db,a,v.id,'hotel.'+action,id,action==='arrival'?'Arrivée enregistrée.':'Départ enregistré. Chambre à nettoyer.');return {data:{id,action}};
  });});
 app.get(prefix+'/guests',async c=>{const {v}=await lieu(c,'hotel.reservations'),q=texte(c.query.get('q'),120);return {data:(await pool.query(`SELECT id,name,phone,email,notes FROM hotel_guests WHERE venue_id=$1 AND ($2='' OR strpos(lower(name),lower($2))>0 OR strpos(phone,$2)>0) ORDER BY name LIMIT 100`,[v.id,q])).rows};});
 app.get(prefix+'/guests/:id',async c=>{const {v}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id);const {rows:[g]}=await pool.query('SELECT id,name,phone,email,notes FROM hotel_guests WHERE id=$1 AND venue_id=$2',[id,v.id]);if(!g)throw notFound();g.stays=(await pool.query(`SELECT s.reference,s.state,s.starts_at,s.ends_at,s.amount_xof,r.name AS room_name FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id WHERE s.venue_id=$1 AND s.guest_id=$2 ORDER BY s.starts_at DESC LIMIT 100`,[v.id,id])).rows;return {data:g};});
 app.put(prefix+'/guests/:id',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),d=c.body||{},email=texte(d.email,254);if(email&&!/^\S+@\S+\.\S+$/.test(email))throw badRequest('Adresse e-mail invalide.');
  return withTransaction(pool,async db=>{const {rowCount}=await db.query('UPDATE hotel_guests SET name=$3,email=$4,notes=$5 WHERE id=$1 AND venue_id=$2',[id,v.id,texte(d.name,120,true),email,texte(d.notes,2000)]);if(!rowCount)throw notFound();await trace(db,a,v.id,'hotel.guest_updated',id,'Fiche client modifiée.');return {data:{id}};});});
 app.get(prefix+'/reservations/pending-count',async c=>{c.res.setHeader('Cache-Control','no-store');const {v}=await lieu(c,'hotel.reservations');
  const {rows:[data]}=await pool.query(`SELECT count(*)::int AS pending FROM hotel_room_schedule WHERE venue_id=$1 AND kind<>'block' AND state='pending' AND ends_at>now() AND (confirm_by IS NULL OR confirm_by>now())`,[v.id]);return {data};});
 app.get(prefix+'/dashboard',async c=>{const {v}=await lieu(c,'hotel.reservations');
  const {rows:[r]}=await pool.query(`WITH jour AS(SELECT (now() AT TIME ZONE $2)::date AS d),
  compte AS(SELECT count(*)::int AS rooms,count(*) FILTER(WHERE state='occupied')::int AS occupied,count(*) FILTER(WHERE state='cleaning')::int AS cleaning,count(*) FILTER(WHERE state='unavailable')::int AS unavailable,
  count(*) FILTER(WHERE state='available' AND (book_from IS NULL OR book_from<=now()) AND (book_until IS NULL OR book_until>now()) AND NOT EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.state='confirmed' AND s.starts_at<=now() AND s.ends_at>now()))::int AS available,
  count(*) FILTER(WHERE EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.kind<>'block' AND s.state='confirmed' AND s.starts_at<=now() AND s.ends_at>now()) AND r.state='available')::int AS reserved
  FROM hotel_rooms r WHERE venue_id=$1 AND archived_at IS NULL),
  sejours AS(SELECT count(*) FILTER(WHERE state='pending' AND ends_at>now() AND (confirm_by IS NULL OR confirm_by>now()))::int AS pending,COALESCE(sum(guests_count) FILTER(WHERE checked_in_at IS NOT NULL AND checked_out_at IS NULL),0)::int AS staying,count(*) FILTER(WHERE state='confirmed' AND ends_at>now())::int AS confirmed,
  count(*) FILTER(WHERE state IN ('confirmed','completed') AND (starts_at AT TIME ZONE $2)::date=jour.d)::int AS arrivals,
  count(*) FILTER(WHERE state IN ('confirmed','completed') AND (ends_at AT TIME ZONE $2)::date=jour.d)::int AS departures,
  COALESCE(sum(amount_xof) FILTER(WHERE state='completed'),0)::bigint AS completed_amount_xof FROM hotel_room_schedule CROSS JOIN jour WHERE venue_id=$1 AND kind<>'block')
  SELECT compte.*,sejours.*,h.check_in,h.check_out,h.confirmation_hours,(SELECT COALESCE(sum(cr.amount_xof),0)::bigint FROM hotel_receipts cr JOIN hotel_room_schedule s ON s.id=cr.reservation_id WHERE s.venue_id=$1) +(SELECT COALESCE(sum(p.amount_xof),0)::bigint FROM hotel_payments p JOIN hotel_room_schedule s ON s.id=p.reservation_id WHERE s.venue_id=$1) AS paid_xof FROM compte CROSS JOIN sejours CROSS JOIN hotel_activities h WHERE h.venue_id=$1`,[v.id,v.timezone]);
  if(!v.is_owner)delete r.paid_xof;
  else Object.assign(r,(await pool.query(`WITH periods AS(SELECT (now() AT TIME ZONE $2)::date AS today,date_trunc('month',now() AT TIME ZONE $2)::date AS first), money AS(SELECT p.reservation_id,p.amount_xof,p.created_at FROM hotel_payments p UNION ALL SELECT cr.reservation_id,cr.amount_xof,cr.created_at FROM hotel_receipts cr), receipts AS(SELECT COALESCE(sum(m.amount_xof) FILTER(WHERE (m.created_at AT TIME ZONE $2)::date=today),0)::bigint AS received_today,COALESCE(sum(m.amount_xof) FILTER(WHERE (m.created_at AT TIME ZONE $2)::date BETWEEN first AND today),0)::bigint AS received_month FROM money m JOIN hotel_room_schedule s ON s.id=m.reservation_id CROSS JOIN periods WHERE s.venue_id=$1), expenses AS(SELECT COALESCE(sum(e.amount_xof) FILTER(WHERE e.expense_day=today),0)::bigint AS spent_today,COALESCE(sum(e.amount_xof) FILTER(WHERE e.expense_day BETWEEN first AND today),0)::bigint AS spent_month FROM hotel_expenses e CROSS JOIN periods WHERE e.venue_id=$1) SELECT * FROM receipts CROSS JOIN expenses`,[v.id,v.timezone])).rows[0]);
  return {data:{...r,timezone:v.timezone,roomsList:(await pool.query('SELECT id,name,state,book_from,book_until FROM hotel_rooms WHERE venue_id=$1 AND archived_at IS NULL ORDER BY name',[v.id])).rows}};});
 const totalPaye=`COALESCE((SELECT sum(amount_xof) FROM hotel_payments p WHERE p.reservation_id=s.id),0)+COALESCE((SELECT amount_xof FROM hotel_receipts r WHERE r.reservation_id=s.id),0)`;
 function financier(v){if(!v.is_owner&&v.member_permissions?.['hotel.finance']!==true)throw forbidden('Accès financier non autorisé.');}
 app.get(prefix+'/services',async c=>{const {v}=await lieu(c,'hotel.reservations');return {data:(await pool.query('SELECT id,name,description,conditions,amount_xof,active FROM hotel_services WHERE venue_id=$1 ORDER BY name',[v.id])).rows};});
 async function sauvegarderService(c){const {v,a}=await lieu(c);proprietaire(v);const d=c.body||{},id=c.params.id?identifiant(c.params.id):null,values=[v.id,texte(d.name,120,true),texte(d.description,2000),texte(d.conditions,1000),entier(d.amountXof,0,2147483647),d.active!==false];
  return withTransaction(pool,async db=>{const {rows:[r]}=id?await db.query('UPDATE hotel_services SET name=$2,description=$3,conditions=$4,amount_xof=$5,active=$6 WHERE venue_id=$1 AND id=$7 RETURNING id',[...values,id]):await db.query('INSERT INTO hotel_services(venue_id,name,description,conditions,amount_xof,active) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',values);if(!r)throw notFound();await trace(db,a,v.id,'hotel.service_saved',r.id,'Service hôtelier enregistré.');return {status:id?200:201,data:r};});}
 app.post(prefix+'/services',sauvegarderService);app.put(prefix+'/services/:id',sauvegarderService);
 app.post(prefix+'/reservations/:id/services',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),d=c.body||{},key=identifiant(d.operationId),service=identifiant(d.serviceId),q=entier(d.quantity,1,100);
  return withTransaction(pool,async db=>{const {rows:[stay]}=await db.query('SELECT id,state,kind,amount_xof FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);if(!stay||stay.kind==='block')throw notFound();
   const {rows:[existing]}=await db.query('SELECT id,service_id,quantity FROM hotel_stay_services WHERE stay_id=$1 AND operation_id=$2',[id,key]);if(existing){if(existing.service_id!==service||existing.quantity!==q)throw conflict('Cette opération est déjà utilisée.');return {data:{id:existing.id}};}
   if(stay.state!=='confirmed')throw conflict('Le séjour doit être confirmé et non terminé.');
   const {rows:[s]}=await db.query('SELECT name,amount_xof FROM hotel_services WHERE id=$1 AND venue_id=$2 AND active FOR SHARE',[service,v.id]);if(!s)throw notFound('Service indisponible.');
   const montant=s.amount_xof*q;if(stay.amount_xof+montant>2147483647)throw badRequest('Montant maximal dépassé.');
   const {rows:[r]}=await db.query('INSERT INTO hotel_stay_services(venue_id,stay_id,service_id,operation_id,name,unit_xof,quantity) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[v.id,id,service,key,s.name,s.amount_xof,q]);
   await db.query('UPDATE hotel_room_schedule SET amount_xof=amount_xof+$2,updated_at=now() WHERE id=$1',[id,montant]);await trace(db,a,v.id,'hotel.stay_service_added',id,'Service ajouté au séjour.');return {status:201,data:r};});});
 app.get(prefix+'/rates',async c=>{const {v}=await lieu(c);proprietaire(v);const [{rows:rules},{rows:[h]},{rows:categories}]=await Promise.all([pool.query('SELECT * FROM hotel_price_rules WHERE venue_id=$1 ORDER BY created_at DESC LIMIT 250',[v.id]),pool.query('SELECT cancellation_terms FROM hotel_activities WHERE venue_id=$1',[v.id]),pool.query('SELECT id,name FROM hotel_room_categories WHERE venue_id=$1 AND archived_at IS NULL ORDER BY name',[v.id])]);return {data:{rules,terms:h.cancellation_terms,categories}};});
 function dateCivile(x){if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x)throw badRequest('Date invalide.');return x;}
 app.post(prefix+'/rates',async c=>{const {v,a}=await lieu(c);proprietaire(v);const d=c.body||{},from=dateCivile(d.startsOn),to=dateCivile(d.endsOn),cat=d.categoryId?identifiant(d.categoryId):null;
  if(to<from||!['nightly','hourly'].includes(d.kind))throw badRequest('Période ou type tarifaire invalide.');
  return withTransaction(pool,async db=>{if(cat&&!(await db.query('SELECT 1 FROM hotel_room_categories WHERE venue_id=$1 AND id=$2 AND archived_at IS NULL',[v.id,cat])).rowCount)throw notFound('Catégorie inconnue.');
   const {rows:[r]}=await db.query('INSERT INTO hotel_price_rules(venue_id,category_id,name,kind,starts_on,ends_on,min_units,weekend,adjustment_pct,priority) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',[v.id,cat,texte(d.name,120,true),d.kind,from,to,entier(d.minUnits,1,366),d.weekend===true,entier(d.adjustmentPct,-100,500),entier(d.priority,0,100)]);
   await trace(db,a,v.id,'hotel.rate_created',r.id,'Règle tarifaire créée.');return {status:201,data:r};});});
 app.delete(prefix+'/rates/:id',async c=>{const {v,a}=await lieu(c);proprietaire(v);const id=identifiant(c.params.id);return withTransaction(pool,async db=>{if(!(await db.query('UPDATE hotel_price_rules SET retired_at=now() WHERE venue_id=$1 AND id=$2 AND retired_at IS NULL',[v.id,id])).rowCount)throw notFound();await trace(db,a,v.id,'hotel.rate_retired',id,'Règle tarifaire retirée.');return {data:{id}};});});
 app.put(prefix+'/rates/terms',async c=>{const {v,a}=await lieu(c);proprietaire(v);const terms=texte(c.body?.terms,2000);return withTransaction(pool,async db=>{await db.query('UPDATE hotel_activities SET cancellation_terms=$2 WHERE venue_id=$1',[v.id,terms]);await trace(db,a,v.id,'hotel.terms_updated',v.id,'Conditions d’annulation modifiées.');return {data:{terms}};});});
 const fluxHotel=`WITH events AS (
  SELECT 'audit:'||l.id::text AS key,l.occurred_at AS happened_at,l.summary AS label FROM audit_log l
  WHERE l.venue_id=$1 AND (l.action IN ('hotel.booking_requested','hotel.reservation_decision','hotel.arrival','hotel.departure','hotel.stay_service_added','hotel.stay_extended','hotel.guest_message') OR ($3::boolean AND l.action IN ('hotel.payment_recorded','hotel.receipt_recorded')))
  UNION ALL SELECT 'arrival:'||s.id||':'||EXTRACT(epoch FROM s.starts_at)::bigint,s.starts_at,'Arrivée prévue dans les prochaines 24 heures.'
  FROM hotel_room_schedule s WHERE s.venue_id=$1 AND s.kind<>'block' AND s.state='confirmed' AND s.checked_in_at IS NULL AND s.starts_at BETWEEN now() AND now()+interval '24 hours'
  UNION ALL SELECT 'departure:'||s.id||':'||EXTRACT(epoch FROM s.ends_at)::bigint,s.ends_at,'Départ prévu dans les prochaines 24 heures.'
  FROM hotel_room_schedule s WHERE s.venue_id=$1 AND s.kind<>'block' AND s.state='confirmed' AND s.ends_at BETWEEN now() AND now()+interval '24 hours'
 ) SELECT e.key,e.happened_at,e.label,r.read_at IS NOT NULL AS read FROM events e LEFT JOIN hotel_notification_reads r ON r.venue_id=$1 AND r.user_id=$2 AND r.event_key=e.key`;
 app.get(prefix+'/notifications',async c=>{const {v,a}=await lieu(c,'hotel.reservations');return {data:(await pool.query(fluxHotel+' ORDER BY e.happened_at DESC,e.key LIMIT 100',[v.id,a.userId,v.is_owner])).rows};});
 app.post(prefix+'/notifications/read',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),key=texte(c.body?.key,128,true);if(!(await pool.query(fluxHotel+' WHERE e.key=$4',[v.id,a.userId,v.is_owner,key])).rowCount)throw notFound('Notification introuvable.');
 await pool.query('INSERT INTO hotel_notification_reads(venue_id,user_id,event_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[v.id,a.userId,key]);return {data:{key,read:true}};});
 app.get(prefix+'/reports',async c=>{const {v}=await lieu(c);financier(v);const from=dateCivile(c.query.get('from')),to=dateCivile(c.query.get('to'));
  if(to<from||Date.parse(to)-Date.parse(from)>366*86400000)throw badRequest('Choisissez une période d’au plus un an.');
  const args=[v.id,from,to,v.timezone];
  const payments=`SELECT p.reservation_id,p.amount_xof,p.created_at FROM hotel_payments p UNION ALL SELECT r.reservation_id,r.amount_xof,r.created_at FROM hotel_receipts r`;
  const [{rows:[activity]},{rows:[finance]},{rows:rooms}]=await Promise.all([
   pool.query(`WITH days AS(SELECT $2::date+i AS d FROM generate_series(0,$3::date-$2::date) i),
    stays AS(SELECT * FROM hotel_room_schedule WHERE venue_id=$1 AND kind<>'block'),
    nights AS(SELECT DISTINCT s.room_id,d.d FROM days d JOIN stays s ON s.kind='nightly' AND s.state IN ('confirmed','completed') AND d.d>=(s.starts_at AT TIME ZONE $4)::date AND d.d<(s.ends_at AT TIME ZONE $4)::date)
    SELECT (SELECT count(*)::int FROM nights) AS nights,
    (SELECT count(*)::int FROM days d JOIN hotel_rooms r ON r.venue_id=$1 AND (r.created_at AT TIME ZONE $4)::date<=d.d AND (r.archived_at IS NULL OR (r.archived_at AT TIME ZONE $4)::date>d.d)) AS room_nights,
    count(*)::int AS bookings,count(*) FILTER(WHERE state='cancelled')::int AS cancelled,
    COALESCE(avg(EXTRACT(epoch FROM ends_at-starts_at)/3600) FILTER(WHERE state='completed'),0)::numeric(14,2) AS average_completed_hours
    FROM stays WHERE (starts_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date`,args),
   pool.query(`WITH payments AS(${payments}), receipts AS(SELECT COALESCE(sum(p.amount_xof),0)::bigint AS received FROM payments p JOIN hotel_room_schedule s ON s.id=p.reservation_id WHERE s.venue_id=$1 AND (p.created_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date), expenses AS(SELECT COALESCE(sum(amount_xof),0)::bigint AS spent FROM hotel_expenses WHERE venue_id=$1 AND expense_day BETWEEN $2::date AND $3::date) SELECT received,spent,received-spent AS estimated_net FROM receipts CROSS JOIN expenses`,args),
   pool.query(`WITH payments AS(${payments}),receipts AS(SELECT s.room_id,sum(p.amount_xof)::bigint AS received FROM payments p JOIN hotel_room_schedule s ON s.id=p.reservation_id WHERE s.venue_id=$1 AND (p.created_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date GROUP BY s.room_id), bookings AS(SELECT room_id,count(*)::int AS bookings FROM hotel_room_schedule WHERE venue_id=$1 AND kind<>'block' AND (starts_at AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date GROUP BY room_id)
   SELECT r.name,cat.name AS category,COALESCE(p.received,0) AS received,COALESCE(b.bookings,0) AS bookings FROM hotel_rooms r LEFT JOIN hotel_room_categories cat ON cat.id=r.category_id LEFT JOIN receipts p ON p.room_id=r.id LEFT JOIN bookings b ON b.room_id=r.id WHERE r.venue_id=$1 AND (p.room_id IS NOT NULL OR b.room_id IS NOT NULL) ORDER BY bookings DESC,r.name`,args)
  ]);
  return {data:{from,to,...activity,...finance,rooms}};});
 app.get(prefix+'/finance',async c=>{const {v}=await lieu(c);financier(v);const {rows}=await pool.query(`SELECT s.id,s.reference,s.guest_name,s.state,s.amount_xof,(${totalPaye})::bigint AS paid_xof FROM hotel_room_schedule s WHERE s.venue_id=$1 AND s.kind<>'block' AND (s.state IN ('confirmed','completed') OR (${totalPaye})>0) ORDER BY s.starts_at DESC LIMIT 300`,[v.id]);return {data:rows};});
 app.post(prefix+'/finance/:id/invoice',async c=>{const {v,a}=await lieu(c);financier(v);const id=identifiant(c.params.id);
  return withTransaction(pool,async db=>{const {rows:[s]}=await db.query(`SELECT s.id,s.state,s.reference,s.guest_name,s.starts_at,s.ends_at,s.amount_xof,r.name AS room_name,COALESCE(NULLIF(h.public_name,''),v.name) AS hotel_name,h.public_address,h.public_phone FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id JOIN venues v ON v.id=s.venue_id JOIN hotel_activities h ON h.venue_id=s.venue_id WHERE s.id=$1 AND s.venue_id=$2 AND s.kind<>'block' FOR UPDATE OF s`,[id,v.id]);if(!s)throw notFound();if(s.state!=='completed')throw conflict('La facture définitive est disponible après le départ.');
   const {rows:[prior]}=await db.query('SELECT number,issued_at,snapshot FROM hotel_invoices WHERE stay_id=$1',[id]);if(prior)return {data:prior};
   const services=(await db.query('SELECT name,unit_xof,quantity FROM hotel_stay_services WHERE stay_id=$1 ORDER BY created_at',[id])).rows;
   const {rows:[r]}=await db.query('INSERT INTO hotel_invoices(stay_id,number,issued_by,snapshot) VALUES($1,$2,$3,$4::jsonb) RETURNING number,issued_at,snapshot',[id,'FAC-'+s.reference,a.userId,JSON.stringify({...s,services})]);await trace(db,a,v.id,'hotel.invoice_issued',id,'Facture de séjour établie.');return {status:201,data:r};});});
 async function messages(db,id){return (await db.query('SELECT id,author_kind,body,created_at FROM hotel_guest_messages WHERE stay_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100',[id])).rows.reverse();}
 async function mpPublic(c){c.res.setHeader('Cache-Control','no-store');const token=c.body?.token;if(typeof token!=='string'||!/^[a-zA-Z0-9_-]{32}$/.test(token))throw notFound('Demande introuvable.');const {rows:[s]}=await pool.query('SELECT id,venue_id,state FROM hotel_room_schedule WHERE status_token_hash=$1',[empreinte(token)]);if(!s)throw notFound();return s;}
 app.post('/api/public/hotel/messages/unread',async c=>{const s=await mpPublic(c);const {rows:[data]}=await pool.query(`SELECT count(*)::int AS count FROM hotel_room_schedule s JOIN hotel_guest_messages m ON m.stay_id=s.id AND m.author_kind='hotel' WHERE s.id=$1 AND (s.guest_chat_read_at IS NULL OR m.created_at>s.guest_chat_read_at)`,[s.id]);return {data};});
 app.post('/api/public/hotel/messages/read',async c=>{const s=await mpPublic(c);return withTransaction(pool,async db=>{
   await db.query('SELECT id FROM hotel_room_schedule WHERE id=$1 FOR UPDATE',[s.id]);
   const rows=await messages(db,s.id);await db.query('UPDATE hotel_room_schedule SET guest_chat_read_at=clock_timestamp() WHERE id=$1',[s.id]);return {data:rows};
  });});
 app.post('/api/public/hotel/messages/send',async c=>{const s=await mpPublic(c),body=texte(c.body?.body,1000,true);
  return withTransaction(pool,async db=>{const {rows:[r]}=await db.query('SELECT id,state FROM hotel_room_schedule WHERE id=$1 FOR UPDATE',[s.id]);if(!r||!['confirmed','pending'].includes(r.state))throw conflict('Ce fil de séjour est clos.');
   if((await db.query("SELECT 1 FROM hotel_guest_messages WHERE stay_id=$1 AND author_kind='guest' AND created_at>now()-interval '10 seconds' LIMIT 1",[s.id])).rowCount)throw conflict('Attendez quelques secondes avant le prochain message.');
   await db.query("INSERT INTO hotel_guest_messages(stay_id,author_kind,body) VALUES($1,'guest',$2)",[s.id,body]);await db.query("INSERT INTO audit_log(actor_label,action,entity_type,entity_id,summary,venue_id) VALUES('Client','hotel.guest_message','hotel',$1,'Nouveau message client.',$2)",[s.id,s.venue_id]);return {status:201,data:await messages(db,s.id)};});});
 app.get(prefix+'/reservations/:id/messages',async c=>{const {v}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id);c.res.setHeader('Cache-Control','no-store');
  const {rows:[stay]}=await pool.query("SELECT guest_requests, status_token_hash IS NOT NULL AS online FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 AND kind<>'block'",[id,v.id]);if(!stay)throw notFound();
  return {data:await messages(pool,id)};
 });
 app.post(prefix+'/reservations/:id/messages/read',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id);c.res.setHeader('Cache-Control','no-store');return withTransaction(pool,async db=>{
  const {rows:[stay]}=await db.query("SELECT guest_requests,status_token_hash IS NOT NULL AS online FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 AND kind<>'block' FOR UPDATE",[id,v.id]);if(!stay)throw notFound();
  const rows=await messages(db,id);await db.query(`INSERT INTO hotel_staff_message_reads(stay_id,user_id,read_at) VALUES($1,$2,clock_timestamp()) ON CONFLICT(stay_id,user_id) DO UPDATE SET read_at=excluded.read_at`,[id,a.userId]);
  return {data:{initial:stay.online?stay.guest_requests:null,rows}};
 });});
 app.post(prefix+'/reservations/:id/messages',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),body=texte(c.body?.body,1000,true);return withTransaction(pool,async db=>{if(!(await db.query("SELECT 1 FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 AND kind<>'block' FOR UPDATE",[id,v.id])).rowCount)throw notFound();await db.query("INSERT INTO hotel_guest_messages(stay_id,author_kind,author_id,body) VALUES($1,'hotel',$2,$3)",[id,a.userId,body]);return {status:201,data:await messages(db,id)};});});
 app.get(prefix+'/finance/:id',async c=>{const {v}=await lieu(c);financier(v);const id=identifiant(c.params.id);
  const {rows:[r]}=await pool.query(`SELECT s.id,s.reference,s.guest_name,s.state,s.amount_xof,(${totalPaye})::bigint AS paid_xof FROM hotel_room_schedule s WHERE s.venue_id=$1 AND s.id=$2 AND s.kind<>'block'`,[v.id,id]);if(!r)throw notFound();
  r.services=(await pool.query('SELECT name,unit_xof,quantity FROM hotel_stay_services WHERE stay_id=$1 ORDER BY created_at',[id])).rows;
  r.payments=(await pool.query(`SELECT id,amount_xof,created_at,method FROM hotel_payments WHERE reservation_id=$1 UNION ALL SELECT id,amount_xof,created_at,'legacy' FROM hotel_receipts WHERE reservation_id=$1 ORDER BY created_at`,[id])).rows;return {data:r};});
 app.post(prefix+'/finance/:id/payment',async c=>{const {v,a}=await lieu(c);financier(v);const id=identifiant(c.params.id),d=c.body||{},key=identifiant(d.operationId),amount=entier(d.amountXof,1,2147483647),method=d.method;
  if(!['cash','transfer','card','mobile','other'].includes(method))throw badRequest('Moyen de règlement invalide.');
  return withTransaction(pool,async db=>{
   const {rows:[r]}=await db.query('SELECT id,state,kind,amount_xof FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);if(!r||r.kind==='block')throw notFound();
   const {rows:[prior]}=await db.query('SELECT id,amount_xof,method FROM hotel_payments WHERE reservation_id=$1 AND operation_id=$2',[id,key]);if(prior){if(prior.amount_xof!==amount||prior.method!==method)throw conflict('Cette opération existe déjà avec un autre montant ou mode.');return {data:prior};}
   if(!['confirmed','completed'].includes(r.state))throw conflict('Le séjour doit être confirmé ou terminé.');
   const {rows:[p]}=await db.query(`SELECT (${totalPaye}) AS paid FROM hotel_room_schedule s WHERE s.id=$1`,[id]);if(Number(p.paid)+amount>r.amount_xof)throw conflict('Le montant dépasse le solde restant dû.');
   const {rows:[payment]}=await db.query('INSERT INTO hotel_payments(reservation_id,actor_id,amount_xof,method,operation_id) VALUES($1,$2,$3,$4,$5) RETURNING id,amount_xof,created_at,method',[id,a.userId,amount,method,key]);
   await trace(db,a,v.id,'hotel.payment_recorded',id,'Règlement hôtelier enregistré.');return {status:201,data:payment};});});
 app.get(prefix+'/expenses',async c=>{const {v}=await lieu(c);financier(v);return {data:(await pool.query('SELECT id,label,amount_xof,expense_day FROM hotel_expenses WHERE venue_id=$1 ORDER BY expense_day DESC,created_at DESC LIMIT 300',[v.id])).rows};});
 app.post(prefix+'/expenses',async c=>{const {v,a}=await lieu(c);financier(v);const d=c.body||{},key=identifiant(d.operationId),label=texte(d.label,160,true),amount=entier(d.amountXof,1,2147483647),day=d.day;
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw badRequest('Date de dépense invalide.');
  return withTransaction(pool,async db=>{const {rows:[r]}=await db.query('INSERT INTO hotel_expenses(venue_id,actor_id,label,amount_xof,expense_day,operation_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(venue_id,operation_id) DO NOTHING RETURNING id',[v.id,a.userId,label,amount,day,key]);
   if(!r){const {rows:[prior]}=await db.query('SELECT id,label,amount_xof,expense_day::text AS day FROM hotel_expenses WHERE venue_id=$1 AND operation_id=$2',[v.id,key]);if(!prior||prior.label!==label||prior.amount_xof!==amount||prior.day!==day)throw conflict('Cette référence de dépense est déjà utilisée.');return {data:{id:prior.id}};}
   await trace(db,a,v.id,'hotel.expense_recorded',r.id,'Dépense hôtelière enregistrée.');return {status:201,data:r};});});
 app.post(prefix+'/reservations/:id/receipt',async c=>{const {v,a}=await lieu(c,'hotel.reservations');if(!v.is_owner)throw forbidden('Seul le propriétaire peut enregistrer un encaissement hôtelier.');const id=identifiant(c.params.id),montant=entier(c.body?.amountXof,1,100000000);
  return withTransaction(pool,async db=>{const {rows:[s]}=await db.query('SELECT amount_xof,state,kind FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   if(!s)throw notFound();if((await db.query('SELECT 1 FROM hotel_payments WHERE reservation_id=$1 LIMIT 1',[id])).rowCount)throw conflict('Ce séjour possède déjà des règlements.');if(s.kind==='block'||!['confirmed','completed'].includes(s.state)||montant!==s.amount_xof)throw badRequest('Enregistrez uniquement le montant intégral d’un séjour confirmé ou terminé.');
   const {rows:[r]}=await db.query('INSERT INTO hotel_receipts(reservation_id,actor_id,amount_xof) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[id,a.userId,montant]);if(!r)throw conflict('Cet encaissement est déjà enregistré.');
   await trace(db,a,v.id,'hotel.receipt_recorded',id,'Encaissement hôtelier enregistré.');return {status:201,data:r};});});
 app.get(prefix+'/profile',async c=>{const {v}=await lieu(c);proprietaire(v);const {rows:[r]}=await pool.query(`SELECT h.public_name,h.presentation,h.public_address,h.public_phone,h.latitude,h.longitude,h.photo_1,h.photo_2,h.directory_type,h.arrival_qr_state,h.arrival_qr_token,v.logo_url,v.cover_signature,v.public_contacts FROM hotel_activities h JOIN venues v ON v.id=h.venue_id WHERE h.venue_id=$1`,[v.id]);return {data:{...r,logoUrl:r.logo_url,photos:[r.photo_1,r.photo_2].map(p=>p?'/api/media/'+p:null)}};});
 app.put(prefix+'/profile',async c=>{const {v,a}=await lieu(c);proprietaire(v);const d=c.body||{},loc=(x,min,max)=>{if(x==null||x==='')return null;const n=Number(x);if(!Number.isFinite(n)||n<min||n>max)throw badRequest('Coordonnées géographiques invalides.');return n;},lat=loc(d.latitude,-90,90),lng=loc(d.longitude,-180,180);
 if((lat===null)!==(lng===null)||d.photos!==undefined&&(!Array.isArray(d.photos)||d.photos.length>2))throw badRequest('Indiquez les deux coordonnées ensemble et deux photos au maximum.');
 return withTransaction(pool,async db=>{const {rows:[old]}=await db.query('SELECT photo_1,photo_2 FROM hotel_activities WHERE venue_id=$1 FOR UPDATE',[v.id]);const photos=[old.photo_1,old.photo_2];
  if(d.photos)for(let i=0;i<2;i++){const image=d.photos[i];if(image==='conserver')continue;photos[i]=image==null?null:(await media.enregistrer({venueId:v.id,ownerId:a.userId,kind:'hotel_room',dataUrl:image,db})).id;}
  if(d.directoryType!==undefined){if(!['hotel','residence'].includes(d.directoryType))throw badRequest('Type de logement invalide.');await db.query('UPDATE hotel_activities SET directory_type=$2 WHERE venue_id=$1',[v.id,d.directoryType]);}
  await db.query('UPDATE hotel_activities SET public_name=$2,presentation=$3,public_address=$4,public_phone=$5,latitude=$6,longitude=$7,photo_1=$8,photo_2=$9 WHERE venue_id=$1',[v.id,texte(d.name,120),texte(d.presentation,3000),texte(d.address,300),d.phone?numero(d.phone):'',lat,lng,...photos]);
  if(d.coverSignature!==undefined){if(typeof d.coverSignature!=='string'||d.coverSignature.trim().length>120)throw badRequest('Signature : 120 caractères maximum.');await db.query('UPDATE venues SET cover_signature=$2 WHERE id=$1',[v.id,d.coverSignature.trim()]);}
  if(d.publicContacts!==undefined)await require('../modules/venues/public-contacts').save(db,v.id,v.owner_id,{publicContacts:d.publicContacts});
  if(d.logo!==undefined){const image=d.logo===null?null:await media.enregistrer({venueId:v.id,ownerId:a.userId,kind:'logo',dataUrl:d.logo,db});await db.query('UPDATE venues SET logo_url=$2,updated_at=now() WHERE id=$1',[v.id,image?.url||'']);}
  await trace(db,a,v.id,'hotel.profile_updated',v.id,'Présentation publique de l’hôtel mise à jour.');return {data:{id:v.id}};});});
 app.put(prefix+'/settings',async c=>{const {v,a}=await lieu(c,'hotel.reservations');if(!v.is_owner)throw forbidden();const d=c.body||{};
  if(![d.checkIn,d.checkOut].every(t=>typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)))throw badRequest('Indiquez les heures au format HH:MM.');
  return withTransaction(pool,async db=>{await db.query('UPDATE hotel_activities SET check_in=$2,check_out=$3,confirmation_hours=COALESCE($4,confirmation_hours) WHERE venue_id=$1',[v.id,d.checkIn,d.checkOut,d.confirmationHours==null?null:entier(d.confirmationHours,1,168)]);await trace(db,a,v.id,'hotel.settings_updated',v.id,'Heures d’arrivée et de départ modifiées.');return {data:{checkIn:d.checkIn,checkOut:d.checkOut}};});});

}
module.exports={registerHotelRoutes};
