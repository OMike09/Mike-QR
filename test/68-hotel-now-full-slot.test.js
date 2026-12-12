'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client}=require('./helpers');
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
 }finally{await s?.close();await db.end();}
});
