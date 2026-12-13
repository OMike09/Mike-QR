'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {chromium}=require('playwright');
test('Arrivée Hôtel : refus expliqué sous le bouton et arrivée valide persistée',async()=>{
 const db=await freshDatabase();let s,b;try{
  const id=await createUser(db,{username:'arrivee.recette',displayName:'Propriétaire',roles:['merchant']});
  const row=async(sql,args)=>(await db.query(sql,args)).rows[0];
  const v=await row("INSERT INTO venues(owner_id,name,slug,venue_type,status,timezone) VALUES($1,'Hôtel de recette','hotel-arrivee-feedback','hotel','active','Africa/Abidjan') RETURNING id",[id]);
  const room=await row("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,'Chambre 2',2,10000,'available') RETURNING id",[v.id]);
  const future=await row("INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at) VALUES($1,$2,'HT-REC002','hourly','confirmed',now()+interval '15 minutes',now()+interval '45 minutes') RETURNING id",[v.id,room.id]);
  s=await startServer(db);const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:'arrivee.recette',password:TEST_PASSWORD})).status,200);
  const arrival='/api/venues/'+v.id+'/hotel/reception/'+future.id+'/arrival';
  const early=await c.post(arrival,{});A.equal(early.status,409);A.equal(early.body.code,'HOTEL_ARRIVAL_TOO_EARLY');
  b=await chromium.launch();const page=await b.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);const [name,value]=c.cookie.split('=');await page.context().addCookies([{name,value,url:s.base}]);
  await page.goto(s.base+'/hotellerie/#reception');
  const start=await row("SELECT (starts_at AT TIME ZONE 'Africa/Abidjan')::date::text AS day FROM hotel_room_schedule WHERE id=$1",[future.id]);
  await page.getByLabel('Date de réception').fill(start.day);await page.getByRole('button',{name:'Afficher',exact:true}).click();
  const card=page.locator('[data-reference="HT-REC002"]'),btn=card.getByRole('button',{name:'Enregistrer l’arrivée'}),notice=card.locator('[data-reception-feedback]');
  await card.locator('[data-reception-hint]').getByText(/avant le .*heure de l’hôtel/).waitFor();
  await btn.click();await notice.getByText(/avant le .*heure de l’hôtel/).waitFor();A.equal(await page.locator('[data-klean-confirmation]').count(),0);
  A.equal((await row('SELECT checked_in_at FROM hotel_room_schedule WHERE id=$1',[future.id])).checked_in_at,null);
  await db.query("UPDATE hotel_room_schedule SET starts_at=now()-interval '80 minutes',ends_at=now()-interval '40 minutes' WHERE id=$1",[future.id]);
  A.equal((await c.post(arrival,{})).body.code,'HOTEL_ARRIVAL_ENDED');
  await db.query("UPDATE hotel_room_schedule SET starts_at=now()-interval '30 minutes',ends_at=now()+interval '30 minutes' WHERE id=$1",[future.id]);
  await db.query("UPDATE hotel_rooms SET state='cleaning' WHERE id=$1",[room.id]);await btn.click();await notice.getByText(/encore en nettoyage/).waitFor();
  await db.query("UPDATE hotel_rooms SET state='available' WHERE id=$1",[room.id]);
  const from=await row("SELECT (starts_at AT TIME ZONE 'Africa/Abidjan')::date::text AS day FROM hotel_room_schedule WHERE id=$1",[future.id]);
  await page.getByLabel('Date de réception').fill(from.day);await page.getByRole('button',{name:'Afficher',exact:true}).click();await btn.click();
  await page.getByText('Arrivée enregistrée.',{exact:true}).waitFor();await card.getByText('Sur place',{exact:true}).waitFor();await card.locator('[data-reception-hint]').getByText('Le départ met la chambre en nettoyage.',{exact:true}).waitFor();
  A.equal((await row('SELECT state FROM hotel_rooms WHERE id=$1',[room.id])).state,'occupied');
  A.ok((await row('SELECT checked_in_at FROM hotel_room_schedule WHERE id=$1',[future.id])).checked_in_at);
  A.equal((await c.post(arrival,{})).body.code,'HOTEL_ARRIVAL_ALREADY_RECORDED');
 }finally{await b?.close();await s?.close();await db.end();}
});
