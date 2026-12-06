'use strict';
const A=require('node:assert/strict');
const H=require('../test/helpers');
const {chromium}=require('playwright');
(async()=>{
 const db=await H.freshDatabase(),server=await H.startServer(db);let browser;
 try{
  const admin=H.client(server.base);await H.createUser(db,{username:'pdg.inscriptions',displayName:'PDG Recette',admin:true});
  A.equal((await admin.post('/api/auth/login',{identifier:'pdg.inscriptions',password:H.TEST_PASSWORD})).status,200);
  browser=await chromium.launch();
  const mobile=await browser.newContext({viewport:{width:390,height:850},isMobile:true,hasTouch:true});
  const page=await mobile.newPage();page.setDefaultTimeout(10000);await page.goto(server.base+'/inscription/');
  await page.getByRole('button',{name:'Compte Marchant',exact:true}).click();A.equal(await page.locator('#bloc-inscription').isVisible(),true);A.equal(await page.locator('#signup-ogevent').isVisible(),false);
  await page.getByRole('button',{name:'Compte OgEvent',exact:true}).click();A.equal(await page.locator('#bloc-inscription').isVisible(),false);
  const f=page.locator('#ogevent-application');for(const [name,value] of Object.entries({username:'recette.organisateur',name:'Agence Navigateur',manager:'Responsable Test',phone:'+2250712345678',location:'Abidjan',activity:'Congrès et mariages'}))await f.locator(`[name=${name}]`).fill(value);
  await f.getByRole('button',{name:'Envoyer la demande'}).click();await f.getByText(/Demande transmise/).waitFor();
  const desktop=await browser.newContext({viewport:{width:1280,height:900}});await desktop.addCookies([{name:'md_session',value:admin.cookie.split('=')[1],url:server.base}]);const pdg=await desktop.newPage();pdg.setDefaultTimeout(10000);await pdg.goto(server.base+'/admin/');await pdg.getByRole('link',{name:/Agence Navigateur/}).click();await pdg.getByRole('button',{name:'Valider la Structure OgEvent'}).click();const msg=pdg.locator('#ogorg-result');await msg.getByText(/Code initial/).waitFor();const code=(await msg.textContent()).match(/\b[0-9]{6}\b/)[0];
  await page.goto(server.base+'/?ogevent=initial');const login=page.locator('#ogevent-initial-form');await login.locator('[name=identifier]').fill('recette.organisateur');await login.locator('[name=code]').fill(code);await login.getByRole('button',{name:'Accéder à OgEvent'}).click();await page.waitForURL('**/ogevent/');await page.getByRole('heading',{name:'Mes Événements'}).waitFor();A.equal((await page.request.get(server.base+'/api/merchant/venue')).ok(),false);
  await pdg.locator('a[data-vue=ogevent]').click();await pdg.getByText('Créer un compte OgEvent',{exact:true}).click();
  const create=pdg.locator('#create-ogevent');await create.getByRole('button',{name:/Créer et générer/}).click();await create.getByText(/au moins deux caractères/).waitFor();
  await create.locator('[name=name]').fill('Mika Test');await create.locator('[name=username]').fill('MIKA');for(const [k,v] of Object.entries({orgName:'Agence Mika',orgPhone:'+2250701234567',orgLocation:'Abidjan',orgActivity:'Événements'}))await create.locator(`[name=${k}]`).fill(v);await create.getByRole('button',{name:/Créer et générer/}).click();
  const initial=await create.getByRole('textbox',{name:'Code initial'}).inputValue();A.match(initial,/^[0-9]{6}$/);
  const direct=H.client(server.base);A.equal((await direct.post('/api/auth/ogevent/initial',{identifier:'mika',code:initial})).status,200);
  A.equal((await direct.get('/api/ogevent/organization')).body.data.status,'approved');
  A.equal((await direct.post('/api/ogevent/events',{name:'Concert Mika',kind:'concert',startsAt:'2029-01-01T18:00:00Z',endsAt:'2029-01-02T00:00:00Z',location:'Abidjan',guests:100,meals:0,drinks:0,mode:'single'})).status,201);
  A.equal((await direct.post('/api/auth/ogevent/initial',{identifier:'mika',code:initial})).status,401);
  await create.locator('[name=name]').fill('Mika Test');await create.locator('[name=username]').fill('MIKA');for(const [k,v] of Object.entries({orgName:'Agence Mika',orgPhone:'+2250701234567',orgLocation:'Abidjan',orgActivity:'Événements'}))await create.locator(`[name=${k}]`).fill(v);await create.getByRole('button',{name:/Créer et générer/}).click();await create.getByText(/identifiant existe déjà/).waitFor();
  console.log('OK bouton PDG : erreur visible, MIKA, code à six chiffres, connexion, rejeu refusé et doublon expliqué.');
  console.log('OK Chromium 390/1280 : choix de formulaires, demande OgEvent, tableau PDG, approbation, code initial et refus de l’espace marchand.');
 }finally{await browser?.close();await server.close();await db.end();}
})().catch(e=>{console.error(e);process.exitCode=1;});
