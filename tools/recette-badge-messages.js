'use strict';
// Uniquement sur une base PostgreSQL jetable dédiée.
if(!/\/mikedigital_test_badge$/.test(process.env.DATABASE_URL_TEST||''))throw Error('Utiliser exclusivement mikedigital_test_badge');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('../test/helpers');
(async()=>{
 const pool=await freshDatabase(),server=await startServer(pool),{base}=server;
 let browser;
 try{
  browser=await chromium.launch();
  const roles=[['pdg',null,'/admin/'],['gestionnaire','platform_manager','/admin/'],['marchand','merchant','/espace/'],['gerant','venue_manager','/equipe/'],['serveur','waiter','/equipe/'],['fournisseur','supplier','/fournisseur/']];
  const ids={};for(const [name,role] of roles)ids[name]=await createUser(pool,{username:`badge.${name}`,displayName:`Badge ${name}`,roles:role?[role]:[],admin:name==='pdg'});
  const venue=(await pool.query(`INSERT INTO venues(owner_id,name,slug,venue_type,city,status) VALUES($1,'Badge boutique','badge-boutique','maquis','Abidjan','active') RETURNING id`,[ids.marchand])).rows[0].id;
  for(const [name,role] of roles.filter(([name])=>['gerant','serveur','gestionnaire'].includes(name)))await pool.query('INSERT INTO venue_members(venue_id,user_id,role_code) VALUES($1,$2,$3)',[venue,ids[name],role]);
  const supplier=(await pool.query("INSERT INTO venue_suppliers(venue_id,name) VALUES($1,'Badge Fournisseur') RETURNING id",[venue])).rows[0].id;
  await pool.query("INSERT INTO supplier_profiles(user_id,company,contact) VALUES($1,'Badge Fournisseur','Contact Badge')",[ids.fournisseur]);
  await pool.query('INSERT INTO supplier_account_links(user_id,supplier_id) VALUES($1,$2)',[ids.fournisseur,supplier]);
  const logins={};for(const [name] of roles){const c=client(base);const r=await c.post('/api/auth/login',{identifier:`badge.${name}`,password:TEST_PASSWORD});assert.equal(r.status,200,JSON.stringify(r.body));logins[name]=c;}
  const send=async(from,to)=>{const r=await logins[from].post('/api/messages',{venueId:venue,recipientId:ids[to],body:'Recette badge',key:randomUUID()});assert.ok([200,201].includes(r.status),JSON.stringify(r.body));};
  for(const [name,,path] of roles){
    const from=name==='pdg'?'marchand':name==='serveur'?'gerant':'pdg';
    const before=(await logins[name].get('/api/messages/unread')).body.data.count;assert.equal(before,0);
    await send(from,name);await send(from,name);
    for(const width of [390,1280]){
      const context=await browser.newContext({viewport:{width,height:850}});await context.addCookies([{name:'md_session',value:logins[name].cookie.split('=')[1],url:base}]);
      try{
        const page=await context.newPage();page.setDefaultTimeout(7000);await page.goto(base+path);
        const badge=page.locator('[data-badge-messages]');await page.waitForFunction(()=>document.querySelector('[data-badge-messages]')?.textContent==='2');
        if(!(await badge.isVisible())){const menu=page.locator('#burger');if(await menu.isVisible())await menu.click();}
        await badge.waitFor({state:"visible"});
        assert.equal(await badge.isVisible(),true);
        assert.match(await badge.evaluate(n=>n.parentElement.textContent),/Messages\s*2/);
        if(width===1280){await send(from,name);await page.waitForFunction(()=>document.querySelector('[data-badge-messages]')?.textContent==='3');
          const r=await logins[name].post('/api/messages/conversations/read',{peerId:ids[from],venueId:venue});assert.equal(r.status,200,JSON.stringify(r.body));
          await page.waitForFunction(()=>document.querySelector('[data-badge-messages]')?.hidden===true);
          const logout=page.getByRole('button',{name:'Se déconnecter',exact:true});
          if(!(await logout.isVisible())){const menu=page.locator('#burger');if(await menu.isVisible())await menu.click();}
          let dialogs=0;page.on('dialog',async dialogue=>{dialogs++;await dialogue.dismiss();});
          await Promise.all([page.waitForURL(base+'/'),logout.click()]);
          assert.equal(dialogs,0);
          assert.equal((await logins[name].get('/api/auth/me')).status,401);
          console.log(`OK ${name} : déconnexion directe et jeton refusé`);
          assert.equal((await logins[name].post("/api/auth/login",{identifier:`badge.${name}`,password:TEST_PASSWORD})).status,200);
        }
        console.log(`OK ${name} ${width}px : badge latéral et compteur en base`);
      }finally{await context.close();}
    }
  }
 }finally{await browser?.close();await server.close();await pool.end();}
})().catch(e=>{console.error(e);process.exitCode=1});
