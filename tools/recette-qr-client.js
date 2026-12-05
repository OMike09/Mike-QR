'use strict';
if(!/\/mikedigital_test_qr_client$/.test(process.env.DATABASE_URL_TEST||'')) throw Error('Utiliser la base jetable mikedigital_test_qr_client');
const assert=require('node:assert/strict');
const sharp=require('sharp'), decode=require('jsqr');
const {chromium}=require('playwright');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('../test/helpers');
(async()=>{
 const pool=await freshDatabase(),server=await startServer(pool),{base}=server;
 let browser;
 try{
  const owner=await createUser(pool,{username:'qr.boutique',displayName:'Maquis recette',roles:['merchant']});
  await createUser(pool,{username:'qr.admin',displayName:'PDG recette',admin:true});
  const {rows:[venue]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,city,status) VALUES($1,'Maquis recette','maquis-recette','maquis','Abidjan','active') RETURNING id",[owner]);
  const merchant=client(base),admin=client(base);
  for(const [c,username] of [[merchant,'qr.boutique'],[admin,'qr.admin']])assert.equal((await c.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);
  const prefix=`/api/venues/${venue.id}`;
  const {body:{data:t}}=await merchant.post(prefix+'/tables',{number:1,label:'Table 01',seats:4});assert.ok(t?.id);
  const {body:{data:q}}=await merchant.post(prefix+`/tables/${t.id}/qr-code`,{});assert.ok(q?.public_code);
  assert.equal((await merchant.post(prefix+'/qr-public',{})).status,201);
  assert.equal((await merchant.post(prefix+'/products',{name:'Poulet braisé',description:'Préparé au feu de bois',price:5000})).status,201);
  const logo=await sharp({create:{width:128,height:72,channels:3,background:'#087254'}}).png().toBuffer();
  const update=await merchant.patch('/api/merchant/venue',{qrLogoEnabled:true,logo:`data:image/png;base64,${logo.toString('base64')}`});assert.equal(update.status,200,JSON.stringify(update.body));
  assert.equal((await merchant.get('/api/merchant/venue')).body.data.qr_logo_enabled,true);
  const read=async(path,expect)=>{
    const r=await fetch(base+path,{headers:{cookie:merchant.cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('x-qr-logo'),expect);
    const {data,info}=await sharp(Buffer.from(await r.arrayBuffer())).resize(280,280).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const url=decode(new Uint8ClampedArray(data),info.width,info.height)?.data;assert.ok(url);return url;
  };
  const tablePath=prefix+`/tables/${t.id}/qr-image?format=png`, shopPath=prefix+'/qr-public/image';
  const tableUrl=await read(tablePath,'applied'), shopUrl=await read(shopPath,'applied');
  assert.equal(new URL(tableUrl).pathname,`/q/${q.public_code}`);
  const pdf=await fetch(base+prefix+'/qr-planche.pdf',{headers:{cookie:merchant.cookie}});assert.equal(pdf.status,200);assert.match(Buffer.from(await pdf.arrayBuffer()).toString('latin1'),/\/Logo Do/);
  assert.equal((await merchant.patch('/api/merchant/venue',{qrLogoEnabled:false})).status,200);
  assert.equal(await read(tablePath,'simple'),tableUrl);assert.equal(await read(shopPath,'simple'),shopUrl);
  console.log('OK QR public + table : logo PNG/SVG décodé, destinations conservées, et planche PDF avec logo.');
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:850}});
  await context.addCookies([{name:'md_session',value:merchant.cookie.split('=')[1],url:base}]);
  const settings=await context.newPage();await settings.goto(base+'/espace/#/parametres');
  const card=settings.locator('[data-qr-logo-settings]');await card.waitFor({state:'visible',timeout:8500});
  await card.locator('[data-qr-logo-toggle]').check();await card.getByRole('button',{name:'Enregistrer'}).click();
  await card.getByText('Réglage enregistré.').waitFor();assert.equal((await merchant.get('/api/merchant/venue')).body.data.qr_logo_enabled,true);
  console.log('OK Marchand → Paramètres : interrupteur visible et réglage persisté.');await context.close();

  for(const width of [320,390,768,1280]){
    await admin.put('/api/admin/settings',{'brand.client_text_size':'large'});
    const page=await browser.newPage({viewport:{width,height:850}});
    const url=base+new URL(tableUrl).pathname;
    await page.goto(url);await page.locator('.produit .prix').first().waitFor();
    const metrics=()=>page.locator('.produit').first().evaluate(n=>Object.fromEntries(['.prix','.nom','.desc'].map(s=>[s,parseFloat(getComputedStyle(n.querySelector(s)).fontSize)])));
    const normal=await metrics();assert.ok(normal['.prix']>=21&&normal['.nom']>=19&&normal['.desc']>=16,JSON.stringify(normal));
    assert.equal((await admin.put('/api/admin/settings',{'brand.client_text_size':'maximum'})).status,200);
    await page.waitForFunction(()=>document.documentElement.dataset.clientTextSize==='maximum',{},{timeout:10000});
    const max=await metrics();for(const s of Object.keys(max))assert.ok(max[s]>normal[s]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    console.log(`OK véritable page QR ${width}px : prix ${normal['.prix']} → ${max['.prix']}px ; aucune barre horizontale.`);await page.close();
  }
 }finally{await browser?.close();await server.close();await pool.end();}
})().catch(e=>{console.error(e);process.exitCode=1});
