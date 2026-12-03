'use strict';
// À lancer exclusivement sur mikedigital_test : recrée le schéma public.
const url=process.env.DATABASE_URL_TEST;
if (!url || new URL(url).pathname !== '/mikedigital_test') throw new Error('Base jetable mikedigital_test obligatoire.');
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {freshDatabase,startServer,client,createUser,TEST_PASSWORD}=require('../test/helpers');
(async()=>{const pool=await freshDatabase();let server,browser;try{
  server=await startServer(pool);const {base}=server;
  await createUser(pool,{username:'admin.recette',displayName:'Admin Recette',admin:true});
  await createUser(pool,{username:'marchand.recette',displayName:'Marchand Recette',roles:['merchant']});
  const admin=client(base), merchant=client(base);
  for(const [api,username] of [[admin,'admin.recette'],[merchant,'marchand.recette']]){
    const res=await api.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD});assert.equal(res.status,200,JSON.stringify(res.body));
  }
  browser=await chromium.launch({headless:true});
  const desktop=await browser.newContext({viewport:{width:1280,height:800}});
  await desktop.addCookies([{name:'md_session',value:admin.cookie.split('=')[1],url:base}]);
  const page=await desktop.newPage(); page.setDefaultTimeout(6000); page.on('pageerror', e=>console.error('NAVIGATEUR',e)); await page.goto(`${base}/admin/#/annonces`);
  await page.locator('#gestion-ticker [data-style] [name=enabled]').check();
  await page.locator('#gestion-ticker [data-message] [name=message]').fill('Contrôle de publication');
  await page.locator('#gestion-ticker').getByRole('button',{name:'Ajouter',exact:true}).click();
  await page.locator('#gestion-ticker').getByRole('button',{name:'Publier',exact:true}).click();
  await page.getByText('Bande publiée.',{exact:true}).waitFor();
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const home=await mobile.newPage();await home.goto(base);
  await home.locator('#public-ticker').getByText('Contrôle de publication',{exact:false}).waitFor();
  await page.locator('#gestion-ticker').getByRole('button',{name:'Suspendre',exact:true}).click();
  await page.getByText('Diffusion suspendue.',{exact:true}).waitFor();await home.reload();
  assert.equal(await home.locator('#public-ticker').innerText(),'');
  await mobile.addCookies([{name:'md_session',value:merchant.cookie.split('=')[1],url:base}]);
  // Charger les vrais scripts sur une page servie par l’application. Utiliser le panneau sans dépendre
  // de l’écran d’activation ni d’un établissement de démonstration.
  await home.goto(`${base}/espace/`); await home.waitForFunction(()=>!!window.MAINTENANCE_NOTICE);
  const w=await admin.post('/api/admin/maintenance',{title:'Maintenance recette',message:'Travaux en cours',blocking:true,startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+600000).toISOString(),targets:[{type:'role',value:'merchant'}],panel:{icon:'🚧',note:'À bientôt'}});
  assert.equal(w.status,201,JSON.stringify(w.body));
  await home.evaluate(()=>MAINTENANCE_NOTICE.demarrer());
  await home.getByRole('dialog',{name:'Maintenance de la plateforme'}).getByText('Travaux en cours').waitFor();
  await home.keyboard.press('Escape');assert.equal(await home.locator('dialog[open]').count(),1);
  assert.equal((await merchant.get('/api/admin/maintenance')).status,503);
  await page.goto(`${base}/admin/#/maintenance`);
  await page.getByRole('button',{name:'Détails',exact:true}).click();
  const group=page.locator('#form-exemption');
  await group.getByRole('searchbox').fill('Marchand Recette');
  await group.getByRole('button',{name:'Sélectionner tous',exact:true}).click();
  await group.getByRole('button',{name:'Autoriser sélectionnés',exact:true}).click();
  await page.getByRole('button',{name:'Confirmer',exact:true}).click();
  await page.getByText('1 compte(s) traité(s).',{exact:true}).waitFor();
  assert.equal((await merchant.get('/api/admin/maintenance')).status,403);
  await group.getByRole('searchbox').fill('Marchand Recette');
  await group.getByRole('button',{name:'Sélectionner tous',exact:true}).click();
  await group.getByRole('button',{name:'Bloquer sélectionnés',exact:true}).click();
  await page.getByRole('button',{name:'Confirmer',exact:true}).click();
  await page.getByText('1 compte(s) traité(s).',{exact:true}).waitFor();
  assert.equal((await merchant.get('/api/admin/maintenance')).status,503);
  assert.equal((await admin.post(`/api/admin/maintenance/${w.body.data.id}/complete`,{})).status,200);
  await home.getByRole('button',{name:'Vérifier la disponibilité'}).click();await home.locator('dialog[open]').waitFor({state:'hidden'});
  console.log('Chromium bureau / mobile émulé : publication administrateur, affichage public, suspension, blocage serveur, exemptions groupées, panneau et reprise vérifiés avec API réelle.');
}finally{if(browser)await browser.close();if(server)await server.close();await pool.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
