'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Disponible maintenant couvre toute la nuit, sans occupation, blocage futur ou fenêtre trop courte',async()=>{
 const db=await freshDatabase();let s;
 try{
  const owner=await createUser(db,{username:'hotel.full.slot',displayName:'Hôtel test',roles:['merchant']});
  const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel créneau','hotel-cre-neau','hotel','active') RETURNING id",[owner]);
  const {rows:r}=await db.query(`INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state,book_until) VALUES
   ($1,'Libre',2,20000,'available',NULL),($1,'Occupée',2,20000,'occupied',NULL),($1,'Bloquée plus tard',2,20000,'available',NULL),($1,'Fenêtre courte',2,20000,'available',now()+interval '5 min') RETURNING id,name`,[v.id]);
  await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at) VALUES ($1,$2,'BLOCK-TEST','block','confirmed',now()+interval '10 min',now()+interval '15 min')`,[v.id,r.find(x=>x.name==='Bloquée plus tard').id]);
  s=await startServer(db);const api=client(s.base),result=await api.get('/api/public/hotel/hotel-cre-neau/available-now');A.equal(result.status,200,JSON.stringify(result.body));
  A.deepEqual(result.body.data.rooms.map(x=>x.name),['Libre']);A.ok(Date.parse(result.body.data.slot.ends_at)>Date.parse(result.body.data.slot.starts_at));
  const gestion=client(s.base);A.equal((await gestion.post('/api/auth/login',{identifier:'hotel.full.slot',password:TEST_PASSWORD})).status,200);
  const occupied=r.find(x=>x.name==='Occupée'),action='/api/venues/'+v.id+'/hotel/rooms/'+occupied.id+'/make-available';
  A.equal((await api.post(action,{})).status,401);
  await db.query(`INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,checked_in_at) VALUES ($1,$2,'SEJOUR-TEST','nightly','confirmed',now()-interval '1 hour',now()+interval '1 hour',now()-interval '30 min')`,[v.id,occupied.id]);
  const refus=await gestion.post(action,{});A.equal(refus.status,409);A.equal(refus.body.code,'HOTEL_CHECKOUT_REQUIRED');
  await db.query("UPDATE hotel_room_schedule SET checked_out_at=now(),ends_at=now(),state='completed' WHERE reference='SEJOUR-TEST'");
  A.equal((await gestion.post(action,{})).body.data.state,'available');
  A.equal((await gestion.post(action,{})).status,200);
  const refreshed=await api.get('/api/public/hotel/hotel-cre-neau/available-now');A.ok(refreshed.body.data.rooms.some(x=>x.id===occupied.id));
  const slot=refreshed.body.data.slot,roomId=r.find(x=>x.name==='Bloquée plus tard').id;
  const day=slot.arrival_day,depart=slot.departure_day;
  await db.query("UPDATE hotel_activities SET check_in='00:00' WHERE venue_id=$1",[v.id]);
  const conflict=await api.post('/api/public/hotel/hotel-cre-neau/quote',{roomId,kind:'nightly',startsAt:day+'T00:00:00Z',endsAt:depart+'T11:00:00Z'});
  A.equal(conflict.status,409);A.equal(conflict.body.code,'HOTEL_OVERLAP');A.match(conflict.body.error,/Cette chambre/);
 }finally{await s?.close();await db.end();}
});
