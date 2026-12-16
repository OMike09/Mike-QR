'use strict';
const {createHash}=require('node:crypto');
const {withTransaction}=require('../db/pool');
const {badRequest,conflict,forbidden,unauthorized,notFound}=require('../http/http');
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const {modeRecette,paysObligatoire}=require('../modules/countries/service');
function registerQrGallery(app,{pool,workspace}){
 const path='/api/qr-gallery';
 function actor(c,admin=false){c.res.setHeader('Cache-Control','no-store');const a=c.auth?.access;if(!a)throw unauthorized();if(a.mustChangePassword||admin&&!a.isPlatformAdmin)throw forbidden();return a;}
 function metadata(b){const name=typeof b.name==='string'?b.name.trim():'',category=typeof b.category==='string'?b.category.trim():'';if(name.length<2||name.length>120||category.length<2||category.length>80)throw badRequest('Nom et catégorie obligatoires.');return {name,category};}
 async function image(b){if(!b.image)return null;if(typeof b.image!=='string'||b.image.length>4000000||!/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(b.image))throw badRequest('Image PNG, JPEG ou WebP attendue.');try{const input=Buffer.from(b.image.split(',')[1],'base64'),sharp=require('sharp');let img=sharp(input,{limitInputPixels:24000000,animated:false}).rotate();if(b.crop){const {left,top,width,height}=b.crop;if(![left,top,width,height].every(Number.isSafeInteger)||left<0||top<0||width<1||height<1)throw Error('crop');img=img.extract({left,top,width,height});}if(typeof b.brightness==='number'&&b.brightness>=.6&&b.brightness<=1.5)img=img.modulate({brightness:b.brightness});if(b.sharpen===true)img=img.sharpen();return await img.resize({width:1000,height:1000,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();}catch{throw badRequest('Image illisible ou cadrage invalide.');}}
 async function store(db,bytes){if(!bytes)return null;const sum=createHash('sha256').update(bytes).digest('hex');await db.query('INSERT INTO qr_gallery_blobs(fingerprint,image) VALUES($1,$2) ON CONFLICT(fingerprint) DO NOTHING',[sum,bytes]);return (await db.query('SELECT id FROM qr_gallery_blobs WHERE fingerprint=$1',[sum])).rows[0].id;}
 async function paysSession(a){
  if(!a.roles.some(r=>['merchant','platform_manager'].includes(r)))return null;
  const {rows:[p]}=await pool.query(`SELECT u.country_code FROM users u JOIN platform_countries p ON p.code=u.country_code AND p.is_active WHERE u.id=$1 AND u.deleted_at IS NULL AND u.status IN ('active','activated')`,[a.userId]);return p?.country_code||null;
 }
 app.get(path,async c=>{
  const a=actor(c),q=(c.query.get('q')||'').trim().slice(0,120),cat=(c.query.get('category')||'').trim().slice(0,80);
  if(!modeRecette()){const {rows}=await pool.query(`SELECT id,name,category,'/api/qr-gallery/image/'||blob_id AS "imageUrl" FROM qr_gallery_entries WHERE state='published' AND ($1='' OR strpos(lower(name),lower($1))>0) AND ($2='' OR lower(category)=lower($2)) ORDER BY category,name,id LIMIT 100`,[q,cat]);return {data:rows};}
  const country=a.isPlatformAdmin?(c.query.get('country')?(await paysObligatoire(pool,c.query.get('country'))).code:null):await paysSession(a);
  if(!a.isPlatformAdmin&&!country)return {data:[]};
  return {data:(await pool.query(`SELECT id,name,category,brand_name AS brand,country_code AS "countryCode",'/api/qr-gallery/catalogue-image/'||id AS "imageUrl" FROM qr_gallery_entries WHERE state='published' AND country_code IS NOT NULL AND ($3::text IS NULL OR country_code=$3) AND ($1='' OR strpos(lower(name||' '||brand_name||' '||category),lower($1))>0) AND ($2='' OR lower(category)=lower($2)) ORDER BY category,name,id LIMIT 100`,[q,cat,country])).rows};
 });
 app.get(path+'/catalogue-image/:id',async c=>{
  if(!modeRecette()||!uuid(c.params.id))throw notFound();const a=actor(c),country=a.isPlatformAdmin?null:await paysSession(a);if(!a.isPlatformAdmin&&!country)throw notFound();
  const {rows:[r]}=await pool.query(`SELECT b.image FROM qr_gallery_entries e JOIN qr_gallery_blobs b ON b.id=e.blob_id WHERE e.id=$1 AND e.state='published' AND e.country_code IS NOT NULL AND ($2::text IS NULL OR e.country_code=$2)`,[c.params.id,country]);
  if(!r)throw notFound();return {raw:r.image,contentType:'image/webp'};
 });
 app.get(path+'/image/:id',async c=>{
  const id=c.params.id;if(!uuid(id))throw notFound();const {rows:[r]}=await pool.query(`SELECT b.image FROM qr_gallery_blobs b WHERE b.id=$1 AND b.published_at IS NOT NULL ${modeRecette()?`AND EXISTS(SELECT 1 FROM products p JOIN venues v ON v.id=p.venue_id JOIN users u ON u.id=v.owner_id WHERE p.image_url='/api/qr-gallery/image/'||b.id AND p.deleted_at IS NULL AND p.is_available AND v.deleted_at IS NULL AND v.status='active' AND u.deleted_at IS NULL AND u.status IN ('active','activated'))`:''}`,[id]);if(!r)throw notFound();return {raw:r.image,contentType:'image/webp'};
 });
 async function verrouPays(db,pays){
   const {rowCount}=await db.query('SELECT code FROM platform_countries WHERE code=$1 AND is_active FOR UPDATE',[pays]);if(!rowCount)throw notFound('Pays indisponible.');
 }
 async function verifierDoublon(db,{pays,id,name,brand,category}){
   const {rowCount}=await db.query(`SELECT 1 FROM qr_gallery_entries WHERE country_code=$1 AND state='published' AND id IS DISTINCT FROM $2::uuid AND lower(name)=lower($3) AND lower(brand_name)=lower($4) AND lower(category)=lower($5) LIMIT 1`,[pays,id||null,name,brand,category]);
   if(rowCount)throw conflict('Une entrée équivalente existe dans ce pays.','GALLERY_DUPLICATE');
 }
 const nomNormalise=x=>x.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase().replace(/\s+/g,' ');
 async function verifierPublication(db,{pays,id,name,blob}){
   const {rows}=await db.query(`SELECT id,name,blob_id FROM qr_gallery_entries WHERE ($1::text IS NULL OR country_code=$1) AND state='published' AND id IS DISTINCT FROM $2::uuid`,[pays,id||null]);
   const conflit=rows.find(r=>nomNormalise(r.name)===nomNormalise(name)||(blob&&r.blob_id===blob));
   if(conflit)throw conflict(`Doublon : « ${conflit.name} » utilise déjà ce nom ou cette image. Modifiez ou retirez cette entrée dans la Bibliothèque officielle avant de republier.`,'GALLERY_DUPLICATE');
 }
 async function responsableGalerie(c){
   const a=actor(c);if(a.isPlatformAdmin)return {a,pays:null};
   if(!modeRecette()||!a.can('gallery.publish_country')||!a.roles.includes('platform_manager'))throw forbidden();
   const pays=await paysSession(a);if(!pays)throw forbidden();return {a,pays};
 }
 app.get(path+'/approved-names',async c=>{
  const a=actor(c),country=await paysSession(a),q=(c.query.get('q')||'').trim().slice(0,100);
  if(!country||!a.roles.includes('merchant')||q.length<2)return {data:[]};
  const {rows}=await pool.query(`SELECT DISTINCT e.name FROM product_name_country_approvals x JOIN qr_gallery_entries e ON e.id=x.gallery_entry_id WHERE x.country_code=$1 AND e.country_code='CI' AND e.state='published' AND length(e.name)<=100 AND strpos(lower(e.name),lower($2))>0 ORDER BY e.name LIMIT 20`,[country,q]);return {data:rows};
 });
 app.get(path+'/admin/name-candidates',async c=>{
  const {a,pays}=await responsableGalerie(c),country=pays||(await paysObligatoire(pool,c.query.get('country'))).code,q=(c.query.get('q')||'').trim().slice(0,100);
  if(!a.isPlatformAdmin&&c.query.get('country')&&c.query.get('country')!==country)throw forbidden();if(q.length<2)return {data:[]};
  return {data:(await pool.query(`SELECT e.id,e.name,EXISTS(SELECT 1 FROM product_name_country_approvals x WHERE x.gallery_entry_id=e.id AND x.country_code=$1) AS approved FROM qr_gallery_entries e WHERE e.country_code='CI' AND e.state='published' AND length(e.name)<=100 AND strpos(lower(e.name),lower($2))>0 ORDER BY e.name,e.id LIMIT 30`,[country,q])).rows};
 });
 app.put(path+'/admin/name-approval/:id',async c=>{
  const {a,pays}=await responsableGalerie(c),d=c.body||{},id=c.params.id;if(!uuid(id)||typeof d.approved!=='boolean')throw badRequest('Validation invalide.');
  const country=pays||(await paysObligatoire(pool,d.countryCode)).code;if(pays&&d.countryCode&&d.countryCode!==pays)throw forbidden();
  if(d.approved){const result=await pool.query(`INSERT INTO product_name_country_approvals(gallery_entry_id,country_code,approved_by) SELECT id,$2,$3 FROM qr_gallery_entries WHERE id=$1 AND country_code='CI' AND state='published' AND length(name)<=100 ON CONFLICT (gallery_entry_id,country_code) DO UPDATE SET approved_by=excluded.approved_by,approved_at=now()`,[id,country,a.userId]);if(!result.rowCount)throw notFound();}
  else await pool.query('DELETE FROM product_name_country_approvals WHERE gallery_entry_id=$1 AND country_code=$2',[id,country]);
  return {data:{approved:d.approved,countryCode:country}};
 });
 app.get(path+'/admin/context',async c=>{
   const {a,pays}=await responsableGalerie(c);
   return {data:{multi:modeRecette(),countryCode:pays,isAdmin:a.isPlatformAdmin}};
 });
 app.post(path+'/admin/country-publish',async c=>{
  if(!modeRecette())throw notFound();const a=actor(c),d=c.body||{},m=metadata(d),brand=String(d.brand||'').trim().slice(0,120);
  if(!a.isPlatformAdmin&&(!a.roles.includes('platform_manager')||!a.can('gallery.publish_country')))throw forbidden();
  const pays=(await paysObligatoire(pool,d.countryCode)).code;
  if(!a.isPlatformAdmin&&await paysSession(a)!==pays)throw forbidden('La publication est limitée à votre pays.');
  if(d.id&&!uuid(d.id))throw badRequest('Demande invalide.');
  const bytes=await image(d);if(!bytes&&!d.id)throw badRequest('Une image est nécessaire pour publier.');
  return withTransaction(pool,async db=>{
    if(!a.isPlatformAdmin){const {rowCount}=await db.query(`SELECT 1 FROM users WHERE id=$1 AND country_code=$2 AND deleted_at IS NULL AND status IN ('active','activated') FOR SHARE`,[a.userId,pays]);if(!rowCount)throw forbidden();}
    await verrouPays(db,pays);
    const ancien=d.id?(await db.query(`SELECT blob_id FROM qr_gallery_entries WHERE id=$1 AND state IN ('pending','published') AND country_code=$2 FOR UPDATE`,[d.id,pays])).rows[0]:null;
    if(d.id&&!ancien)throw notFound();const blob=bytes?await store(db,bytes):ancien.blob_id;await verifierPublication(db,{pays,id:d.id,name:m.name,blob});
    await db.query('UPDATE qr_gallery_blobs SET published_at=COALESCE(published_at,now()) WHERE id=$1',[blob]);
    const {rows:[r]}=ancien?await db.query(`UPDATE qr_gallery_entries SET name=$2,category=$3,brand_name=$4,blob_id=$5,state='published',reviewed_by=$6,reviewed_at=now() WHERE id=$1 RETURNING id`,[d.id,m.name,m.category,brand,blob,a.userId]):await db.query(`INSERT INTO qr_gallery_entries(actor_id,name,category,brand_name,country_code,blob_id,state,reviewed_by,reviewed_at) VALUES($1,$2,$3,$4,$5,$6,'published',$1,now()) RETURNING id`,[a.userId,m.name,m.category,brand,pays,blob]);
    await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,after_data) VALUES($1,$2,'qr_gallery.country_published','qr_gallery_entry',$3,'Publication galerie nationale',$4)`,[a.userId,a.displayName||'',r.id,JSON.stringify({countryCode:pays})]);
    return {status:201,data:{id:r.id,countryCode:pays}};
  });
 });
 app.post(path+'/requests',async c=>{
   const a=actor(c),v=await workspace.etablissementActif(a);if(!a.isPlatformAdmin&&!a.can('products.update')&&!a.can('products.create')&&v.owner_id!==a.userId)throw forbidden();
   const data=c.body||{},m=metadata(data),bytes=await image(data);if(!bytes)throw badRequest('Ajoutez une image.');
   return withTransaction(pool,async db=>{
     let pays=null;if(modeRecette()){
       const {rows:[r]}=await db.query(`SELECT v.country_code FROM venues v JOIN users u ON u.id=v.owner_id AND v.country_code=u.country_code JOIN platform_countries p ON p.code=v.country_code AND p.is_active WHERE v.id=$1 AND v.deleted_at IS NULL AND u.deleted_at IS NULL FOR SHARE OF v,u`,[v.id]);
       pays=r?.country_code;if(!pays)throw forbidden('Pays de l’établissement non renseigné.');
     }
     const blob=await store(db,bytes);const {rows:[r]}=await db.query(`INSERT INTO qr_gallery_entries(venue_id,actor_id,name,category,blob_id,state,country_code,brand_name) VALUES($1,$2,$3,$4,$5,'pending',$6,$7) RETURNING id`,[v.id,a.userId,m.name,m.category,blob,pays,String(data.brand||'').trim().slice(0,120)]);return {status:201,data:r};
   });
 });
 app.get(path+'/admin',async c=>{
   const {a,pays}=await responsableGalerie(c),state=c.query.get('state')||'pending';if(!['pending','published','refused','withdrawn'].includes(state))throw badRequest();
   const code=modeRecette()&&a.isPlatformAdmin&&c.query.get('country')?(await paysObligatoire(pool,c.query.get('country'))).code:pays;
   const offset=Math.max(0,Math.min(2147483647,Math.trunc(Number(c.query.get('offset'))||0)));
   return {data:(await pool.query(`SELECT e.id,e.name,e.category,e.state,e.created_at,e.reason,e.blob_id,e.country_code AS "countryCode",e.brand_name AS brand,v.name AS venue_name, ARRAY(SELECT d.name FROM qr_gallery_entries d WHERE d.id<>e.id AND d.state='published' AND ($3::boolean=false OR d.country_code IS NOT DISTINCT FROM e.country_code) AND (lower(regexp_replace(trim(d.name),'[[:space:]]+',' ','g'))=lower(regexp_replace(trim(e.name),'[[:space:]]+',' ','g')) OR (e.blob_id IS NOT NULL AND d.blob_id=e.blob_id)) ORDER BY d.name LIMIT 5) AS doublons FROM qr_gallery_entries e LEFT JOIN venues v ON v.id=e.venue_id WHERE e.state=$1 AND ($2::text IS NULL OR e.country_code=$2) ORDER BY e.created_at DESC,e.id DESC LIMIT 100 OFFSET $4`,[state,code,modeRecette(),offset])).rows};
 });
 app.get(path+'/admin/preview/:id',async c=>{
   const {a,pays}=await responsableGalerie(c);if(!uuid(c.params.id))throw notFound();
   const {rows:[r]}=await pool.query(`SELECT b.image FROM qr_gallery_blobs b WHERE b.id=$1 AND ($2::boolean OR EXISTS(SELECT 1 FROM qr_gallery_entries e WHERE e.blob_id=b.id AND e.country_code=$3))`,[c.params.id,a.isPlatformAdmin,pays]);
   if(!r)throw notFound();return {raw:r.image,contentType:'image/webp'};
 });
 app.get(path+'/admin/download/:id',async c=>{
   const {pays}=await responsableGalerie(c);if(!uuid(c.params.id))throw notFound();
   const {rows:[r]}=await pool.query(`SELECT b.image FROM qr_gallery_entries e JOIN qr_gallery_blobs b ON b.id=e.blob_id WHERE e.id=$1 AND ($2::text IS NULL OR e.country_code=$2)`,[c.params.id,pays]);
   if(!r)throw notFound();c.res.setHeader('Content-Disposition',`attachment; filename="qr-galerie-${c.params.id}.webp"`);return {raw:r.image,contentType:'image/webp'};
 });
 app.post(path+'/admin/publish',async c=>{if(modeRecette())throw badRequest('Indiquez le pays via la publication nationale.','COUNTRY_REQUIRED');const {a}=await responsableGalerie(c),b=c.body||{},m=metadata(b),bytes=await image(b);if(b.id&&!uuid(b.id))throw badRequest();return withTransaction(pool,async db=>{await db.query('SELECT pg_advisory_xact_lock(650064)');let old;if(b.id){old=(await db.query(`SELECT * FROM qr_gallery_entries WHERE id=$1 AND state IN ('pending','published') FOR UPDATE`,[b.id])).rows[0];if(!old)throw notFound();}const blob=bytes?await store(db,bytes):old?.blob_id;await verifierPublication(db,{pays:null,id:b.id,name:m.name,blob});if(!blob)throw badRequest('Une image est nécessaire pour publier.');await db.query('UPDATE qr_gallery_blobs SET published_at=COALESCE(published_at,now()) WHERE id=$1',[blob]);const x=old?await db.query(`UPDATE qr_gallery_entries SET name=$2,category=$3,blob_id=$4,state='published',reviewed_by=$5,reviewed_at=now() WHERE id=$1 RETURNING id`,[old.id,m.name,m.category,blob,a.userId]):await db.query(`INSERT INTO qr_gallery_entries(actor_id,name,category,blob_id,state,reviewed_by,reviewed_at) VALUES($1,$2,$3,$4,'published',$1,now()) RETURNING id`,[a.userId,m.name,m.category,blob]);return {data:x.rows[0]};});});
 app.post(path+'/admin/:id/move',async c=>{
   if(!modeRecette())throw notFound();const a=actor(c,true),id=c.params.id,d=c.body||{};
   if(!uuid(id)||d.confirm!==true||typeof d.reason!=='string'||d.reason.trim().length<3||d.reason.length>300)throw badRequest('Confirmez le déplacement et indiquez un motif.','GALLERY_MOVE_CONFIRMATION');
   return withTransaction(pool,async db=>{
     const target=(await paysObligatoire(db,d.countryCode)).code;
     await verrouPays(db,target);
     const {rows:[r]}=await db.query(`SELECT country_code,name,brand_name,category,state,venue_id FROM qr_gallery_entries WHERE id=$1 AND (state='published' OR (state='pending' AND country_code IS NULL)) FOR UPDATE`,[id]);
     if(!r)throw notFound();
     if(r.country_code!==d.fromCountryCode)throw conflict('Le pays d’origine a changé. Rechargez la galerie.','GALLERY_MOVE_STALE');
     if(r.country_code===target)throw badRequest('Choisissez un autre pays.');
     if(r.state==='pending'&&r.venue_id){
       const {rows:[v]}=await db.query(`SELECT v.country_code AS lieu,u.country_code AS compte FROM venues v JOIN users u ON u.id=v.owner_id WHERE v.id=$1 AND v.deleted_at IS NULL AND u.deleted_at IS NULL FOR SHARE OF v,u`,[r.venue_id]);
       if(!v||(v.lieu&&v.lieu!==target)||(v.compte&&v.compte!==target))throw conflict('Le pays choisi est incompatible avec le dossier de l’établissement.','GALLERY_ORIGIN_MISMATCH');
     }
     if(r.state==='published')await verifierDoublon(db,{pays:target,id,name:r.name,brand:r.brand_name,category:r.category});
     await db.query('UPDATE qr_gallery_entries SET country_code=$2,reviewed_by=$3,reviewed_at=now() WHERE id=$1',[id,target,a.userId]);
     await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,before_data,after_data) VALUES($1,$2,'qr_gallery.country_moved','qr_gallery_entry',$3,'Déplacement galerie nationale',$4,$5)`,[a.userId,a.displayName||'',id,JSON.stringify({countryCode:r.country_code}),JSON.stringify({countryCode:target,reason:d.reason.trim()})]);
     return {data:{id,countryCode:target}};
   });
 });
 app.post(path+'/admin/:id/delete',async c=>{
   const a=actor(c,true),id=c.params.id,{reason,confirm}=c.body||{};
   if(!uuid(id)||confirm!==true||typeof reason!=='string'||reason.trim().length<3||reason.length>300)throw badRequest('Confirmez la suppression et indiquez un motif.');
   return withTransaction(pool,async db=>{
     const {rows:[e]}=await db.query('SELECT id,name,state,country_code,blob_id FROM qr_gallery_entries WHERE id=$1 FOR UPDATE',[id]);if(!e)throw notFound('Entrée QR Galerie introuvable.');
     // Supprimer l’entrée, pas le fichier : menus, cadeaux ou autres entrées peuvent le référencer.
     const {rows:[schema]}=await db.query("SELECT to_regclass('product_name_country_approvals') AS approvals");
     if(schema.approvals)await db.query('DELETE FROM product_name_country_approvals WHERE gallery_entry_id=$1',[id]);
     await db.query('DELETE FROM qr_gallery_entries WHERE id=$1',[id]);
     await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,after_data) VALUES($1,$2,'qr_gallery.deleted','qr_gallery_entry',$3,'Suppression définitive d’une entrée QR Galerie',$4)`,[a.userId,a.displayName||'',id,JSON.stringify({name:e.name,state:e.state,countryCode:e.country_code,reason:reason.trim()})]);
     return {data:{ok:true}};
   });
 });
 app.post(path+'/admin/:id/decision',async c=>{
   const {a,pays}=await responsableGalerie(c),id=c.params.id,{state,reason}=c.body||{};
   if(state==='withdrawn'&&!a.isPlatformAdmin)throw forbidden('Le retrait du catalogue est réservé au PDG.');
   if(!uuid(id)||!['refused','withdrawn'].includes(state)||typeof reason!=='string'||reason.trim().length<3||reason.length>300)throw badRequest('Motif obligatoire.');
   return withTransaction(pool,async db=>{
     const {rows:[r]}=await db.query(`UPDATE qr_gallery_entries SET state=$2,reason=$3,reviewed_by=$4,reviewed_at=now() WHERE id=$1 AND state=CASE WHEN $2='refused' THEN 'pending' ELSE 'published' END AND ($5::text IS NULL OR country_code=$5) RETURNING country_code`,[id,state,reason.trim(),a.userId,pays]);
     if(!r)throw notFound();if(modeRecette())await db.query(`INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary,after_data) VALUES($1,$2,$3,'qr_gallery_entry',$4,'Décision galerie nationale',$5)`,[a.userId,a.displayName||'','qr_gallery.'+state,id,JSON.stringify({countryCode:r.country_code,reason:reason.trim()})]);
     return {data:{ok:true}};
   });
 });
}
module.exports={registerQrGallery};
