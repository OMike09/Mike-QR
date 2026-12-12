'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Cartes comme Mes Tables : trois commandes visibles et actualisation sur ordinateur et téléphone',async()=>{
 const db=await freshDatabase();let s,b;
 try{
  const owner=await createUser(db,{username:'hotel.card.tests',displayName:'Hôtel recette',roles:['merchant']});
  const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel des Lagunes','hotel-cards-test','hotel','active') RETURNING id",[owner]);
  const {rows}=await db.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,'CHAMBRE 01',2,7000,'available'),($1,'CHAMBRE 02',2,7000,'occupied'),($1,'CHAMBRE 03',2,7000,'cleaning') RETURNING id,name",[v.id]);
  s=await startServer(db);const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:'hotel.card.tests',password:TEST_PASSWORD})).status,200);
  b=await require('playwright').chromium.launch();
  for(const [label,viewport] of [['ordinateur',{width:1440,height:900}],['telephone',{width:390,height:844}]]){
   const ctx=await b.newContext({viewport,isMobile:label==='telephone',hasTouch:label==='telephone'});const [name,value]=c.cookie.split('=');await ctx.addCookies([{name,value,url:s.base}]);
   const page=await ctx.newPage();await page.goto(s.base+'/hotellerie/#chambres');
   const card=page.locator('.carte-table[data-hotel-room="'+rows[0].id+'"]');await card.waitFor({timeout:8000});
   A.equal(await page.locator('.hotel-state-card').count(),3);
   for(const text of ['Disponible','Occupée','En nettoyage'])A.ok(await card.getByRole('button',{name:text,exact:true}).isVisible());
   A.equal(await card.locator('.pastille-statut').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(227, 245, 236)');
   A.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   if(process.env.HOTEL_CARDS_CAPTURE)await page.screenshot({path:process.env.HOTEL_CARDS_CAPTURE+'-'+label+'.png',fullPage:true});
   for(const [etat,caption] of [['occupied','Occupée'],['cleaning','En nettoyage'],['available','Disponible']]){
    await card.getByRole('button',{name:caption,exact:true}).click();await card.locator(`.pastille-statut[data-state="${etat}"]`).waitFor({timeout:6000});
    A.equal(await card.getByRole('button',{name:caption,exact:true}).getAttribute('aria-pressed'),'true');
   }
   if(label==='ordinateur'){
    A.equal((await c.post('/api/venues/'+v.id+'/hotel/rooms/'+rows[0].id+'/state',{state:'cleaning'})).status,200);
    await card.locator('.pastille-statut[data-state="cleaning"]').waitFor({timeout:8500});
    await c.post('/api/venues/'+v.id+'/hotel/rooms/'+rows[0].id+'/state',{state:'available'});
   }
   await ctx.close();
  }
 }finally{await b?.close();await s?.close();await db.end();}
});
