'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),{chromium}=require('playwright');
const path=require('node:path');
test('QR Galerie : pagination, classement des anciens produits et grille PDG / Gestionnaire',async()=>{
 const b=await chromium.launch();try{for(const admin of [true,false]){
  const p=await b.newPage({viewport:{width:390,height:800}});await p.setContent('<main></main>');
  await p.evaluate(admin=>{window.calls=[];window.UI={echapper:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),dateHeure:()=>''};window.API={get:async u=>{
   if(u.endsWith('options'))return {countries:[{code:'CI',name:'Côte d’Ivoire'}]};if(u.endsWith('context'))return {multi:true,isAdmin:admin,countryCode:admin?null:'CI'};
   const q=new URL(u,'https://test.invalid').searchParams;if(q.get('state')!=='published')return [];
   const o=Number(q.get('offset'));window.calls.push(o);
   const row=(id,name,category)=>({id,name,category,blob_id:'img',state:'published',countryCode:'CI'});
   return o===0?[row('lp','Champagne LP','Vins et champagnes'),row('bock','Bock 100','Bières'),...Array.from({length:98},(_,i)=>row('x'+i,'Vin test '+i,'Vins'))]:o===100?[row('rlg','RLG Vin blanc','Vins blancs')]:[];
  }};},admin);
  await p.addStyleTag({path:path.resolve(__dirname,'../public/admin/qr-gallery.css')});await p.addScriptTag({path:path.resolve(__dirname,'../public/admin/qr-gallery.js')});await p.evaluate(()=>AdminGallery.view(document.querySelector('main')));await p.getByRole('button',{name:'Bibliothèque officielle'}).click();
  await p.getByText('101 / 101 référence(s)').waitFor();A.deepEqual(await p.evaluate(()=>calls),[0,100]);
  const cols=await p.locator('[data-gallery-list]').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' '));A.equal(cols.length,2);
  const square=await p.locator('.qr-galerie-photo').first().boundingBox();A.ok(Math.abs(square.width-square.height)<2);
  await p.getByRole('button',{name:'Champagnes (1)',exact:true}).click();A.equal(await p.locator('[data-entry]').count(),1);await p.getByRole('heading',{name:'Champagne LP'}).waitFor();
  await p.getByRole('button',{name:'Vins (99)',exact:true}).click();await p.getByRole('searchbox').fill('RLG');A.equal(await p.locator('[data-entry]').count(),1);
  const card=p.locator('[data-entry=rlg]');await card.getByRole('button',{name:'Modifier / publier'}).click();await card.getByLabel('Nom',{exact:true}).waitFor();A.equal(await card.getByRole('button',{name:'Supprimer',exact:true}).count(),Number(admin));A.equal(await card.getByRole('link',{name:'Télécharger'}).count(),1);A.equal(await p.getByRole('button',{name:'Importer un colis ZIP'}).count(),1);
  await p.close();
 }}finally{await b.close();}
});
