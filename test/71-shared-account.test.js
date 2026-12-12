'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),sharp=require('sharp');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {accountType}=require('../src/modules/auth/profile');
test('Intitulé de compte par rôle',()=>{for(const [code,label] of [['merchant','Compte Marchand'],['platform_manager','Compte Gestionnaire'],['waitress','Compte Serveuse'],['ogevent_agent','Compte Agent OgEvent'],['supplier','Compte Fournisseur']])A.equal(accountType({roles:[code]}),label);A.equal(accountType({roles:['hotel_employee']},'security'),'Compte Vigile');A.equal(accountType({roles:[],isPlatformAdmin:true}),'Compte Administrateur général');});
test('Mon Compte : identité, photo privée, retrait et mot de passe depuis le navigateur',async()=>{
 const pool=await freshDatabase();let s,b;
 try{
  const owner=await createUser(pool,{username:'profil.hotel',displayName:'Compte de recette',roles:['merchant']});
  await createUser(pool,{username:'profil.autre',displayName:'Autre compte',roles:['merchant']});
  await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel profil','hotel-profil','hotel','active')",[owner]);
  s=await startServer(pool);const anon=client(s.base),own=client(s.base),peer=client(s.base);
  A.equal((await anon.get('/api/auth/profile')).status,401);
  for(const [c,id] of [[own,'profil.hotel'],[peer,'profil.autre']])A.equal((await c.post('/api/auth/login',{identifier:id,password:TEST_PASSWORD})).status,200);
  A.equal((await own.get('/api/auth/profile')).body.data.accountType,'Compte Marchand');
  A.equal((await own.put('/api/auth/profile/photo',{photo:'data:image/png;base64,YQ=='})).status,400);
  const image=await sharp({create:{width:90,height:70,channels:3,background:'#176850'}}).png().toBuffer();
  b=await require('playwright').chromium.launch();const ctx=await b.newContext({viewport:{width:390,height:844}});const [name,value]=own.cookie.split('=');await ctx.addCookies([{name,value,url:s.base}]);
  const page=await ctx.newPage();await page.goto(s.base+'/hotellerie/');const link=page.getByRole('link',{name:'Mon Compte',exact:true});await link.waitFor({state:'attached',timeout:8000});
  A.equal(await page.locator('[data-account-menu]').evaluate(e=>e.nextElementSibling.textContent.trim()),'Se déconnecter');
  await page.goto(s.base+'/compte/');await page.getByRole('heading',{name:'Compte Marchand',exact:true}).waitFor();
  await page.getByLabel('Choisir une photo').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:image});await page.getByRole('button',{name:'Enregistrer ma photo'}).click();await page.getByText('Photo enregistrée.').waitFor();
  A.ok(await page.locator('#photo').evaluate(async img=>{await img.decode();return img.naturalWidth===256;}));
  A.equal((await anon.get('/api/auth/profile/photo')).status,401);A.equal((await peer.get('/api/auth/profile/photo')).status,404);
  if(process.env.PROFILE_CAPTURE)await page.screenshot({path:process.env.PROFILE_CAPTURE,fullPage:true});
  await page.getByRole('button',{name:'Retirer la photo'}).click();await page.getByText('Photo retirée.').waitFor();
  await page.getByLabel('Mot de passe actuel').fill(TEST_PASSWORD);await page.getByLabel('Nouveau mot de passe',{exact:true}).fill('563904');await page.getByLabel('Confirmer le nouveau mot de passe').fill('563904');
  await page.getByRole('button',{name:'Changer le mot de passe'}).click();await page.getByText('Mot de passe modifié.',{exact:true}).waitFor();
  A.equal((await ctx.request.get(s.base+'/api/auth/profile')).status(),200);
 }finally{await b?.close();await s?.close();await pool.end();}
});
