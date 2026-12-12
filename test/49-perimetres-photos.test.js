'use strict';
const {test}=require('node:test');
const A=require('node:assert/strict');
const sharp=require('sharp');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');

test('Périmètres marchands et photos privées : création, comptage, transfert, validation et optimisation',async()=>{
 const pool=await freshDatabase(),s=await startServer(pool);
 try{
  const add=(username,adm=false)=>createUser(pool,{username,displayName:username,admin:adm,roles:adm?[]:['platform_manager']});
  await add('pdg.scope',true);const m1=await add('m1.scope'),m2=await add('m2.scope');
  await pool.query(`INSERT INTO user_permissions(user_id,permission_code,allowed) SELECT x.id,p.code,true FROM unnest($1::uuid[]) x(id) CROSS JOIN permissions p WHERE p.code=ANY($2::text[])`,[[m1,m2],['merchants.view','merchants.validate','merchants.suspend','merchants.activation','stats.view_platform','audit.view','qr.view_all','orders.view','notifications.view','stock.view','accounts.view','accounts.edit','qr.public_revoke']]);
  const connexion=async identifier=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);return c;};
  const pdg=await connexion('pdg.scope'),a=await connexion('m1.scope'), b=await connexion('m2.scope'), pub=client(s.base);
  const base='/api/admin/merchants';
  async function creer(c,i){const r=await c.post(base,{displayName:`Marchand Scope ${i}`,username:`marchand.scope${i}`,password:TEST_PASSWORD,venueName:`Maquis Scope ${i}`,managerId:m2});A.equal(r.status,201,JSON.stringify(r.body));return r.body.data;}
  const x=await creer(a,1),y=await creer(b,2),z=await creer(pdg,3);
  const liste=async(c)=>{const r=await c.get(base);A.equal(r.status,200,JSON.stringify(r.body));return r.body.data.data.map(x=>x.id).sort();};
  A.deepEqual(await liste(a),[x.id]);A.deepEqual(await liste(b),[y.id]);A.deepEqual(await liste(pdg),[x.id,y.id,z.id].sort());
  A.equal((await b.get(base+'/'+x.id)).status,404);A.equal((await a.get(base+'/'+z.id)).status,404);
  A.equal((await b.post(`${base}/${x.id}/status`,{status:'suspended',reason:'recette'})).status,404);
  A.equal((await b.post(`${base}/${x.id}/activation`,{venueId:x.venue.id})).status,404);
  A.equal((await a.put(`${base}/${x.id}/responsable`,{managerId:m2})).status,403);
  for(const c of [a,b,pdg]){const r=await c.get('/api/admin/dashboard');A.equal(r.status,200,JSON.stringify(r.body));A.equal(r.body.data.merchants.total,c===pdg?3:1);}
  const demandes=await b.get('/api/admin/inscriptions');A.equal(demandes.status,200,JSON.stringify(demandes.body));A.deepEqual(demandes.body.data.demandes.map(x=>x.id),[y.id]);
  const historiques=await b.get('/api/admin/activity');A.equal(historiques.status,200,JSON.stringify(historiques.body));A.ok(historiques.body.data.data.some(e=>e.entity_id===y.id));A.ok(!historiques.body.data.data.some(e=>e.entity_id===x.id));
  const date=new Date().toISOString().slice(0,10);
  const filtre=await pdg.get(`${base}?managerId=${m1}&from=${date}&to=${date}&merchantId=${x.id}&status=pending`);
  A.deepEqual(filtre.body.data.data.map(d=>[d.id,d.createur,d.responsable]),[[x.id,'m1.scope','m1.scope']]);
  A.equal((await pdg.get(`${base}?from=2026-02-30`)).status,400);
  A.equal((await pdg.get(`${base}?from=2099-01-01`)).body.data.data.length,0);
  const exporte=await b.get('/api/admin/activity/export.csv?action=merchant.created');
  A.equal(exporte.status,200);A.match(exporte.body.data.csv,/Marchand Scope 2/);A.doesNotMatch(exporte.body.data.csv,/Marchand Scope 1|Marchand Scope 3/);
  const v=x.venue.id;
  const chemins=[`/api/venues/${v}/orders`,`/api/venues/${v}/notifications`,`/api/admin/venues/${v}/stocks`,`/api/admin/accounts/${x.id}`];
  for(const path of chemins){A.equal((await a.get(path)).status,200,path);A.equal((await b.get(path)).status,404,path);}
  const contacts=async(c)=>(await c.get('/api/messages/contacts')).body.data.venues.map(v=>v.id);
  A.ok((await contacts(a)).includes(v));A.ok(!(await contacts(b)).includes(v));
  const qr=(await pool.query("INSERT INTO qr_codes(venue_id,public_code,kind) VALUES($1,'ScopePublic103','venue') RETURNING id",[v])).rows[0];
  const qrs=async(c)=>(await c.get('/api/admin/qr')).body.data.data.map(q=>q.id);
  A.ok((await qrs(a)).includes(qr.id));A.ok(!(await qrs(b)).includes(qr.id));
  A.equal((await b.post(`/api/admin/qr-publics/${qr.id}/revoquer`,{motif:'Test MD103'})).status,404);
  const msg={venueId:v,recipientId:(await pool.query("SELECT id FROM users WHERE username='pdg.scope'")).rows[0].id,body:'Conversation privée du portefeuille',key:require('node:crypto').randomUUID()};
  A.equal((await b.post('/api/messages',msg)).status,404);
  A.equal((await a.post('/api/messages',msg)).status,200);
  A.ok((await a.get('/api/messages')).body.data.some(m=>m.body===msg.body));
  const notifier=async(nom)=>require('../src/modules/notifications/service').createNotificationService({pool}).alerterRupture(pool,{venueId:v,productId:require('node:crypto').randomUUID(),productName:nom,quantiteAvant:1});
  const notifications=async(c)=>(await c.get(`/api/venues/${v}/notifications`)).body.data.notifications;
  await notifier('Avant transfert'); A.ok((await notifications(a)).some(n=>n.body.includes('Avant transfert')));
  const inserts=await pool.query(`INSERT INTO order_push_subscriptions(endpoint,session_id,venue_id,keys)
   SELECT 'https://fcm.googleapis.com/recette/'||user_id::text,id,$3,'{}' FROM sessions WHERE user_id IN ($1,$2) RETURNING endpoint`,[m1,m2,v]);
  A.equal(inserts.rowCount,2);
  const envois=[];const push=require('../src/modules/notifications/order-push').démarrerPush(pool,{},async(sub,payload)=>envois.push([sub.endpoint,JSON.parse(payload)]));
  try{await push.tick();}finally{push();}
  A.deepEqual(envois.map(([endpoint])=>endpoint.split('/').pop()),[m1]);
  const stream=await fetch(`${s.base}/api/venues/${v}/events`,{headers:{cookie:a.cookie},signal:AbortSignal.timeout(7000)});
  A.equal(stream.status,200);const lecteur=stream.body.getReader();A.match(Buffer.from((await lecteur.read()).value).toString(),/event: pret/);
  A.equal((await pdg.put(`${base}/${x.id}/responsable`,{managerId:m2})).status,200);A.deepEqual(await liste(a),[]);A.deepEqual(await liste(b),[x.id,y.id].sort());
  for(const path of chemins){A.equal((await a.get(path)).status,404,path);A.equal((await b.get(path)).status,200,path);}
  A.ok(!(await contacts(a)).includes(v));A.ok((await contacts(b)).includes(v));
  A.ok(!(await qrs(a)).includes(qr.id));A.ok((await qrs(b)).includes(qr.id));
  A.ok(!(await a.get('/api/messages')).body.data.some(m=>m.body===msg.body));
  A.equal((await a.post('/api/messages',{...msg,key:require('node:crypto').randomUUID()})).status,404);
  A.equal((await b.post('/api/messages',msg)).status,200);
  await pool.query(`UPDATE order_push_subscriptions SET checked_at='-infinity',last_count=NULL WHERE venue_id=$1`,[v]);
  await pool.query(`INSERT INTO order_push_subscriptions(endpoint,session_id,venue_id,keys)
   SELECT 'https://fcm.googleapis.com/recette/'||user_id::text,id,$2,'{}' FROM sessions WHERE user_id=$1`,[m2,v]);
  envois.length=0;const pushApres=require('../src/modules/notifications/order-push').démarrerPush(pool,{},async(sub,payload)=>envois.push([sub.endpoint,JSON.parse(payload)]));
  try{await pushApres.tick();}finally{pushApres();}
  A.deepEqual(envois.map(([endpoint])=>endpoint.split('/').pop()),[m2]);
  A.equal((await pool.query('SELECT count(*)::int n FROM order_push_subscriptions WHERE venue_id=$1',[v])).rows[0].n,1);
  await notifier('Après transfert');const alertes=await notifications(b);A.ok(alertes.some(n=>n.body.includes('Après transfert')));A.ok(!alertes.some(n=>n.body.includes('Avant transfert')));
  let fin='';for(;;){const morceau=await lecteur.read();if(morceau.done)break;fin+=Buffer.from(morceau.value).toString();} A.match(fin,/event: ferme/);
  // L'écriture du précédent responsable attend le verrou et doit relire l'affectation après le COMMIT.
  const verrou=await pool.connect();
  try{
   await verrou.query('BEGIN');await verrou.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[y.id,m1]);
   const enCours=b.post(`${base}/${y.id}/status`,{status:'active'});
   let attend=false;for(let n=0;n<40&&!attend;n++){
    await verrou.query("SELECT pg_stat_clear_snapshot()");
    attend=(await verrou.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%FOR UPDATE%' AND pid<>pg_backend_pid()")).rowCount>0;
    if(!attend)await new Promise(r=>setTimeout(r,30));
   }
   await verrou.query('COMMIT');A.equal((await enCours).status,404);A.ok(attend,'la modification a effectivement attendu le verrou');
   A.equal((await pool.query('SELECT status FROM users WHERE id=$1',[y.id])).rows[0].status,'pending');
  }finally{await verrou.query('ROLLBACK');verrou.release();}
  const revoke=await b.post(`/api/admin/qr-publics/${qr.id}/revoquer`,{motif:'Après transfert'});
  A.equal(revoke.status,200,JSON.stringify(revoke.body));A.equal((await pool.query('SELECT is_active FROM qr_codes WHERE id=$1',[qr.id])).rows[0].is_active,false);
  const verrouCompte=await pool.connect();
  try{
   await verrouCompte.query('BEGIN');await verrouCompte.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[x.id,m1]);
   const enCours=b.patch(`/api/admin/accounts/${x.id}`,{displayName:'Modification après transfert'});
   let attend=false;for(let n=0;n<40&&!attend;n++){
    await verrouCompte.query('SELECT pg_stat_clear_snapshot()');
    attend=(await verrouCompte.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%FOR UPDATE OF u%' AND pid<>pg_backend_pid()")).rowCount>0;
    if(!attend)await new Promise(r=>setTimeout(r,30));
   }
   await verrouCompte.query('COMMIT');A.equal((await enCours).status,404);A.ok(attend);
   A.equal((await pool.query('SELECT display_name FROM users WHERE id=$1',[x.id])).rows[0].display_name,'Marchand Scope 1');
  }finally{await verrouCompte.query('ROLLBACK');verrouCompte.release();}
  const photo=async(color)=>'data:image/jpeg;base64,'+(await sharp({create:{width:2000,height:1500,channels:3,background:color}}).jpeg().withMetadata({orientation:1}).toBuffer()).toString('base64');
  const p1=await photo('red'), p2=await photo('navy');
  const inscription='/api/public/registration';const fields={venueName:'Maquis photos test',ownerName:'Client Photo',phone:'0701234567',city:'Abidjan',venueType:'maquis',password:TEST_PASSWORD};
  A.equal((await pub.post(inscription,{...fields,photos:[p1,p2,p1]})).body.code,'PHOTO_LIMIT');
  A.equal((await pub.post(inscription,{...fields,photos:['data:image/png;base64,YWJjZA==']})).body.code,'PHOTO_INVALID');
  const sans=await pub.post(inscription,{...fields,venueName:'Sans photo',phone:'0701234568'});A.equal(sans.status,201);
  A.equal((await pool.query('SELECT count(*)::int n FROM registration_venue_photos WHERE venue_id=$1',[sans.body.data.venueId])).rows[0].n,0);
  for(const [i,format] of ['png','webp'].entries()){
   const image=await sharp({create:{width:640,height:480,channels:3,background:'purple'}}).toFormat(format).toBuffer();
   const unique=await pub.post(inscription,{...fields,venueName:`Une photo ${format}`,phone:`070123457${i}`,photos:[`data:image/${format};base64,${image.toString('base64')}`]});
   A.equal(unique.status,201,JSON.stringify(unique.body));
   const {rows:[r]}=await pool.query('SELECT count(*)::int n,min(width) w FROM registration_venue_photos WHERE venue_id=$1',[unique.body.data.venueId]);A.deepEqual(r,{n:1,w:640});
  }
  const cree=await pub.post(inscription,{...fields,photos:[p1,p2]});A.equal(cree.status,201,JSON.stringify(cree.body));
  const {rows}=await pool.query('SELECT * FROM registration_venue_photos WHERE venue_id=$1 ORDER BY slot',[cree.body.data.venueId]);A.equal(rows.length,2);
  for(const r of rows){const meta=await sharp(r.webp).metadata();A.equal(meta.format,'webp');A.equal(meta.width,1280);A.equal(meta.height,960);A.ok(r.webp.length<=220000);A.equal(meta.exif,undefined);}
  const path=`${base}/${cree.body.data.id}/photos/${cree.body.data.venueId}/1`;
  const lire=async(c)=>{const r=await fetch(s.base+path,{headers:c.cookie?{cookie:c.cookie}:{}});await r.arrayBuffer();return r;};
  A.equal((await lire(pub)).status,401);A.equal((await lire(a)).status,404);A.equal((await lire(pdg)).headers.get('content-type'),'image/webp');
  A.equal((await pdg.put(`${base}/${cree.body.data.id}/responsable`,{managerId:m1})).status,200);A.equal((await lire(a)).status,200);A.equal((await lire(b)).status,404);
 }finally{await s.close();await pool.end();}
});

