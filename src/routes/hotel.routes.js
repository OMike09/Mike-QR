'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {badRequest,forbidden,notFound,unauthorized,conflict}=require('../http/http');
const {withTransaction}=require('../db/pool');
const scope=require('../modules/admin/merchant-scope');
const identifiant=v=>{if(typeof v!=='string'||!/^\w{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v)||!/^[a-f0-9]{8}/i.test(v))throw notFound();return v;};
const texte=(v,max,obligatoire=false)=>{const s=typeof v==='string'?v.trim():'';if(s.length>max||(obligatoire&&!s))throw badRequest('Vérifiez les champs du formulaire.');return s;};
const entier=(v,min,max)=>{if(v===''||v==null||typeof v==='boolean'||!Number.isSafeInteger(Number(v))||Number(v)<min||Number(v)>max)throw badRequest('Valeur numérique invalide.');return Number(v);};
const salleSql=`r.id,r.name,r.category_id,r.description,r.equipment,r.capacity,r.nightly_xof,r.hourly_xof,r.state,r.archived_at,r.book_from,r.book_until,
 CASE WHEN r.photo_1 IS NOT NULL THEN '/api/media/'||r.photo_1 END AS photo_1,
 CASE WHEN r.photo_2 IS NOT NULL THEN '/api/media/'||r.photo_2 END AS photo_2`;
