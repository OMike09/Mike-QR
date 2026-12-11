'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Hôtellerie : inscription existante et exclusion des confirmations concurrentes',async()=>{
 const pool=await freshDatabase();let s;
 try{
  s=await startServer(pool);const c=client(s.base),opts=await c.get('/api/public/registration/options');
  A.deepEqual(opts.body.data.types,['maquis','bar','restaurant','hotel']);
  const r=await c.post('/api/public/registration',{venueName:'Hôtel de recette',venueType:'hotel',city:'Abidjan',ownerName:'Responsable recette',phone:'0708123456',password:TEST_PASSWORD});
  A.equal(r.status,201,JSON.stringify(r.body));
  const {rows:[inscrit]}=await pool.query("SELECT id,owner_id,slug,venue_type,status FROM venues WHERE name='Hôtel de recette'");A.equal(inscrit.venue_type,'hotel');A.equal(inscrit.status,'pending');
  A.equal((await pool.query('SELECT * FROM hotel_activities WHERE venue_id=$1',[inscrit.id])).rowCount,0);
  await createUser(pool,{username:'pdg.hotel.fondation',displayName:'PDG recette',admin:true});
  const admin=client(s.base);A.equal((await admin.post('/api/auth/login',{identifier:'pdg.hotel.fondation',password:TEST_PASSWORD})).status,200);
  A.equal((await admin.get('/api/admin/hotel/registrations')).body.data[0].owner_id,inscrit.owner_id);
  const validation=await admin.post('/api/admin/merchants/'+inscrit.owner_id+'/status',{status:'active'});A.equal(validation.status,200,JSON.stringify(validation.body));
  A.deepEqual((await admin.get('/api/admin/hotel/registrations')).body.data,[]);
  A.equal((await c.get('/api/public/hotel/'+inscrit.slug)).status,200);
  A.equal((await pool.query('SELECT * FROM hotel_activities WHERE venue_id=$1',[inscrit.id])).rowCount,1);
  const owner=await createUser(pool,{username:'bar.recette',displayName:'Bar recette',roles:['merchant']});
  const {rows:[v]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Bar recette','bar-hotel-recette','bar','active') RETURNING id",[owner]);
  await pool.query('INSERT INTO hotel_activities(venue_id) VALUES($1)',[v.id]);
  A.equal((await pool.query('SELECT venue_type FROM venues WHERE id=$1',[v.id])).rows[0].venue_type,'bar');
  const {rows:[room]}=await pool.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof) VALUES($1,'101',2,25000) RETURNING id",[v.id]);
  const insert=(ref,state,kind,start,end)=>pool.query('INSERT INTO hotel_room_schedule(venue_id,room_id,reference,state,kind,starts_at,ends_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[v.id,room.id,ref,state,kind,start,end]);
  const a='2030-06-01T14:00:00Z',b='2030-06-02T11:00:00Z',c2='2030-06-02T12:00:00Z';
  await insert('NUIT','pending','nightly',a,b);await insert('HEURE','pending','hourly',a,c2);
  const confirmer=ref=>pool.query("UPDATE hotel_room_schedule SET state='confirmed' WHERE reference=$1",[ref]);
  const essais=await Promise.allSettled([confirmer('NUIT'),confirmer('HEURE')]);
  A.equal(essais.filter(x=>x.status==='fulfilled').length,1);A.equal(essais.find(x=>x.status==='rejected').reason.code,'23P01');
  await A.rejects(insert('BLOC','confirmed','block',a,b),{code:'23P01'});
  await pool.query("UPDATE hotel_room_schedule SET state='cancelled' WHERE state='confirmed'");
  await insert('BLOC','confirmed','block',a,b);await insert('SUIVANT','confirmed','hourly',b,c2);
 }finally{await s?.close();await pool.end();}
});