test('Migration 070 : seules les créations historiques corroborées sont reprises',async()=>{
 const {emptyDatabase}=require('./helpers');const {migrate,listMigrationFiles,MIGRATIONS_DIR}=require('../src/db/migrate');
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'md103-069-'));const pool=await emptyDatabase();
 try{
  for(const f of listMigrationFiles(MIGRATIONS_DIR).filter(f=>f.version<70))fs.copyFileSync(f.fullPath,path.join(dir,f.name));
  await migrate(pool,{dir});
  const chef=await createUser(pool,{username:'pdg.mig',displayName:'PDG',admin:true});
  const gest=await createUser(pool,{username:'gest.mig',displayName:'Gestionnaire',roles:['platform_manager']});
  const result=[];
  for(const [key,accord,journal] of [['prouve',gest,gest],['contradictoire',gest,chef],['pdg',chef,chef],['sanspreuve',gest,null]]){
   const id=await createUser(pool,{username:'marchand.'+key+'.mig',displayName:key,status:'pending',roles:['merchant']});result.push(id);
   await pool.query("UPDATE user_roles SET granted_by=$2 WHERE user_id=$1 AND role_code='merchant'",[id,accord]);
   if(journal)await pool.query("INSERT INTO audit_log(actor_id,actor_label,action,entity_type,entity_id,summary) VALUES($1,'Témoin','merchant.created','user',$2,'Inscription témoin')",[journal,id]);
  }
  A.deepEqual((await migrate(pool)).applied,['070_merchant_scope_registration_photos.sql', '071_country_foundation.sql', '072_manager_profiles.sql', '073_hotellerie_foundation.sql', '074_hotel_reception.sql', '075_hotel_finance.sql', '076_hotel_offers.sql', '077_hotel_notifications.sql', '078_hotel_profile.sql', '079_hotel_staff.sql', '080_hotel_documents.sql', '081_account_session_limits.sql', '082_hotel_qr_branding.sql', '083_device_management_permission.sql', '084_venue_type_registry.sql', '085_venue_manual_receipts.sql', '086_hotel_room_requests.sql', '087_user_profile_photo.sql', '088_hotel_room_number.sql', '089_hotel_extension_requests.sql', '090_hotel_room_orders.sql', '091_hotel_staff_quota.sql', '092_product_name_country_approval.sql', '093_venue_feature_controls.sql']);
  const {rows}=await pool.query('SELECT merchant_manager_id FROM unnest($1::uuid[]) WITH ORDINALITY x(id,n) JOIN users u ON u.id=x.id ORDER BY n',[result]);
  A.deepEqual(rows.map(r=>r.merchant_manager_id),[gest,null,null,null]);
  A.deepEqual((await migrate(pool)).applied,[]);
 }finally{await pool.end();fs.rmSync(dir,{recursive:true,force:true});}
});
