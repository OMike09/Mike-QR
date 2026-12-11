'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Hôtellerie : destination de connexion et espace autonome autorisé',async()=>{
 const db=await freshDatabase();let s,browser;
 try{
 const hotel=await createUser(db,{username:'hotel.autonome',displayName:'Hôtel autonome',roles:['merchant']});
 const bar=await createUser(db,{username:'bar.multiactivite',displayName:'Bar multi-activités',roles:['merchant']});
 const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel des Lagunes','hotel-lagunes','hotel','active') RETURNING id",[hotel]);
 const {rows:[w]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Bar recette','bar-recette','bar','active') RETURNING id",[bar]);
 for(const [label,state,price] of [['101','available',27000],['102','available',27000],['201','occupied',35000],['202','cleaning',35000],['Suite Lagoon','available',65000],['Suite 302','unavailable',65000]])await db.query('INSERT INTO hotel_rooms(venue_id,name,state,capacity,nightly_xof) VALUES($1,$2,$3,2,$4)',[v.id,label,state,price]);
 s=await startServer(db);
 const login=async(identifier)=>{const c=client(s.base);const r=await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD});A.equal(r.status,200);return [c,r.body.data.redirectTo];};
 const [c,redirect]=await login('hotel.autonome');A.equal(redirect,'/hotellerie/');
 const [barClient,barSeul]=await login('bar.multiactivite');A.equal(barSeul,'/espace/');await barClient.post('/api/auth/logout',{});
 await db.query('INSERT INTO hotel_activities(venue_id) VALUES($1)',[w.id]);
 const [mix,choix]=await login('bar.multiactivite');A.equal(choix,'/activites/');
 A.deepEqual((await c.get('/api/hotel/workspaces')).body.data.map(x=>x.id),[v.id]);
 A.deepEqual((await mix.get('/api/hotel/workspaces')).body.data.map(x=>x.id),[w.id]);
 if(process.env.HOTEL_CHROMIUM==='1'){
  browser=await require('playwright').chromium.launch();
  for(const width of [390,768,1280]){
   const ctx=await browser.newContext({viewport:{width,height:900}});const [name,...value]=c.cookie.split('=');await ctx.addCookies([{name,value:value.join('='),url:s.base}]);const page=await ctx.newPage();
   await page.goto(s.base+redirect);await page.getByRole('heading',{name:'Hôtel des Lagunes'}).waitFor({timeout:7000});
   if(process.env.HOTEL_SCREENSHOTS){const dir=process.env.HOTEL_SCREENSHOTS;require('node:fs').mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/hotel-'+width+'.png',fullPage:true});}
   A.ok(!(await page.locator('nav').innerText()).match(/Produits|Boissons|Commandes de tables|Stocks/));
   const menu=page.getByRole('button',{name:'Ouvrir le menu'});const goto=async name=>{if(width<=900)await menu.click();await page.getByRole('navigation').getByRole('link',{name,exact:true}).click();if(width<=900)A.equal(await menu.getAttribute('aria-expanded'),'false');};
   A.deepEqual(await page.locator('nav a').allTextContents().then(xs=>xs.slice(-2)),['Mon Hôtel','Paramètres']);
   await goto('Mon Hôtel');await page.getByRole('heading',{name:'Fiche de l’établissement',exact:true}).waitFor();
   if(width===1280){
    const image=await require('sharp')({create:{width:96,height:96,channels:3,background:'#106e59'}}).png().toBuffer();
    for(const name of ['logo','cover'])await page.locator(`[data-${name}] input[type=file]`).setInputFiles({name:'image.png',mimeType:'image/png',buffer:image});
    await page.getByAltText('Aperçu de la nouvelle image').nth(1).waitFor();await page.getByRole('button',{name:'Enregistrer les modifications'}).click();await page.getByText('Votre fiche est enregistrée.',{exact:true}).waitFor({timeout:7000});
    const profile=(await c.get('/api/venues/'+v.id+'/hotel/profile')).body.data;A.match(profile.logoUrl,/^\/api\/media\//);A.match(profile.photos[0],/^\/api\/media\//);
    if(process.env.HOTEL_PROFILE_VISUAL)await page.screenshot({path:process.env.HOTEL_PROFILE_VISUAL,fullPage:true});
    const publicPage=await ctx.newPage();await publicPage.goto(new URL(await page.getByRole('link',{name:'Voir la page publique'}).getAttribute('href'),s.base).href);await publicPage.locator('.arrival-hotel-logo').waitFor();await publicPage.close();
   }
   await goto('Paramètres');await page.getByRole('heading',{name:'Horaires de l’hôtel'}).waitFor();
   await goto('Mes chambres');await page.getByRole('button',{name:'Ajouter une chambre'}).waitFor({timeout:7000});
   if(width===1280){
    await db.query('UPDATE users SET concurrent_session_limit=2 WHERE id=$1',[hotel]);
    const [writer]=await login('hotel.autonome');const roomsPath='/api/venues/'+v.id+'/hotel/rooms';
    A.equal((await mix.get(roomsPath)).status,404);
    const create=async name=>A.equal((await writer.post(roomsPath,{name,capacity:2,nightlyXof:23000,state:'available'})).status,201);
    await create('synchro 701');await page.getByText('Chambre synchro 701',{exact:true}).waitFor({timeout:8500});
    await ctx.setOffline(true);await create('synchro 702');A.equal(await page.getByText('Chambre synchro 702',{exact:true}).count(),0);
    await ctx.setOffline(false);await page.getByText('Chambre synchro 702',{exact:true}).waitFor({timeout:8500});
    await goto('Calendrier des disponibilités');await page.locator('[data-calendrier] h3').waitFor({timeout:8000});
    const room=(await writer.get(roomsPath)).body.data.rooms.find(x=>x.name==='101');
    const start=new Date(Date.now()+3600000),end=new Date(+start+3600000);
    await ctx.setOffline(true);
    A.equal((await writer.post('/api/venues/'+v.id+'/hotel/blocks',{roomId:room.id,startsAt:start.toISOString().replace(/\.\d{3}Z$/,"Z"),endsAt:end.toISOString().replace(/\.\d{3}Z$/,"Z"),reason:'Entretien synchronisé'})).status,201);
    A.equal(await page.getByText('Blocage : Entretien synchronisé',{exact:true}).count(),0);
    await ctx.setOffline(false);await page.getByText('Blocage : Entretien synchronisé',{exact:true}).waitFor({timeout:9000});
   }
   const pages=[['Arrivées et départs','Arrivées et départs'],['Clients','Clients'],['Services de l’hôtel','Services de l’hôtel'],['Personnel','Personnel de l’hôtel'],['Tarifs et promotions','Tarifs et promotions'],['Paiements et recettes','Paiements et recettes'],['Dépenses','Dépenses'],['Rapports et statistiques','Rapports et statistiques'],['Notifications','Notifications']];
   for(const [link,title] of pages){await goto(link);await page.getByRole('heading',{name:title,exact:true}).waitFor({timeout:7000});}
   const download=page.waitForEvent('download',{timeout:7000});await goto('Rapports et statistiques');await page.getByRole('button',{name:'Exporter en CSV'}).click();A.match((await download).suggestedFilename(),/^rapport-hotel-.*\.csv$/);
   await ctx.close();
  }
 }
 }finally{await browser?.close();await s?.close();await db.end();}
});
