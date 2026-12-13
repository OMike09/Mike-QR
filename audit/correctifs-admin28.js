'use strict';
const A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('../test/helpers');
const {chromium}=require('playwright');
(async()=>{const db=await freshDatabase();let app,b;try{
 const profiles=[['audit.pdg',true,'CI'],['audit.ci',false,'CI'],['audit.sans.pays',false,null]];
 for(const [username,admin,country] of profiles){const id=await createUser(db,{username,displayName:username,admin,roles:admin?[]:['platform_manager']});await db.query('UPDATE users SET country_code=$2 WHERE id=$1',[id,country]);if(!admin)await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed) VALUES($1,'gallery.publish_country',true) ON CONFLICT DO NOTHING",[id]);}
 app=await startServer(db);b=await chromium.launch();
 for(const [username,admin,country] of profiles){
  const session=client(app.base);A.equal((await session.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);
  const expected=admin||Boolean(country&&process.env.KLEAN_COUNTRIES_TEST==='1');
  A.equal((await session.get('/api/qr-gallery/admin/context')).status,expected?200:403);
  const page=await b.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(6500);const [name,value]=session.cookie.split('=');await page.context().addCookies([{name,value,url:app.base}]);
  await page.goto(app.base+'/admin/#/mon-compte');await page.getByRole('heading',{name:'Mes informations'}).waitFor();
  const gallery=page.locator('#nav [data-vue="qr-gallery"]');A.equal(await gallery.isVisible(),expected);
  A.equal(await page.getByRole('link',{name:'Mon Compte',exact:true}).count(),1);
  A.equal(await page.locator('#zone input[type=password]').count(),0);
  await page.getByRole('link',{name:'Mon Compte',exact:true}).click();await page.getByLabel('Choisir une photo').waitFor();await page.locator('#mdp').waitFor();
  await page.goto(app.base+'/admin/#/qr-gallery');if(expected){await page.locator('#zone .chargement').waitFor({state:'hidden'});await page.locator('#new-gallery-entry').waitFor();}else await page.getByText('QR Galerie indisponible pour ce compte dans ce mode.',{exact:true}).waitFor();
  console.log(JSON.stringify({username,multi:process.env.KLEAN_COUNTRIES_TEST==='1',gallery:expected,singleAccount:true,photoAndPassword:true}));await page.close();
 }
}finally{await b?.close();await app?.close();await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
