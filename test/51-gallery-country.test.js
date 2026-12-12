'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');const sharp=require('sharp');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Galerie isolée par pays, recherche par marque et copie durable dans un produit',async()=>{
 const db=await freshDatabase({ parcoursHistoriquesMultiSessions: true });let s;const ancien=process.env.KLEAN_COUNTRIES_TEST;process.env.KLEAN_COUNTRIES_TEST='1';
 try{
  await createUser(db,{username:'pdg.gallery',displayName:'PDG galerie',admin:true});
  const idGestion=await createUser(db,{username:'gestion.gallery',displayName:'Gestion BF',roles:['platform_manager']});
  await db.query("UPDATE users SET country_code='BF' WHERE id=$1",[idGestion]);
  const marchands={};
  for(const code of ['CI','BF','ML','TG']){
   const id=await createUser(db,{username:'gallery.'+code.toLowerCase(),displayName:'Marchand '+code,roles:['merchant']});
   await db.query('UPDATE users SET country_code=$2 WHERE id=$1',[id,code]);
   await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,country_code) VALUES($1,$2,$3,'maquis','active',$4)",[id,'Maquis '+code,'gallery-'+code.toLowerCase(),code]);
  }
  s=await startServer(db);const connecter=async identifier=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD})).status,200);return c;};
  const pdg=await connecter('pdg.gallery');const entries={};const path='/api/qr-gallery';
  const image='data:image/png;base64,'+(await sharp({create:{width:50,height:50,channels:3,background:'green'}}).png().toBuffer()).toString('base64');
  for(const code of ['CI','BF','ML','TG']){
   marchands[code]=await connecter('gallery.'+code.toLowerCase());
   const r=await pdg.post(path+'/admin/country-publish',{name:'Produit '+code,brand:'Marque '+code,category:'Épicerie',countryCode:code,image});A.equal(r.status,201,JSON.stringify(r.body));entries[code]=r.body.data.id;
  }
  const getImage=async(c,p)=>{const r=await fetch(s.base+p,{headers:c?.cookie?{cookie:c.cookie}:{}});await r.arrayBuffer();return r.status;};
  for(const [code,c] of Object.entries(marchands)){
   const autre=code==='CI'?'TG':'CI';
   const liste=await c.get(path+'?country='+autre);A.deepEqual(liste.body.data.map(x=>x.id),[entries[code]]);
   A.deepEqual((await c.get(path+'?q='+encodeURIComponent('Marque '+code))).body.data.map(x=>x.id),[entries[code]]);
   A.deepEqual((await c.get(path+'?q='+encodeURIComponent('Marque '+autre))).body.data,[]);
   A.equal(await getImage(c,path+'/catalogue-image/'+entries[code]),200);
   A.equal(await getImage(c,path+'/catalogue-image/'+entries[autre]),404);
   A.equal((await c.post('/api/merchant/products',{name:'Produit refusé',price:500,galleryEntryId:entries[autre]})).body.code,'GALLERY_OUT_OF_SCOPE');
  }
  const gestion=await connecter('gestion.gallery');const d={name:'Image gestionnaire',category:'Épicerie',countryCode:'BF',image};
  A.equal((await gestion.post(path+'/admin/country-publish',d)).status,403);
  await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed) VALUES($1,'gallery.publish_country',true)",[idGestion]);
  A.equal((await gestion.post(path+'/admin/country-publish',{...d,countryCode:'CI'})).status,403);
  A.equal((await gestion.post(path+'/admin/country-publish',d)).status,201);
  A.deepEqual((await marchands.BF.get(path+'/approved-names?q=Produit%20CI')).body.data,[]);
  A.equal((await gestion.put(path+'/admin/name-approval/'+entries.CI,{countryCode:'ML',approved:true})).status,403);
  A.equal((await gestion.put(path+'/admin/name-approval/'+entries.CI,{countryCode:'BF',approved:true})).status,200);
  A.deepEqual((await marchands.BF.get(path+'/approved-names?q=Produit%20CI')).body.data,[{name:'Produit CI'}]);
  A.deepEqual((await marchands.ML.get(path+'/approved-names?q=Produit%20CI')).body.data,[]);

  await db.query("UPDATE user_permissions SET allowed=false WHERE user_id=$1 AND permission_code='gallery.publish_country'",[idGestion]);
  A.equal((await gestion.post(path+'/admin/country-publish',d)).status,403);
  const ciImage='data:image/png;base64,'+(await sharp({create:{width:51,height:50,channels:3,background:'red'}}).png().toBuffer()).toString('base64');
  const demandeBF=await marchands.BF.post(path+'/requests',{...d,countryCode:'CI'});A.equal(demandeBF.status,201);
  const demandeCI=await marchands.CI.post(path+'/requests',{...d,image:ciImage});A.equal(demandeCI.status,201);
  await db.query("UPDATE user_permissions SET allowed=true WHERE user_id=$1 AND permission_code='gallery.publish_country'",[idGestion]);
  const demandes=(await gestion.get(path+'/admin?country=CI')).body.data;A.deepEqual(demandes.map(x=>[x.id,x.countryCode]),[[demandeBF.body.data.id,'BF']]);
  const archive=(await pdg.get(path+'/admin?country=CI')).body.data[0];A.equal(archive.id,demandeCI.body.data.id);
  A.equal(await getImage(gestion,path+'/admin/preview/'+archive.blob_id),404);
  A.equal(await getImage(gestion,path+'/admin/preview/'+demandes[0].blob_id),200);
  A.equal((await gestion.post(path+'/admin/country-publish',{...d,image:null,id:archive.id})).status,404);
  A.equal((await gestion.post(path+'/admin/'+archive.id+'/decision',{state:'refused',reason:'Hors territoire'})).status,404);
  A.equal((await gestion.post(path+'/admin/country-publish',{...d,name:'Image issue de la demande',image:null,id:demandeBF.body.data.id})).status,201);
  A.equal((await gestion.post(path+'/admin/'+demandeBF.body.data.id+'/decision',{state:'withdrawn',reason:'Retrait local'})).status,200);
  const {rows:[audit]}=await db.query("SELECT after_data FROM audit_log WHERE action='qr_gallery.withdrawn' AND entity_id=$1",[demandeBF.body.data.id]);A.deepEqual(audit.after_data,{countryCode:'BF',reason:'Retrait local'});
  A.equal(await getImage(null,path+'/catalogue-image/'+entries.CI),401);
  const produit=await marchands.CI.post('/api/merchant/products',{name:'Produit conservé',price:500,galleryEntryId:entries.CI,imageFraming:{fit:'cover',x:7,y:9}});A.equal(produit.status,201,JSON.stringify(produit.body));
  const photo=await db.query('SELECT image_fit,image_focus_x,image_focus_y FROM products WHERE id=$1',[produit.body.data.id]);
  A.deepEqual(photo.rows[0],{image_fit:'contain',image_focus_x:50,image_focus_y:50});
  A.match(produit.body.data.image_url,/^\/api\/media\//);
  const sessionNeuve=await connecter('gallery.ci');
  const relu=await sessionNeuve.get('/api/merchant/products');
  A.equal(relu.status,200);
  A.ok(JSON.stringify(relu.body.data).includes(produit.body.data.id));
  A.ok(JSON.stringify(relu.body.data).includes(produit.body.data.image_url));
  const {rows:[historique]}=await db.query(`INSERT INTO qr_gallery_entries(actor_id,name,category,blob_id,state) SELECT actor_id,'Entrée historique',category,blob_id,'published' FROM qr_gallery_entries WHERE id=$1 RETURNING id`,[entries.CI]);
  A.equal(await getImage(marchands.TG,path+'/catalogue-image/'+historique.id),404);
  A.equal((await pdg.post(path+'/admin/'+historique.id+'/move',{countryCode:'TG',fromCountryCode:null,confirm:true,reason:'Pays historique vérifié'})).status,200);
  A.equal(await getImage(marchands.TG,path+'/catalogue-image/'+historique.id),200);
  const {rows:[ancienneDemande]}=await db.query(`INSERT INTO qr_gallery_entries(venue_id,actor_id,name,category,blob_id,state) SELECT venue_id,actor_id,'Ancienne demande',category,blob_id,'pending' FROM qr_gallery_entries WHERE id=$1 RETURNING id`,[demandeCI.body.data.id]);
  const qualifier=path+'/admin/'+ancienneDemande.id+'/move';const qual={countryCode:'BF',fromCountryCode:null,confirm:true,reason:'Pays dossier contrôlé'};
  A.equal((await pdg.post(qualifier,qual)).body.code,'GALLERY_ORIGIN_MISMATCH');
  A.equal((await pdg.post(qualifier,{...qual,countryCode:'CI'})).status,200);
  A.equal(await getImage(marchands.CI,path+'/catalogue-image/'+ancienneDemande.id),404);
  const {rows:[ancienne]}=await db.query('SELECT state,country_code FROM qr_gallery_entries WHERE id=$1',[ancienneDemande.id]);A.deepEqual(ancienne,{state:'pending',country_code:'CI'});
  const move=path+'/admin/'+entries.CI+'/move',versTG={countryCode:'TG',fromCountryCode:'CI',confirm:true,reason:'Correction du pays'};
  A.equal((await gestion.post(move,versTG)).status,403);
  A.equal((await pdg.post(move,{...versTG,confirm:false})).body.code,'GALLERY_MOVE_CONFIRMATION');
  A.equal((await pdg.post(move,{...versTG,fromCountryCode:'ML'})).body.code,'GALLERY_MOVE_STALE');
  A.equal((await pdg.post(path+'/admin/country-publish',{name:'Produit CI',brand:'Marque CI',category:'Épicerie',countryCode:'TG',image})).status,201);
  A.equal((await pdg.post(move,versTG)).body.code,'GALLERY_DUPLICATE');
  A.equal((await pdg.post(move,{...versTG,countryCode:'ML'})).status,200);
  A.equal(await getImage(marchands.CI,path+'/catalogue-image/'+entries.CI),404);
  A.equal(await getImage(marchands.ML,path+'/catalogue-image/'+entries.CI),200);
  A.equal(await getImage(null,produit.body.data.image_url),200);
  const {rows:[deplace]}=await db.query("SELECT before_data,after_data FROM audit_log WHERE action='qr_gallery.country_moved' AND entity_id=$1",[entries.CI]);
  A.deepEqual(deplace,{before_data:{countryCode:'CI'},after_data:{countryCode:'ML',reason:'Correction du pays'}});
  A.equal((await pdg.post(path+'/admin/'+entries.CI+'/decision',{state:'withdrawn',reason:'Retrait test'})).status,200);
  A.equal(await getImage(marchands.CI,path+'/catalogue-image/'+entries.CI),404);
  A.equal(await getImage(null,produit.body.data.image_url),200);
 }finally{if(ancien===undefined)delete process.env.KLEAN_COUNTRIES_TEST;else process.env.KLEAN_COUNTRIES_TEST=ancien;await s?.close();await db.end();}
});
