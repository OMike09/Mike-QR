'use strict';
const {createHash,randomInt}=require('node:crypto');
const {badRequest,conflict,forbidden,notFound,unauthorized}=require('../http/http');
const {withTransaction}=require('../db/pool');
const scope=require('../modules/admin/merchant-scope');
const {modeRecette}=require('../modules/countries/service');
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const browser=require('../modules/client/tracking-browser');
const giftCode=/^(?:[A-Z0-9]{6}|KDO-[A-F0-9]{32})$/;
const states=['enabled','hidden','blocked','disabled'];
const day=/^\d{4}-\d{2}-\d{2}$/;
const models=['classique','ticket','confettis'],colors=['or','emeraude','ocean','rubis','violet'];
const appearance=r=>({model:r?.card_model||'classique',color:r?.card_color||'or'});
function validDay(v){if(typeof v!=='string'||!day.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v;}
function hash(v){return createHash('sha256').update(v).digest('hex');}
function campaignInput(d,kind){
 const fallback=[{name:d.title,units:d.prizeStock}];
 const input=d.prizes??fallback;
 if(!Array.isArray(input)||!input.length||input.length>12)throw badRequest('Indiquez de 1 à 12 cadeaux.');
 const catalog=input.map(x=>({name:typeof x?.name==='string'?x.name.trim().replace(/^(?:une?|des)\s+/iu,'').trim():'',units:x?.units}));
 const stock=catalog.reduce((n,x)=>n+(Number.isInteger(x.units)?x.units:0),0),empty=d.emptyCards,chance=100;
 const title=catalog.length===1?catalog[0].name:'Plusieurs cadeaux';
 const tables=Array.isArray(d.tables)?[...new Set(d.tables)]:[],fixed=d.fixedDay||null;
 if(catalog.some(x=>x.name.length<2||x.name.length>120||!Number.isInteger(x.units)||x.units<1)||new Set(catalog.map(x=>x.name.toLowerCase())).size!==catalog.length||stock<1||stock>1000||!Number.isInteger(empty)||empty<0||empty>1000000||!['rank','random'].includes(d.strategy)||!(kind==='hotel'?['all','directory']:['all','tables','public']).includes(d.target))throw badRequest('Vérifiez les noms distincts et les quantités réservées aux cadeaux.');
 let ranks=[], allocations=[];
 if(d.strategy==='rank'){
  const pairs=d.rankPrizes;
  if(!Array.isArray(pairs)||!pairs.length||pairs.length>stock||pairs.some(x=>!x||!Number.isInteger(x.rank)||x.rank<1||!Number.isInteger(x.units)||x.units<1||x.units>stock||!Number.isInteger(x.prize??0)||(x.prize??0)<0||(x.prize??0)>=catalog.length))throw badRequest('Indiquez un rang, un cadeau et une quantité valides.');
  const byRank=new Map(),remaining=catalog.map(x=>x.units);
  for(const pair of pairs){const k=pair.prize??0,arr=byRank.get(pair.rank)||Array(catalog.length).fill(0);if(arr[k])throw badRequest('Un cadeau ne doit apparaître qu’une fois par rang.');arr[k]=pair.units;remaining[k]-=pair.units;byRank.set(pair.rank,arr);}
  ranks=[...byRank.keys()].sort((a,b)=>a-b);
  if(remaining.some(n=>n!==0)||ranks.at(-1)>ranks.length+empty)throw badRequest('Répartissez tout le stock de chaque cadeau et placez les rangs dans le lot.');
  allocations=ranks.map(r=>byRank.get(r));
 }else{
  if(!['auto','fixed'].includes(d.winnersMode)||d.winnersMode==='fixed'&&(!Number.isInteger(d.winners)||d.winners<1||d.winners>stock))throw badRequest('Choisissez un nombre de gagnants entre 1 et le stock réservé aux cadeaux, ou laissez le système décider.');
  const n=d.winnersMode==='auto'?randomInt(1,stock+1):d.winners;
  const all=catalog.flatMap((x,k)=>Array(x.units).fill(k));
  for(let i=all.length-1;i>0;i--){const j=randomInt(i+1);[all[i],all[j]]=[all[j],all[i]];}
  allocations=Array.from({length:n},()=>Array(catalog.length).fill(0));
  all.forEach((k,i)=>{allocations[i<n?i:randomInt(n)][k]++;});
 }
 const units=allocations.map(a=>a.reduce((x,y)=>x+y,0)),labels=allocations.map(a=>a.flatMap((n,k)=>n?[n+' '+catalog[k].name]:[]).join(' + '));
 if(d.target==='tables'&&(!tables.length||tables.length>300||tables.some(id=>typeof id!=='string'||!uuid.test(id))))throw badRequest('Choisissez au moins une table du lieu.');
 if(fixed&&(!validDay(fixed)||kind!=='hotel'))throw badRequest('Date du bon invalide.');
 const start=d.periodStart||null,end=d.periodEnd||null;if(!validDay(start)||!validDay(end)||start<'1900-01-01'||end<start)throw badRequest('Indiquez une date de début et une date de fin valide.');
 return {title,quantity:units.length,chance,ranks,tables:d.target==='tables'?tables:[],fixed,target:d.target,strategy:d.strategy,start,end,empty,stock,units,labels,catalog};
}
function registerGifts(app,{pool,venues}){
 const root='/api/gifts';
 const admin=a=>a.isPlatformAdmin||Boolean(scope.manager(a)&&a.can('settings.general'));
 function actor(c){c.res.setHeader('Cache-Control','no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword)throw forbidden();return a;}
 function idOf(c){const id=c.params.venueId;if(!uuid.test(id||''))throw notFound();return id;}
 const types=['maquis','bar','restaurant','plein_air','hotel'];
 async function venue(a,id){const v=await venues.venueAccess(a,id);if(!v||v.status!=='active'||!types.includes(v.venue_type))throw notFound('Établissement introuvable.');return v;}
 const canManage=v=>v.is_owner||v.is_merchant_member||v.member_role==='venue_manager';
 const canVerify=(a,v)=>canManage(v)||Boolean(v.member_role&&(v.member_permissions?.['payments.record']===true||v.member_permissions?.['hotel.reservations']===true||a.can('payments.record')));
 async function policy(db,id,lock=false){return (await db.query('SELECT mode FROM venue_gift_controls WHERE venue_id=$1'+(lock?' FOR SHARE':''),[id])).rows[0]?.mode||'disabled';}
 async function audit(db,a,id,action,key,msg){await db.query(`INSERT INTO audit_log(actor_id,actor_label,venue_id,action,entity_type,entity_id,summary) VALUES($1,$2,$3,$4,'gift',$5,$6)`,[a.userId,a.displayName||'',id,action,key,msg]);}
 app.get(root+'/venues',async c=>{const a=actor(c),control=admin(a);const items=await venues.listVenues(a);const rows=[];for(const item of items){if(item.status!=='active'||!types.includes(item.venue_type))continue;const v=await venues.venueAccess(a,item.id);if(!v)continue;const mode=await policy(pool,item.id),manage=canManage(v),verify=canVerify(a,v);if(control||(mode==='enabled'&&(manage||verify))||(mode==='hidden'&&(manage||verify)))rows.push({id:item.id,name:item.name,city:item.city,kind:item.venue_type==='hotel'?'hotel':'order',mode,control,manage:manage&&mode==='enabled',verify:verify&&['enabled','hidden'].includes(mode)});}return {data:rows};});
 app.put(root+'/venues/:venueId/control',async c=>{const a=actor(c),id=idOf(c),mode=c.body?.mode;if(!admin(a))throw forbidden('Réglage réservé au PDG ou à un gestionnaire autorisé.');await venue(a,id);if(!states.includes(mode))throw badRequest('État invalide.');return withTransaction(pool,async db=>{await db.query(`INSERT INTO venue_gift_controls(venue_id,mode) VALUES($1,$2) ON CONFLICT(venue_id) DO UPDATE SET mode=EXCLUDED.mode`,[id,mode]);if(mode==='disabled')await db.query('UPDATE gift_campaigns SET active=false WHERE venue_id=$1 AND active',[id]);await audit(db,a,id,'gift.control',id,'Module cadeaux : '+mode);return {data:{mode}};});});
 app.get(root+'/venues/:venueId',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id),mode=await policy(pool,id),manage=canManage(v)&&mode==='enabled',verify=canVerify(a,v)&&['enabled','hidden'].includes(mode),kind=v.venue_type==='hotel'?'hotel':'order';if(!admin(a)&&!manage&&!verify)throw forbidden('Gestion de Cadeau indisponible.');const {rows:[campaign]}=await pool.query('SELECT id,title,target,quantity,empty_cards,prize_stock,prize_catalog,(SELECT COALESCE(sum(d.prize_units),0) FROM gift_draws d WHERE d.campaign_id=gift_campaigns.id) AS prize_used,awarded,paid_rank,strategy,fixed_day::text,gift_gallery_id,period_start::text,period_end::text,gift_campaign_phase(period_start,period_end,(SELECT timezone FROM venues WHERE id=$1),now()) AS phase FROM gift_campaigns WHERE venue_id=$1 AND active',[id]);const tables=manage&&kind==='order'?(await pool.query('SELECT id,label,number FROM service_points WHERE venue_id=$1 AND is_active AND deleted_at IS NULL ORDER BY number,label LIMIT 300',[id])).rows:[];return {data:{mode,manage,verify,style:mode==='enabled'&&verify,appearance:appearance((await pool.query('SELECT card_model,card_color FROM venue_gift_controls WHERE venue_id=$1',[id])).rows[0]),control:admin(a),galleryAdmin:a.isPlatformAdmin===true,kind,campaign:campaign||null,tables}};});
 function imageEligibility(alias){return `e.state='published' AND (${alias}::boolean=false OR (v.country_code IS NOT NULL AND e.country_code=v.country_code))`;}
 function requireGalleryAdmin(c){const a=actor(c);if(!a.isPlatformAdmin)throw forbidden('Cadeau Galerie est gérée par le PDG.');return a;}
 async function selectedImage(db,entry){
  if(entry==null||entry==='')return null;
  if(typeof entry!=='string'||!uuid.test(entry))throw badRequest('Image Cadeau Galerie invalide.');
  if(!(await db.query('SELECT id FROM gift_gallery_items WHERE id=$1 AND published FOR SHARE',[entry])).rows.length)throw notFound('Image indisponible dans Cadeau Galerie.');return entry;
 }
 async function listGiftImages(q,administration=false){
  const {rows}=await pool.query(`SELECT id,name,published FROM gift_gallery_items WHERE ($1::boolean OR published) AND ($2='' OR strpos(lower(name),lower($2))>0) ORDER BY published DESC,lower(name),id LIMIT 60`,[administration,q]);return rows;
 }
 app.get(root+'/gallery-admin',async c=>{requireGalleryAdmin(c);return {data:(await listGiftImages((c.query.get('q')||'').trim().slice(0,100),true)).map(x=>({...x,imageUrl:root+'/gallery-admin/'+x.id}))};});
 app.get(root+'/gallery-admin/:entryId',async c=>{
  requireGalleryAdmin(c);const id=c.params.entryId;if(!uuid.test(id||''))throw notFound();
  const {rows:[r]}=await pool.query('SELECT image,mime FROM gift_gallery_items WHERE id=$1',[id]);if(!r)throw notFound();return {raw:r.image,contentType:r.mime};
 });
 app.post(root+'/gallery-admin',async c=>{
  const a=requireGalleryAdmin(c),name=typeof c.body?.name==='string'?c.body.name.trim().replace(/\s+/g,' '):'';
  if(name.length<2||name.length>120)throw badRequest('Indiquez un nom de cadeau entre 2 et 120 caractères.');
  const image=require('../modules/media/service').createMediaService({pool}).decoder(c.body?.image);
  if(image.width>4096||image.height>4096)throw badRequest('L’image est trop grande. Choisissez une photo plus petite.');
  try{const {rows:[r]}=await pool.query(`INSERT INTO gift_gallery_items(name,image,mime,checksum,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id,name,published`,[name,image.buffer,image.mime,hash(image.buffer),a.userId]);return {status:201,data:{...r,imageUrl:root+'/gallery-admin/'+r.id}};}
  catch(e){if(e.code==='23505')throw conflict('Ce nom ou cette image est déjà publié dans Cadeau Galerie.');throw e;}
 });
 app.put(root+'/gallery-admin/:entryId',async c=>{
  requireGalleryAdmin(c);const id=c.params.entryId,p=c.body?.published;if(!uuid.test(id||''))throw notFound();if(typeof p!=='boolean')throw badRequest('État de publication invalide.');
  try{const {rows:[r]}=await pool.query('UPDATE gift_gallery_items SET published=$2 WHERE id=$1 RETURNING id,name,published',[id,p]);if(!r)throw notFound();return {data:r};}
  catch(e){if(e.code==='23505')throw conflict('Un autre visuel du même nom ou identique est déjà publié.');throw e;}
 });
 app.get(root+'/venues/:venueId/gallery',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id);if(!canManage(v)||await policy(pool,id)!=='enabled')throw forbidden();const q=(c.query.get('q')||'').trim().slice(0,100);return {data:(await listGiftImages(q)).map(x=>({...x,imageUrl:root+'/venues/'+id+'/gallery/'+x.id}))};});
 app.get(root+'/venues/:venueId/gallery/:entryId',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id);if(!canManage(v)||await policy(pool,id)!=='enabled')throw forbidden();const entry=c.params.entryId;if(!uuid.test(entry||''))throw notFound();const {rows:[r]}=await pool.query('SELECT image,mime FROM gift_gallery_items WHERE id=$1 AND (published OR EXISTS(SELECT 1 FROM gift_campaigns c WHERE c.gift_gallery_id=$1 AND c.venue_id=$2 AND c.active))',[entry,id]);if(!r)throw notFound();return {raw:r.image,contentType:r.mime};});
 app.put(root+'/venues/:venueId/campaign/image',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id);if(!canManage(v))throw forbidden();return withTransaction(pool,async db=>{if(await policy(db,id,true)!=='enabled')throw forbidden();const entry=await selectedImage(db,c.body?.entryId);const {rows:[r]}=await db.query('UPDATE gift_campaigns SET gift_gallery_id=$2,gallery_entry_id=NULL WHERE venue_id=$1 AND active RETURNING id',[id,entry]);if(!r)throw conflict('Publiez d’abord une campagne.');await audit(db,a,id,'gift.image',r.id,'Image Cadeau Galerie du cadeau mise à jour.');return {data:{entryId:entry}};});});
 app.get(root+'/venues/:venueId/history',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id),mode=await policy(pool,id);if(!admin(a)&&!(canVerify(a,v)&&['enabled','hidden'].includes(mode)))throw forbidden();
  const page=Number(c.query.get('page')||1);if(!Number.isInteger(page)||page<1||page>1000)throw badRequest('Page invalide.');const filter=c.query.get('state')||'all';if(!['all','waiting','revealed','redeemed'].includes(filter))throw badRequest('Filtre invalide.');
  const {rows}=await pool.query(`SELECT d.paid_rank,d.created_at,d.revealed_at,d.redeemed_at,d.scheduled_day::text,COALESCE(d.prize_label,CASE WHEN d.prize_units IS NULL THEN g.title ELSE d.prize_units::text || ' ' || g.title END) AS title,g.kind,g.fixed_day::text,COALESCE(o.reference,s.reference) AS reference,CASE WHEN d.revealed_at IS NOT NULL THEN d.code END AS code FROM gift_draws d JOIN gift_campaigns g ON g.id=d.campaign_id LEFT JOIN orders o ON o.id=d.order_id LEFT JOIN hotel_room_schedule s ON s.id=d.stay_id WHERE d.venue_id=$1 AND d.code IS NOT NULL AND ($2='all' OR $2='waiting' AND d.revealed_at IS NULL OR $2='revealed' AND d.revealed_at IS NOT NULL AND d.redeemed_at IS NULL OR $2='redeemed' AND d.redeemed_at IS NOT NULL) ORDER BY d.created_at DESC,d.id DESC LIMIT 26 OFFSET $3`,[id,filter,(page-1)*25]);return {data:{rows:rows.slice(0,25),next:rows.length>25}};});
 app.put(root+'/venues/:venueId/appearance',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id),{model,color}=c.body||{};
  if(!canVerify(a,v))throw forbidden('Présentation réservée au personnel autorisé du lieu.');
  if(!models.includes(model)||!colors.includes(color))throw badRequest('Choisissez un modèle et une couleur proposés.');
  return withTransaction(pool,async db=>{const {rows:[r]}=await db.query(`UPDATE venue_gift_controls SET card_model=$2,card_color=$3 WHERE venue_id=$1 AND mode='enabled' RETURNING card_model,card_color`,[id,model,color]);
   if(!r)throw forbidden('La Gestion de Cadeau n’est pas active pour cet établissement.');await audit(db,a,id,'gift.appearance',id,'Présentation des cartes cadeau modifiée : '+model+' / '+color);return {data:appearance(r)};
  });
 });
 app.post(root+'/venues/:venueId/campaign',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id);if(!canManage(v))throw forbidden('Réglage réservé au marchand ou au gérant du lieu.');const kind=v.venue_type==='hotel'?'hotel':'order',d=campaignInput(c.body||{},kind);return withTransaction(pool,async db=>{if(await policy(db,id,true)!=='enabled')throw forbidden('Gestion de Cadeau non activée.');await db.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[id]);
  if(d.tables.length&&(await db.query('SELECT id FROM service_points WHERE venue_id=$1 AND id=ANY($2::uuid[]) AND is_active AND deleted_at IS NULL',[id,d.tables])).rows.length!==d.tables.length)throw badRequest('Une table n’appartient pas à ce lieu ou est inactive.');
  if(d.fixed&&!(await db.query('SELECT $1::date>=timezone($2,now())::date AS valid',[d.fixed,v.timezone])).rows[0].valid)throw badRequest('La date du bon doit être aujourd’hui ou ultérieure.');
  if(d.start&&(await db.query("SELECT gift_campaign_phase(NULL,$1,(SELECT timezone FROM venues WHERE id=$2),now())='ended' AS passe",[d.start,id])).rows[0].passe)throw badRequest('La période doit commencer aujourd’hui ou plus tard.');
  const galleryEntry=await selectedImage(db,c.body?.entryId);
  await db.query('UPDATE gift_campaigns SET active=false WHERE venue_id=$1 AND kind=$2 AND active',[id,kind]);const {rows:[r]}=await db.query(`INSERT INTO gift_campaigns(venue_id,kind,title,target,table_ids,strategy,ranks,chance,quantity,fixed_day,created_by,gift_gallery_id,period_start,period_end,empty_cards,prize_stock,prize_units,prize_labels,prize_catalog) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,[id,kind,d.title,d.target,d.tables,d.strategy,d.ranks,d.chance,d.quantity,d.fixed,a.userId,galleryEntry,d.start,d.end,d.empty,d.stock,d.units,d.labels,JSON.stringify(d.catalog)]);await audit(db,a,id,'gift.campaign_started',r.id,'Campagne cadeaux publiée.');return {status:201,data:r};});});
 app.post(root+'/venues/:venueId/campaign/stop',async c=>{const a=actor(c),id=idOf(c),v=await venue(a,id);if(!canManage(v))throw forbidden();return withTransaction(pool,async db=>{if(await policy(db,id,true)!=='enabled')throw forbidden();await db.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[id]);await db.query('UPDATE gift_campaigns SET active=false WHERE venue_id=$1 AND active',[id]);await audit(db,a,id,'gift.campaign_stopped',id,'Campagne arrêtée ; les gains existants sont conservés.');return {data:{ok:true}};});});
 const eligible=`CASE WHEN d.order_id IS NOT NULL THEN gift_order_paid(d.order_id) ELSE gift_hotel_paid(d.stay_id) END`;
 function payload(r){return {state:r.redeemed_at?'redeemed':r.revealed_at?(r.code?'won':'lost'):'ready',...(r.revealed_at&&r.code?{title:r.title,code:r.code,fixedDay:r.fixed_day,scheduledDay:r.scheduled_day,kind:r.kind,...((r.gift_gallery_id||r.gallery_entry_id)?{imageUrl:'/api/public/gifts/image/'+(r.gift_gallery_id||r.gallery_entry_id)}:{})}: {})};}
 async function publicCard(c,reveal){c.res.setHeader('Cache-Control','no-store');const d=c.body||{},token=d.token,kind=d.kind;await require('../modules/client/short-code-rate').guard(pool,c.ip,token);if(typeof token!=='string'||!(kind==='order'?/^(?:[A-Za-z0-9_-]{43}|[A-F0-9]{20}|[A-Z0-9]{6})$/.test(token):kind==='hotel'&&/^[A-Za-z0-9_-]{32}$/.test(token)))throw notFound('Suivi introuvable.');return withTransaction(pool,async db=>{
  const source=kind==='order'?`JOIN order_tracking_tokens t ON t.order_id=d.order_id AND t.revoked_at IS NULL`:`JOIN hotel_room_schedule t ON t.id=d.stay_id`,condition=kind==='order'?`COALESCE((SELECT a.token_hash FROM order_tracking_replay_tokens a WHERE a.order_id=t.order_id AND a.token_hash=$1),t.token_hash)`:'t.status_token_hash';
  const {rows:[r]}=await db.query(`SELECT d.id,d.code,d.revealed_at,d.redeemed_at,d.scheduled_day::text,COALESCE(d.prize_label,CASE WHEN d.prize_units IS NULL THEN g.title ELSE d.prize_units::text || ' ' || g.title END) AS title,g.fixed_day::text,g.kind,d.gallery_entry_id,d.gift_gallery_id,vc.card_model,vc.card_color FROM gift_draws d JOIN gift_campaigns g ON g.id=d.campaign_id JOIN venue_gift_controls vc ON vc.venue_id=d.venue_id JOIN venues v ON v.id=d.venue_id ${source} WHERE ${condition}=$1 ${kind==='order'&&browser.short(token)?'AND t.browser_hash=$2':''} AND vc.mode IN ('enabled','hidden') AND v.status='active' AND v.deleted_at IS NULL AND (${eligible}) ${reveal?'FOR UPDATE OF d':''}`,kind==='order'&&browser.short(token)?[hash(token),browser.proof(c,token)]:[hash(token)]);
  if(!r)return {data:{state:'none'}};if(reveal&&!r.revealed_at){await db.query('UPDATE gift_draws SET revealed_at=now() WHERE id=$1',[r.id]);r.revealed_at=true;}return {data:{...payload(r),appearance:appearance(r)}};
 });}
 app.get('/api/public/gifts/image/:entryId',async c=>{const id=c.params.entryId;if(!uuid.test(id||''))throw notFound();c.res.setHeader('Cache-Control','no-store');const {rows:[nouvelle]}=await pool.query(`SELECT e.image,e.mime FROM gift_gallery_items e WHERE e.id=$1 AND EXISTS(SELECT 1 FROM gift_draws d JOIN venues v ON v.id=d.venue_id JOIN venue_gift_controls vc ON vc.venue_id=v.id WHERE d.gift_gallery_id=e.id AND d.code IS NOT NULL AND d.revealed_at IS NOT NULL AND vc.mode IN ('enabled','hidden') AND v.status='active' AND v.deleted_at IS NULL)`,[id]);if(nouvelle)return {raw:nouvelle.image,contentType:nouvelle.mime};const {rows:[r]}=await pool.query(`SELECT b.image FROM qr_gallery_entries e JOIN qr_gallery_blobs b ON b.id=e.blob_id WHERE e.id=$1 AND e.state='published' AND EXISTS(SELECT 1 FROM gift_draws d JOIN venues v ON v.id=d.venue_id JOIN venue_gift_controls vc ON vc.venue_id=v.id WHERE d.gallery_entry_id=e.id AND d.revealed_at IS NOT NULL AND vc.mode IN ('enabled','hidden') AND v.status='active' AND v.deleted_at IS NULL AND (${imageEligibility('$2')}))`,[id,modeRecette()]);if(!r)throw notFound();return {raw:r.image,contentType:'image/webp'};});
 app.post('/api/public/gifts/status',c=>publicCard(c,false));app.post('/api/public/gifts/reveal',c=>publicCard(c,true));
 async function verifyCode(c,redeem){const a=actor(c),id=idOf(c),v=await venue(a,id),code=typeof c.body?.code==='string'?c.body.code.trim().toUpperCase():'';if(!canVerify(a,v))throw forbidden('Validation réservée au personnel autorisé du lieu.');if(!giftCode.test(code))throw badRequest('Code cadeau invalide.');return withTransaction(pool,async db=>{if(!['enabled','hidden'].includes(await policy(db,id,true)))throw forbidden('Gestion de Cadeau bloquée ou retirée.');const {rows:[r]}=await db.query(`SELECT d.id,d.code,d.revealed_at,d.redeemed_at,d.scheduled_day::text,COALESCE(d.prize_label,CASE WHEN d.prize_units IS NULL THEN g.title ELSE d.prize_units::text || ' ' || g.title END) AS title,g.fixed_day::text,g.kind,COALESCE(o.reference,s.reference) AS reference,(${eligible}) AS paid FROM gift_draws d JOIN gift_campaigns g ON g.id=d.campaign_id LEFT JOIN orders o ON o.id=d.order_id LEFT JOIN hotel_room_schedule s ON s.id=d.stay_id WHERE d.venue_id=$1 AND d.code=$2 AND d.revealed_at IS NOT NULL FOR UPDATE OF d`,[id,code]);if(!r)throw notFound('Code introuvable pour cet établissement.');if(!r.paid)throw conflict('Le paiement associé n’est plus confirmé.');if(redeem){if(r.redeemed_at)throw conflict('Ce cadeau a déjà été validé.');let when=null;if(r.kind==='hotel'){when=r.fixed_day??c.body?.scheduledDay;if(!validDay(when)||!(await db.query('SELECT CASE WHEN $3::boolean THEN $1::date=timezone($2,now())::date ELSE $1::date>=timezone($2,now())::date END AS valid',[when,v.timezone,Boolean(r.fixed_day)])).rows[0].valid)throw badRequest(r.fixed_day?'Ce bon ne peut être validé qu’à la date imposée.':'Confirmez une date de séjour valide, aujourd’hui ou ultérieure.');}await db.query('UPDATE gift_draws SET redeemed_at=now(),redeemed_by=$2,scheduled_day=$3 WHERE id=$1',[r.id,a.userId,when]);r.redeemed_at=true;r.scheduled_day=when;await audit(db,a,id,'gift.redeemed',r.id,'Cadeau validé par le personnel.');}return {data:{...payload(r),reference:r.reference}};});}
 app.post(root+'/venues/:venueId/verify',c=>verifyCode(c,false));app.post(root+'/venues/:venueId/redeem',c=>verifyCode(c,true));
}
module.exports={registerGifts,campaignInput};