function registerHotelRoutes(app,{pool,venues,media}){
 const prefix='/api/venues/:venueId/hotel';
 function acteur(c){c.res.setHeader('Cache-Control','no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword)throw forbidden('Changez d’abord votre mot de passe.');return a;}
 async function lieu(c,droit=null,actif=true){const a=acteur(c),v=await venues.getVenueOr404(a,identifiant(c.params.venueId));
  if(!v.owner_activated||v.status!=='active')throw forbidden('L’établissement doit être validé et actif.');
  const personnel=Boolean(v.member_role)&&!scope.manager(a)&&!a.isPlatformAdmin;
  if(droit&&!(v.is_owner||(personnel&&v.member_permissions?.[droit]===true)))throw forbidden('Vous ne disposez pas de ce droit hôtelier.');
  if(actif&&!(await pool.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1',[v.id])).rowCount)throw forbidden('L’activité Hôtellerie n’est pas activée.');
  return {v,a};
 }
 async function trace(db,a,v,action,id,summary){await db.query('INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,venue_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.userId,a.displayName||'',action,'hotel',id,summary,v]);}
 function examinateur(c){const a=acteur(c);if(!a.isPlatformAdmin&&(!scope.manager(a)||!a.can('hotel.review')))throw forbidden('Autorisation d’examen Hôtellerie requise.');return a;}
 // Le périmètre hôtelier exige le portefeuille ET la concordance des pays, même hors mode multipays.
 const pays=(param)=>`(${param}::uuid IS NULL OR EXISTS (SELECT 1 FROM users g JOIN users m ON m.id=v.owner_id WHERE g.id=${param} AND g.country_code IS NOT DISTINCT FROM m.country_code AND m.country_code IS NOT DISTINCT FROM v.country_code))`;
 async function verifierLieu(db,id,a){await scope.verifierLieu(db,id,a,true);if(!(await db.query(`SELECT 1 FROM venues v WHERE v.id=$1 AND v.deleted_at IS NULL AND ${pays('$2')}`,[id,scope.manager(a)])).rowCount)throw notFound('Établissement introuvable.');}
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
 app.get(prefix+'/rooms',async c=>{const {v}=await lieu(c,'hotel.rooms');return {data:{rooms:(await pool.query(`SELECT ${salleSql}, CASE WHEN r.state='available' AND EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.kind<>'block' AND s.state='confirmed' AND s.starts_at<=now() AND s.ends_at>now()) THEN 'reserved' ELSE r.state END AS display_state FROM hotel_rooms r WHERE r.venue_id=$1 AND r.archived_at IS NULL ORDER BY r.name`,[v.id])).rows,categories:(await pool.query('SELECT id,name FROM hotel_room_categories WHERE venue_id=$1 AND archived_at IS NULL ORDER BY name',[v.id])).rows}};});
 app.post(prefix+'/categories',async c=>{const {v}=await lieu(c,'hotel.rooms');try{const {rows:[r]}=await pool.query('INSERT INTO hotel_room_categories(venue_id,name) VALUES($1,$2) RETURNING id,name',[v.id,texte(c.body?.name,100,true)]);return {status:201,data:r};}catch(e){if(e.code==='23505')throw conflict('Cette catégorie existe déjà.');throw e;}});
 async function sauvegarder(c,modif){const {v,a}=await lieu(c,'hotel.rooms'),d=c.body||{},id=modif?identifiant(c.params.id):null;
  const state=d.state??'available';if(!['available','occupied','cleaning','unavailable'].includes(state))throw badRequest('État de la chambre invalide.');
  const category=d.categoryId?identifiant(d.categoryId):null;
  const valeurs=[v.id,category,texte(d.name,100,true),texte(d.description,2000),texte(d.equipment,2000),entier(d.capacity,1,100),entier(d.nightlyXof,0,100000000),d.hourlyXof==null||d.hourlyXof===''?null:entier(d.hourlyXof,0,100000000),state];
  if(d.photos!==undefined&&(!Array.isArray(d.photos)||d.photos.length>2))throw badRequest('Deux photos maximum par chambre.');
  try{return await withTransaction(pool,async db=>{
   if(category&&!(await db.query('SELECT 1 FROM hotel_room_categories WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[category,v.id])).rowCount)throw badRequest('Catégorie de chambre invalide.');
   const old=modif?(await db.query('SELECT id,photo_1,photo_2 FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL FOR UPDATE',[id,v.id])).rows[0]:null;if(modif&&!old)throw notFound('Chambre introuvable.');
   let photos=[old?.photo_1??null,old?.photo_2??null];
   if(d.photos!==undefined){photos=await Promise.all([0,1].map(async i=>{const photo=d.photos[i];if(photo==null)return null;if(photo==='conserver')return old?.[`photo_${i+1}`]??null;
    if(typeof photo!=='string')throw badRequest('Photo invalide.');return (await media.enregistrer({venueId:v.id,ownerId:a.userId,kind:'hotel_room',dataUrl:photo,db})).id;}));}
   const {rows:[r]}=modif?await db.query(`UPDATE hotel_rooms SET category_id=$2,name=$3,description=$4,equipment=$5,capacity=$6,nightly_xof=$7,hourly_xof=$8,state=$9,photo_1=$10,photo_2=$11 WHERE id=$12 AND venue_id=$1 RETURNING id`,[...valeurs,...photos,id]):await db.query(`INSERT INTO hotel_rooms(venue_id,category_id,name,description,equipment,capacity,nightly_xof,hourly_xof,state,photo_1,photo_2) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,[...valeurs,...photos]);
   await trace(db,a,v.id,modif?'hotel.room_updated':'hotel.room_created',r.id,modif?'Chambre modifiée.':'Chambre ajoutée.');return {status:modif?200:201,data:r};});}catch(e){if(e.code==='23505')throw conflict('Ce nom ou numéro de chambre est déjà utilisé.');throw e;}}
 app.post(prefix+'/rooms',c=>sauvegarder(c,false));app.put(prefix+'/rooms/:id',c=>sauvegarder(c,true));
 app.put(prefix+'/rooms/:id/availability',async c=>{const {v,a}=await lieu(c,'hotel.rooms'),id=identifiant(c.params.id),d=c.body||{};
  const date=x=>{if(x==null||x==='')return null;if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(x)||!Number.isFinite(Date.parse(x)))throw badRequest('Date de disponibilité invalide.');return new Date(x);};
  const from=date(d.from),until=date(d.until);if(from&&until&&from>=until)throw badRequest('La fin doit être après le début.');
  return withTransaction(pool,async db=>{const {rowCount}=await db.query('UPDATE hotel_rooms SET book_from=$3,book_until=$4 WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[id,v.id,from,until]);if(!rowCount)throw notFound('Chambre introuvable.');
   await trace(db,a,v.id,'hotel.availability_updated',id,'Plage de disponibilité modifiée.');return {data:{id}};});});
 app.delete(prefix+'/rooms/:id',async c=>{const {v,a}=await lieu(c,'hotel.rooms'),id=identifiant(c.params.id);return withTransaction(pool,async db=>{
  const {rowCount}=await db.query('UPDATE hotel_rooms SET archived_at=now() WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL',[id,v.id]);if(!rowCount)throw notFound('Chambre introuvable.');
  if((await db.query("SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND state='confirmed' AND ends_at>now() LIMIT 1",[id])).rowCount)throw conflict('Cette chambre a encore des créneaux confirmés.');
  await trace(db,a,v.id,'hotel.room_archived',id,'Chambre archivée sans effacer son historique.');return {data:{id}};});});
 const jeton=()=>randomBytes(24).toString('base64url');
 const empreinte=t=>createHash('sha256').update(t).digest('hex');
 const reference=()=>`HT-${randomBytes(8).toString('hex').toUpperCase()}`;
 function periode(d,{futur=false}={}){
  const normaliser=x=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(x)||!Number.isFinite(Date.parse(x)))throw badRequest('Indiquez une date et une heure valides avec fuseau horaire.');return new Date(x);};
  const debut=normaliser(d?.startsAt),fin=normaliser(d?.endsAt);
  if(fin<=debut||fin-debut>366*86400000||(futur&&debut<=Date.now()))throw badRequest('Le créneau doit être futur, dans le bon ordre et durer moins d’un an.');
  return [debut,fin];
 }
 async function hotelPublic(db,slug){const {rows:[h]}=await db.query(`SELECT v.id,v.name,v.slug,v.timezone,h.check_in,h.check_out FROM venues v JOIN hotel_activities h ON h.venue_id=v.id JOIN users u ON u.id=v.owner_id
   WHERE v.slug=$1 AND h.suspended_at IS NULL AND v.status='active' AND v.deleted_at IS NULL AND u.deleted_at IS NULL AND u.status IN ('active','activated')${db===pool?'':' FOR SHARE OF h'}`,[slug]);if(!h)throw notFound('Hôtel introuvable.');return h;}
 async function verifierCreneau(db,h,d,verrou=false){
  const id=identifiant(d?.roomId),[debut,fin]=periode(d,{futur:true}),kind=d.kind;
  if(!['nightly','hourly'].includes(kind))throw badRequest('Choisissez à la nuitée ou à l’heure.');
  const {rows:[room]}=await db.query(`SELECT id,name,nightly_xof,hourly_xof,state,book_from,book_until FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL ${verrou?'FOR UPDATE':''}`,[id,h.id]);
  if(!room)throw notFound('Chambre introuvable.');if(room.state!=='available')throw conflict('Cette chambre n’est pas réservable actuellement.');
  if((room.book_from&&debut<room.book_from)||(room.book_until&&fin>room.book_until))throw conflict('Ce séjour sort de la plage de disponibilité de la chambre.');
  let unites,tarif;
  if(kind==='nightly'){
   const {rows:[temps]}=await db.query(`SELECT (($2::timestamptz AT TIME ZONE $3)::date-($1::timestamptz AT TIME ZONE $3)::date)::int AS nuits,
    to_char($1::timestamptz AT TIME ZONE $3,'HH24:MI') AS arrivee,to_char($2::timestamptz AT TIME ZONE $3,'HH24:MI') AS depart`,[debut,fin,h.timezone]);
   if(temps.nuits<1||temps.arrivee!==h.check_in.slice(0,5)||temps.depart!==h.check_out.slice(0,5))throw badRequest('Pour une nuitée, respectez les heures d’arrivée et de départ de l’hôtel.');unites=temps.nuits;tarif=room.nightly_xof;
  }else{if(room.hourly_xof==null)throw badRequest('Cette chambre n’est pas réservable à l’heure.');unites=Math.ceil((fin-debut)/3600000);if(unites>48)throw badRequest('Une réservation horaire ne peut pas dépasser 48 heures.');tarif=room.hourly_xof;}
  if(tarif*unites>2147483647)throw badRequest('Le prix total dépasse le plafond autorisé.');
  if((await db.query(`SELECT 1 FROM hotel_room_schedule WHERE room_id=$1 AND state IN ('confirmed','completed') AND starts_at<$3 AND ends_at>$2 LIMIT 1`,[id,debut,fin])).rowCount)throw conflict('Ce créneau n’est plus disponible.','HOTEL_OVERLAP');
  return {roomId:id,roomName:room.name,kind,debut,fin,unites,tarif,amountXof:tarif*unites};
 }
 app.get('/api/public/hotel/:slug',async c=>{c.res.setHeader('Cache-Control','no-store');const h=await hotelPublic(pool,c.params.slug);
  const {rows}=await pool.query(`SELECT ${salleSql}, cat.name AS category FROM hotel_rooms r LEFT JOIN hotel_room_categories cat ON cat.id=r.category_id AND cat.venue_id=r.venue_id WHERE r.venue_id=$1 AND r.archived_at IS NULL AND r.state='available' ORDER BY r.name LIMIT 500`,[h.id]);return {data:{name:h.name,slug:h.slug,timezone:h.timezone,checkIn:h.check_in.slice(0,5),checkOut:h.check_out.slice(0,5),rooms:rows}};});
 app.post('/api/public/hotel/:slug/quote',async c=>{c.res.setHeader('Cache-Control','no-store');const h=await hotelPublic(pool,c.params.slug);return {data:await verifierCreneau(pool,h,c.body)};});
 app.post('/api/public/hotel/:slug/reservations',async c=>{c.res.setHeader('Cache-Control','no-store');const d=c.body||{},nom=texte(d.guestName,120,true),tel=texte(d.guestPhone,32,true);
  if(!/^\+?\d{8,15}$/.test(tel.replace(/[ .()\-]/g,'')))throw badRequest('Indiquez un numéro de téléphone valide.');
  return withTransaction(pool,async db=>{const h=await hotelPublic(db,c.params.slug),q=await verifierCreneau(db,h,d,true);const token=jeton();
   const {rows:[r]}=await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,guest_name,guest_phone,status_token_hash,amount_xof)
     VALUES($1,$2,$3,$4,'pending',$5,$6,$7,$8,$9,$10) RETURNING reference,state,amount_xof`,[h.id,q.roomId,reference(),q.kind,q.debut,q.fin,nom,tel,empreinte(token),q.amountXof]);
   return {status:201,data:{...r,token}};});});
 app.post('/api/public/hotel/status',async c=>{c.res.setHeader('Cache-Control','no-store');const token=c.body?.token;if(typeof token!=='string'||!/^[a-zA-Z0-9_-]{32}$/.test(token))throw notFound('Demande introuvable.');
  const {rows:[r]}=await pool.query(`SELECT s.reference,s.state,s.kind,s.starts_at,s.ends_at,s.amount_xof,r.name AS room_name,v.name AS venue_name FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id JOIN venues v ON v.id=s.venue_id WHERE s.status_token_hash=$1`,[empreinte(token)]);if(!r)throw notFound('Demande introuvable.');return {data:r};});
 app.get(prefix+'/reservations',async c=>{const {v}=await lieu(c,'hotel.reservations');const [debut,fin]=periode({startsAt:c.query.get('from'),endsAt:c.query.get('to')});
  const filtre=c.query.get('state')||'',client=texte(c.query.get('q'),120),room=c.query.get('room')?identifiant(c.query.get('room')):null;
  return {data:(await pool.query(`SELECT s.id,s.reference,s.kind,s.state,s.starts_at,s.ends_at,s.guest_name,s.guest_phone,s.amount_xof,s.reason,CASE WHEN $7::boolean THEN (SELECT amount_xof FROM hotel_receipts cr WHERE cr.reservation_id=s.id) END AS received_xof,r.name AS room_name,s.room_id FROM hotel_room_schedule s JOIN hotel_rooms r ON r.id=s.room_id WHERE s.venue_id=$1 AND s.starts_at<$3 AND s.ends_at>$2 AND ($4='' OR s.state=$4) AND ($5='' OR strpos(lower(s.guest_name),lower($5))>0) AND ($6::uuid IS NULL OR s.room_id=$6) ORDER BY s.starts_at LIMIT 1000`,[v.id,debut,fin,filtre,client,room,Boolean(v.is_owner)])).rows};});
 app.post(prefix+'/reservations/:id/decision',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),id=identifiant(c.params.id),d=c.body||{},etat=d.state;
  if(!['confirmed','refused','cancelled','completed'].includes(etat))throw badRequest('Décision invalide.');
  try{return await withTransaction(pool,async db=>{if(etat==='confirmed'&&!(await db.query('SELECT 1 FROM hotel_activities WHERE venue_id=$1 AND suspended_at IS NULL FOR SHARE',[v.id])).rowCount)throw conflict('L’activité Hôtellerie est suspendue.');
   const {rows:[s]}=await db.query('SELECT room_id FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2',[id,v.id]);if(!s)throw notFound();
   const {rows:[room]}=await db.query('SELECT id,state,archived_at,book_from,book_until FROM hotel_rooms WHERE id=$1 AND venue_id=$2 FOR UPDATE',[s.room_id,v.id]);
   const {rows:[r]}=await db.query('SELECT state,kind,starts_at,ends_at FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   const suite={pending:['confirmed','refused','cancelled'],confirmed:r.kind==='block'?['cancelled']:['cancelled','completed']};
   if(!suite[r.state]?.includes(etat))throw conflict('Cette décision n’est plus possible.');
   if(etat==='confirmed'&&(room.archived_at||room.state!=='available'||(room.book_from&&r.starts_at<room.book_from)||(room.book_until&&r.ends_at>room.book_until)||new Date(r.ends_at)<=new Date()))throw conflict('Cette chambre ou ce créneau n’est plus réservable.');
   if(etat==='completed'&&new Date(r.ends_at)>new Date())throw conflict('Le séjour n’est pas encore terminé.');
   await db.query('UPDATE hotel_room_schedule SET state=$2,reason=$3,updated_at=now() WHERE id=$1',[id,etat,texte(d.reason,1000)]);
   await trace(db,a,v.id,'hotel.reservation_decision',id,'État de réservation mis à jour.');return {data:{id,state:etat}};});}catch(e){if(e.code==='23P01')throw conflict('Un autre séjour ou blocage occupe ce créneau.','HOTEL_OVERLAP');throw e;}});
 app.post(prefix+'/blocks',async c=>{const {v,a}=await lieu(c,'hotel.reservations'),d=c.body||{},room=identifiant(d.roomId),[debut,fin]=periode(d,{futur:true});
  try{return await withTransaction(pool,async db=>{if(!(await db.query('SELECT 1 FROM hotel_rooms WHERE id=$1 AND venue_id=$2 AND archived_at IS NULL FOR UPDATE',[room,v.id])).rowCount)throw notFound('Chambre introuvable.');
   const {rows:[r]}=await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,reason) VALUES($1,$2,$3,'block','confirmed',$4,$5,$6) RETURNING id`,[v.id,room,reference(),debut,fin,texte(d.reason,1000,true)]);await trace(db,a,v.id,'hotel.room_blocked',r.id,'Créneau de chambre bloqué.');return {status:201,data:r};});}catch(e){if(e.code==='23P01')throw conflict('Un autre séjour ou blocage occupe ce créneau.','HOTEL_OVERLAP');throw e;}});

 app.get(prefix+'/dashboard',async c=>{const {v}=await lieu(c,'hotel.reservations');
  const {rows:[r]}=await pool.query(`WITH jour AS(SELECT (now() AT TIME ZONE $2)::date AS d),
  compte AS(SELECT count(*)::int AS rooms,count(*) FILTER(WHERE state='occupied')::int AS occupied,count(*) FILTER(WHERE state='cleaning')::int AS cleaning,count(*) FILTER(WHERE state='unavailable')::int AS unavailable,
  count(*) FILTER(WHERE state='available' AND (book_from IS NULL OR book_from<=now()) AND (book_until IS NULL OR book_until>now()) AND NOT EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.state='confirmed' AND s.starts_at<=now() AND s.ends_at>now()))::int AS available,
  count(*) FILTER(WHERE EXISTS(SELECT 1 FROM hotel_room_schedule s WHERE s.room_id=r.id AND s.kind<>'block' AND s.state='confirmed' AND s.starts_at<=now() AND s.ends_at>now()) AND r.state='available')::int AS reserved
  FROM hotel_rooms r WHERE venue_id=$1 AND archived_at IS NULL),
  sejours AS(SELECT count(*) FILTER(WHERE state='pending' AND ends_at>now())::int AS pending,count(*) FILTER(WHERE state='confirmed' AND ends_at>now())::int AS confirmed,
  count(*) FILTER(WHERE state IN ('confirmed','completed') AND (starts_at AT TIME ZONE $2)::date=jour.d)::int AS arrivals,
  count(*) FILTER(WHERE state IN ('confirmed','completed') AND (ends_at AT TIME ZONE $2)::date=jour.d)::int AS departures,
  COALESCE(sum(amount_xof) FILTER(WHERE state='completed'),0)::bigint AS completed_amount_xof FROM hotel_room_schedule CROSS JOIN jour WHERE venue_id=$1 AND kind<>'block')
  SELECT compte.*,sejours.*,h.check_in,h.check_out,(SELECT COALESCE(sum(cr.amount_xof),0)::bigint FROM hotel_receipts cr JOIN hotel_room_schedule s ON s.id=cr.reservation_id WHERE s.venue_id=$1) AS paid_xof FROM compte CROSS JOIN sejours CROSS JOIN hotel_activities h WHERE h.venue_id=$1`,[v.id,v.timezone]);
  if(!v.is_owner)delete r.paid_xof;
  return {data:{...r,timezone:v.timezone,roomsList:(await pool.query('SELECT id,name FROM hotel_rooms WHERE venue_id=$1 AND archived_at IS NULL ORDER BY name',[v.id])).rows}};});
 app.post(prefix+'/reservations/:id/receipt',async c=>{const {v,a}=await lieu(c,'hotel.reservations');if(!v.is_owner)throw forbidden('Seul le propriétaire peut enregistrer un encaissement hôtelier.');const id=identifiant(c.params.id),montant=entier(c.body?.amountXof,1,100000000);
  return withTransaction(pool,async db=>{const {rows:[s]}=await db.query('SELECT amount_xof,state,kind FROM hotel_room_schedule WHERE id=$1 AND venue_id=$2 FOR UPDATE',[id,v.id]);
   if(!s)throw notFound();if(s.kind==='block'||!['confirmed','completed'].includes(s.state)||montant!==s.amount_xof)throw badRequest('Enregistrez uniquement le montant intégral d’un séjour confirmé ou terminé.');
   const {rows:[r]}=await db.query('INSERT INTO hotel_receipts(reservation_id,actor_id,amount_xof) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[id,a.userId,montant]);if(!r)throw conflict('Cet encaissement est déjà enregistré.');
   await trace(db,a,v.id,'hotel.receipt_recorded',id,'Encaissement hôtelier enregistré.');return {status:201,data:r};});});
 app.put(prefix+'/settings',async c=>{const {v,a}=await lieu(c,'hotel.reservations');if(!v.is_owner)throw forbidden();const d=c.body||{};
  if(![d.checkIn,d.checkOut].every(t=>typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)))throw badRequest('Indiquez les heures au format HH:MM.');
  return withTransaction(pool,async db=>{await db.query('UPDATE hotel_activities SET check_in=$2,check_out=$3 WHERE venue_id=$1',[v.id,d.checkIn,d.checkOut]);await trace(db,a,v.id,'hotel.settings_updated',v.id,'Heures d’arrivée et de départ modifiées.');return {data:{checkIn:d.checkIn,checkOut:d.checkOut}};});});

}
module.exports={registerHotelRoutes};
