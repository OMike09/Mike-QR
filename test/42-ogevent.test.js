'use strict';
const {test}=require('node:test');
const A=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('OgEvent : 100 QR reconnus, prestations indépendantes, simultanéité et contrôle des accès',async()=>{
 const pool=await freshDatabase(),server=await startServer(pool);
 try{
  const log=async(name)=>{const id=await createUser(pool,{username:name,displayName:name,roles:['ogevent']});const c=client(server.base);A.equal((await c.post('/api/auth/login',{identifier:name,password:TEST_PASSWORD})).status,200);return {id,c};};
  const organizer=await log('ogevent.organisateur'),{c}=organizer,other=await log('ogevent.autre');
  const pdg=client(server.base);await createUser(pool,{username:'pdg.ogevent',displayName:'PDG',admin:true});await pdg.post('/api/auth/login',{identifier:'pdg.ogevent',password:TEST_PASSWORD});
  const publicUser=client(server.base);
  A.equal((await publicUser.post('/api/public/ogevent/applications',{username:'ogevent.inscription',name:'Agence Publique',manager:'Responsable Public',phone:'+2250701234567',location:'Abidjan',activity:'Congrès'})).status,202);
  A.equal((await publicUser.get('/api/admin/ogevent/applications')).status,401);
  const pending=(await pdg.get('/api/admin/ogevent/applications')).body.data.find(x=>x.username==='ogevent.inscription');A.equal(pending.status,'pending');
  const approved=await pdg.post(`/api/admin/ogevent/organizations/${pending.id}/approve`,{});A.equal(approved.status,200);A.match(approved.body.data.code,/^\d{6}$/);
  A.equal((await publicUser.post('/api/auth/ogevent/initial',{identifier:pending.username,code:approved.body.data.code})).status,200);
  A.equal((await c.post('/api/ogevent/events',{})).body.code,'OGEVENT_ORGANIZATION_REQUIRED');
  for(const account of [organizer,other]){
    const created=await account.c.post('/api/ogevent/organization',{name:'Agence événements',manager:'Responsable OG',phone:'+2250701234567',location:'Abidjan',activity:'Réceptions privées'});
    A.equal(created.status,201,JSON.stringify(created.body));A.equal(created.body.data.status,'pending');
    A.equal((await account.c.post('/api/ogevent/events',{})).status,403);
    A.equal((await pdg.post(`/api/admin/ogevent/organizations/${account.id}/approve`,{})).status,200);
  }
  const make=async(session,mode)=>{const r=await session.post('/api/ogevent/events',{name:'Soirée VIP',kind:'soiree',startsAt:'2028-01-01T18:00:00Z',endsAt:'2028-01-02T00:00:00Z',location:'Abidjan',guests:100,meals:100,drinks:100,mode});A.equal(r.status,201,JSON.stringify(r.body));return '/api/ogevent/events/'+r.body.data.id;};
  const path=await make(c,'reentry'), otherPath=await make(other.c,'no_reentry');
  const service=async(kind,label)=>{const r=await c.post(path+'/services',{kind,label});A.equal(r.status,201);return r.body.data.id;};
  const meal=await service('meal','Déjeuner'),drink=await service('drink','Eau');
  const gen=await c.post(path+'/participants',{count:100,services:[meal,drink]});A.equal(gen.status,201,JSON.stringify(gen.body));const lot=gen.body.data;A.equal(new Set(lot.map(x=>x.token)).size,100);
  for(const p of lot){const r=await c.post(path+'/scan',{token:p.token});A.equal(r.status,200);A.equal(r.body.data.participant.id,p.id);}
  const sharp=require('sharp'),jsQR=require('jsqr');
  for(const p of lot){const res=await fetch(server.base+path+`/participants/${p.id}/qr.svg`,{headers:{cookie:c.cookie}});A.equal(res.status,200);const {data,info}=await sharp(Buffer.from(await res.arrayBuffer())).resize(220).ensureAlpha().raw().toBuffer({resolveWithObject:true});A.equal(jsQR(new Uint8ClampedArray(data),info.width,info.height)?.data,p.token);}
  const agent=await c.post(path+'/agents/create',{username:'agent.ogevent',name:'Agent Repas',posts:['meal']});A.equal(agent.status,201,JSON.stringify(agent.body));
  const add=(username)=>c.post(path+'/agents/create',{username,name:'Agent Recette',posts:['meal']});
  const simultaneous=await Promise.all([add('agent.quota1'),add('agent.quota2')]);
  A.deepEqual(simultaneous.map(x=>x.status).sort(),[201,409]);
  A.equal(simultaneous.find(x=>x.status===409).body.code,'OGEVENT_AGENT_LIMIT');
  const limit=`/api/admin/ogevent/accounts/${organizer.id}/agent-limit`;
  A.equal((await other.c.post(limit,{maximum:3})).status,403);
  A.equal((await pdg.post(limit,{maximum:3})).status,200);
  const automatic=await add(undefined);A.equal(automatic.status,201,JSON.stringify(automatic.body));A.match(automatic.body.data.identifier,/^ID[0-9]+$/);
  const auto=client(server.base);const initialAgent=automatic.body.data;
  A.equal((await auto.post('/api/auth/password-reset/confirm',{token:initialAgent.code,password:TEST_PASSWORD})).status,200);
  A.equal((await auto.post('/api/auth/login',{identifier:initialAgent.identifier,password:TEST_PASSWORD})).status,200);
  const access=path+'/agents/'+initialAgent.id+'/access';
  const rotated=await c.post(access,{operation:'reset'});A.equal(rotated.status,200,JSON.stringify(rotated.body));A.notEqual(rotated.body.data.identifier,initialAgent.identifier);
  A.equal((await auto.get('/api/auth/me')).status,401);
  A.equal((await auto.post('/api/auth/password-reset/confirm',{token:rotated.body.data.code,password:TEST_PASSWORD})).status,200);
  A.equal((await auto.post('/api/auth/login',{identifier:rotated.body.data.identifier,password:TEST_PASSWORD})).status,200);
  A.equal((await pdg.get(limit)).body.data.used,3);
  A.equal((await c.post(access,{operation:'disable'})).status,200);
  A.equal((await auto.get('/api/auth/me')).status,401);
  A.equal((await pdg.get(limit)).body.data.used,2);
  const staff=client(server.base);A.equal((await staff.post('/api/auth/password-reset/confirm',{token:agent.body.data.code,password:TEST_PASSWORD})).status,200);
  const signed=await staff.post('/api/auth/login',{identifier:'agent.ogevent',password:TEST_PASSWORD});A.equal(signed.status,200);A.equal(signed.body.data.redirectTo,'/ogevent/');
  const p=lot[0];
  A.equal((await staff.post(path+'/actions',{participantId:p.id,action:'entry',requestKey:randomUUID()})).status,403);
  A.equal((await staff.post(path+'/actions',{participantId:p.id,serviceId:drink,action:'serve',requestKey:randomUUID()})).status,403);
  A.equal((await other.c.post(path+'/scan',{token:p.token})).status,404);
  A.equal((await other.c.post(otherPath+'/scan',{token:p.token})).body.data.code,'other_event');
  const action=(action,serviceId,requestKey=randomUUID())=>c.post(path+'/actions',{participantId:p.id,action,serviceId,requestKey});
  const served=await action('serve',drink);A.equal(served.status,200,JSON.stringify(served.body));A.ok(served.body.data.participant.services.find(x=>x.id===drink).served_at);A.equal(served.body.data.participant.services.find(x=>x.id===meal).served_at,null);
  const pair=await Promise.all([action('serve',meal),staff.post(path+'/actions',{participantId:p.id,serviceId:meal,action:'serve',requestKey:randomUUID()})]);A.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
  A.equal((await action('entry')).status,200);A.equal((await action('entry')).status,409);A.equal((await action('exit')).status,200);A.equal((await action('entry')).status,200);
  const audit=await pool.query(`SELECT count(*)::int AS n FROM og_history WHERE participant_id=$1 AND action='serve' AND outcome='ok'`,[p.id]);A.equal(audit.rows[0].n,2);
  const old=lot[1];const replaced=await c.post(path+`/participants/${old.id}/credential`,{mode:'replace'});A.equal(replaced.status,200);
  A.equal((await c.post(path+'/scan',{token:old.token})).body.data.code,'disabled');
  A.equal((await c.post(path+'/scan',{token:replaced.body.data.token})).status,200);
  A.equal((await c.post(path+'/scan',{token:'OG1.'+'A'.repeat(32)})).body.data.code,'unknown');
  const d=await c.get(path);A.equal(d.body.data.participants.total,100);A.equal(d.body.data.participants.inside,1);A.equal(d.body.data.distributions.find(x=>x.kind==='meal').served,1);
  A.equal((await staff.get(path+'/agent-activity')).status,403);
  const reports=await c.get(path+'/agent-activity');A.equal(reports.status,200,JSON.stringify(reports.body));
  const tracked=reports.body.data.find(x=>x.username==='agent.ogevent');A.equal(tracked.state,'active');A.ok([0,1].includes(tracked.validations));
  A.equal((await staff.post(path+'/scan',{token:p.token})).status,200);
  A.equal((await c.get(path+'/agent-activity')).body.data.find(x=>x.username==='agent.ogevent').scans,1);
  const history=await c.get(path+'/history');A.ok(history.body.data.find(x=>x.action==='serve'&&x.outcome==='ok'&&["Agent Repas","ogevent.organisateur"].includes(x.agent)));
  A.equal((await staff.get(path+'/history')).status,403);
  A.equal((await staff.post(path+`/participants/${p.id}/adjust`,{serviceId:meal,operation:'undo',reason:'Erreur de saisie'})).status,403);
  A.equal((await c.post(path+`/participants/${p.id}/adjust`,{serviceId:meal,operation:'undo',reason:'Erreur de saisie'})).status,200);
  A.equal((await c.get(path)).body.data.distributions.find(x=>x.kind==='meal').served,0);
  await c.post(path+'/settings',{mode:'no_reentry'});A.equal((await action('exit')).status,200);A.equal((await action('entry')).status,409);
  if(process.env.HOTEL_CHROMIUM==='1'){
   await pool.query('UPDATE users SET concurrent_session_limit=2 WHERE id=$1',[organizer.id]);
   const writer=client(server.base);A.equal((await writer.post('/api/auth/login',{identifier:'ogevent.organisateur',password:TEST_PASSWORD})).status,200);
   const browser=await require('playwright').chromium.launch();try{
    const ctx=await browser.newContext();const [name,value]=c.cookie.split('=');await ctx.addCookies([{name,value,url:server.base}]);
    const page=await ctx.newPage();await page.goto(server.base+'/ogevent/');await page.locator('#events').selectOption(path.split('/').at(-1));
    await page.getByRole('button',{name:'Historique',exact:true}).click();await page.locator('#log li').first().waitFor();
    await ctx.setOffline(true);const participant=lot[5];
    const entered=await writer.post(path+'/actions',{participantId:participant.id,action:'entry',requestKey:randomUUID()});A.equal(entered.status,200);
    const label='OG-'+String(entered.body.data.participant.reference).padStart(3,'0');const row=page.locator('#log li').filter({hasText:label}).filter({hasText:' · entry · '});A.equal(await row.count(),0);
    A.equal((await other.c.get(path+'/history?after=0')).status,404);
    await ctx.setOffline(false);await row.first().waitFor({timeout:10000});A.equal(await row.count(),1);
    await page.getByRole('button',{name:'Mes Agents',exact:true}).click();await page.locator('#agent-list li').first().waitFor();
    const teammate=await writer.post(path+'/agents/create',{username:'agent.sync42',name:'Agent synchronisé',posts:['entry']});A.equal(teammate.status,201,JSON.stringify(teammate.body));
    await page.locator('#agent-list').getByText(/Agent synchronisé/).waitFor({timeout:9500});
    await page.getByRole('button',{name:'Générer les QR Codes',exact:true}).first().click();await page.getByRole('button',{name:'Afficher les Cartes',exact:true}).click();
    await page.locator('#list-cards .card').first().waitFor();
    const extraCards=await writer.post(path+'/participants',{count:1,services:[meal],names:['Participant synchronisé']});A.equal(extraCards.status,201,JSON.stringify(extraCards.body));
    await page.locator('#list-cards').getByText(/Participant synchronisé/).waitFor({timeout:9500});
   }finally{await browser.close();}
  }
  const createdAccount=await pdg.post('/api/admin/ogevent/accounts',{username:'ogevent.nouveau',name:'Nouvel Organisateur',role:'ogevent'});
  A.equal(createdAccount.status,201,JSON.stringify(createdAccount.body));
  const initial=client(server.base),code=createdAccount.body.data.code;A.match(code,/^\d{6}$/);
  const loginInitial=()=>initial.post('/api/auth/ogevent/initial',{identifier:'ogevent.nouveau',code});
  const first=await loginInitial();A.equal(first.status,200,JSON.stringify(first.body));A.equal(first.body.data.redirectTo,'/ogevent/');
  A.equal((await loginInitial()).status,401);
  A.equal((await initial.get('/api/ogevent/events')).status,200);
  const pin=await initial.post('/api/ogevent/personal-pin',{pin:'075139'});A.equal(pin.status,200,JSON.stringify(pin.body));
  A.equal((await initial.post('/api/auth/logout',{})).status,200);
  const permanent=await client(server.base).post('/api/auth/login',{identifier:'ogevent.nouveau',password:'075139'});A.equal(permanent.status,200,JSON.stringify(permanent.body));
  A.equal((await pdg.get(path+'/history')).status,200);
  const thread='/api/ogevent/messages/'+organizer.id;
  A.equal((await c.post(thread,{body:'Bonjour administration'})).status,201);
  A.equal((await other.c.get(thread)).status,404);
  A.equal((await staff.get(thread)).status,403);
  A.equal((await pdg.get('/api/ogevent/messages/inbox')).body.data.unread,1);
  const incoming=(await pdg.get(thread)).body.data[0];A.equal(incoming.body,'Bonjour administration');
  A.equal((await pdg.post(thread+'/read',{through:incoming.id})).status,200);
  A.equal((await pdg.get('/api/ogevent/messages/inbox')).body.data.unread,0);
  A.equal((await pdg.post(thread,{body:'Réponse confidentielle'})).status,201);
  A.equal((await c.get('/api/ogevent/messages/inbox')).body.data.unread,1);
  A.equal((await c.get(thread)).body.data[0].body,'Réponse confidentielle');
  if(process.env.OGEVENT_BROWSER==='1'){
   const {chromium}=require('playwright'),browser=await chromium.launch();
   try{
    const open=async session=>{const context=await browser.newContext({viewport:{width:390,height:850},isMobile:true,hasTouch:true});await context.addCookies([{name:'md_session',value:session.cookie.split('=')[1],url:server.base}]);const page=await context.newPage();page.setDefaultTimeout(8500);await page.goto(server.base+'/ogevent/');await page.locator('#events option').nth(1).waitFor({state:'attached'});await page.locator('#events').selectOption(path.split('/').at(-1));return page;};
    const page=await open(staff);await page.getByRole('heading',{name:'Contrôle des Repas'}).waitFor();
    A.equal(await page.getByRole('button',{name:'Mes Agents'}).count(),0);
    A.equal(await page.getByRole('button',{name:'Contrôle des Boissons'}).count(),0);
    const image=await fetch(server.base+path+`/participants/${p.id}/qr.svg`,{headers:{cookie:c.cookie}});
    const cameraPng=await sharp(Buffer.from(await image.arrayBuffer())).resize(380).png().toBuffer();
    await page.evaluate(png=>{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;const ctx=canvas.getContext('2d');const img=new Image();img.src='data:image/png;base64,'+png;await img.decode();const frame=()=>{ctx.fillStyle='#fff';ctx.fillRect(0,0,640,480);ctx.drawImage(img,130,50,380,380);};frame();const stream=canvas.captureStream(12);const timer=setInterval(()=>{if(stream.getTracks().every(t=>t.readyState==='ended'))clearInterval(timer);else frame();},80);return stream;}});},cameraPng.toString('base64'));
    await page.getByRole('button',{name:'Ouvrir le Scanner'}).click();
    await page.getByText('Eau : DÉJÀ SERVI',{exact:true}).waitFor();await page.getByText('Déjeuner : À SERVIR',{exact:true}).waitFor();
    await page.getByRole('button',{name:'SERVIR LE REPAS',exact:true}).click();await page.getByText('Déjeuner : DÉJÀ SERVI',{exact:true}).waitFor();
    A.equal(await page.getByRole('button',{name:'SERVIR LE REPAS',exact:true}).count(),0);
    await page.getByRole('button',{name:'Participant suivant'}).click();await page.getByLabel('Nom ou référence').fill('OG-'+String(p.reference).padStart(3,'0'));await page.getByRole('button',{name:'Rechercher'}).click();await page.getByRole('button',{name:'OG-'+String(p.reference).padStart(3,'0'),exact:true}).click();await page.getByText('Déjeuner : DÉJÀ SERVI',{exact:true}).waitFor();
    A.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const org=await open(c);await org.getByRole('heading',{name:'Tableau de Bord'}).waitFor();await org.getByRole('button',{name:'Générer les QR Codes'}).click();await org.getByRole('button',{name:'Afficher les Cartes'}).click();await org.locator('.card').nth(99).waitFor({state:'attached'});
    await org.evaluate(()=>window.print=()=>{window.__printed=true;});await org.getByRole('button',{name:'Imprimer / Enregistrer en PDF'}).click();await org.waitForFunction(()=>window.__printed===true);
    await org.emulateMedia({media:'print'});const pdf=await org.pdf({format:'A4'});A.equal(pdf.subarray(0,4).toString(),'%PDF');A.ok(pdf.length>20000);
    console.log('Chromium 390 px : agent limité, scanner jsQR sur flux caméra simulé, boisson servie / repas disponible, repas atomique, recherche, 100 cartes et PDF.');
   }finally{await browser.close();}
  }

 }finally{await server.close();await pool.end();}
});
