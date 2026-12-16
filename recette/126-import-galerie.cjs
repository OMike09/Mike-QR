'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const script=path.resolve(__dirname,'../public/admin/qr-gallery.js');
const zip=path.resolve(process.env.GALERIE_ZIP||path.join(__dirname,'../../QR-Galerie-51-JPG-Prets-a-Importer.zip'));
test('Lecture du vrai ZIP : 51 JPEG, catégories et RLG',async()=>{
 const ctx={window:{},Blob,TextDecoder,DecompressionStream};vm.createContext(ctx);vm.runInContext(fs.readFileSync(script,'utf8'),ctx);
 const rows=await ctx.lireColisGalerie(new Blob([fs.readFileSync(zip)]));assert.equal(rows.length,51);assert.equal(rows.find(r=>r.name.includes('RLG')).category,'Vins');
 for(const r of rows){assert.equal(r.blob.type,'image/jpeg');const data=new Uint8Array(await r.blob.arrayBuffer());assert.equal(data[0],255);assert.equal(data[1],216);}
 await assert.rejects(()=>ctx.lireColisGalerie(new Blob(['pas un zip'])),/ZIP illisible/);
});
test('Chromium : prévisualiser 51 entrées, confirmer une fois, continuer malgré un doublon',async()=>{
 const {chromium}=require('playwright');const browser=await chromium.launch();try{
  const page=await browser.newPage();await page.setContent('<main></main>');
  await page.evaluate(()=>{window.sent=[];window.UI={echapper:s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),dateHeure:()=>''};window.API={get:async u=>u.endsWith('options')?{countries:[{code:'CI',name:'Côte d’Ivoire'}]}:u.endsWith('context')?{multi:true,isAdmin:false,countryCode:'CI'}:[],post:async(u,d)=>{window.sent.push({u,name:d.name,category:d.category,countryCode:d.countryCode,type:d.image.slice(0,23)});if(window.sent.length===2)throw Error('Doublon : nom déjà publié');}};});
  await page.addScriptTag({path:script});await page.evaluate(()=>AdminGallery.view(document.querySelector('main')));
  await page.getByRole('button',{name:'Importer un colis ZIP'}).click();await page.getByLabel('Colis ZIP').setInputFiles(zip);
  await page.getByText('51 images prêtes.',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>sent.length),0);
  await page.getByRole('button',{name:'Tout publier (51)'}).click();await page.getByText('Import terminé : 50 publiée(s), 1 non publiée(s).').waitFor();
  const sent=await page.evaluate(()=>window.sent);assert.equal(sent.length,51);assert.ok(sent.every(r=>r.countryCode==='CI'&&r.u.endsWith('/country-publish')&&r.type==='data:image/jpeg;base64,'));assert.ok(sent.some(r=>r.name.includes('RLG')&&r.category==='Vins'));await page.getByText('Doublon : nom déjà publié',{exact:false}).waitFor();
 }finally{await browser.close();}
});
