'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {chromium}=require('playwright');
test('Recherche exacte hors période, code désactivé à l’occupation et réactivation propriétaire seulement',async()=>{
 const db=await freshDatabase();let s,b;try{
  const user=(u,role)=>createUser(db,{username:u,displayName:u,roles:[role]});
  const owner=await user('codes.owner','merchant'),desk=await user('codes.desk','hotel_employee'),guard=await user('codes.guard','hotel_employee'),other=await user('codes.other','merchant');
  const row=async(q,args)=>(await db.query(q,args)).rows[0];
  const venue=async(o,n)=>(await row("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,$2,$3,'hotel','active') RETURNING id",[o,n,n])).id;
  const v=await venue(owner,'codes-hotel'),w=await venue(other,'codes-tiers');
  for(const [id,rights] of [[desk,{'hotel.reservations':true,'hotel.rooms':true}],[guard,{'hotel.gate':true}]])await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status,permissions) VALUES($1,$2,'hotel_employee','active',$3)",[v,id,rights]);
  const room=async(venue,n)=>(await row("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,$2,2,8000,'available') RETURNING id",[venue,n])).id;
  const r=await room(v,'Chambre 2'),r2=await room(v,'Chambre 3'),rf=await room(w,'Chambre tierce');
  const stay=async(venue,roomId,ref,a,z)=>row("INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at,guest_name) VALUES($1,$2,$3,'nightly','confirmed',now()+$4::interval,now()+$5::interval,'Client fictif') RETURNING id",[venue,roomId,ref,a,z]);
  const active=await stay(v,r,'HT-ACT123','-1 hour','2 hours');await stay(v,r,'HT-FAR123','90 days','91 days');
  await stay(v,r2,'HT-MAN123','-1 hour','3 hours');await stay(v,r2,'HT-END123','-3 days','-2 days');await stay(w,rf,'HT-OUT123','-1 hour','3 hours');
  s=await startServer(db);const login=async role=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:'codes.'+role,password:TEST_PASSWORD})).status,200);return c;};
  const own=await login('owner'),rec=await login('desk'),gate=await login('guard');const base='/api/venues/'+v+'/hotel',reactivate=base+'/settings/gate-code';const verify=async code=>(await gate.post(base+'/gate/verify',{code})).body.data.valid;
  A.equal(await verify('ACT123'),true);A.equal(await verify('FAR123'),true);
  A.equal((await rec.get(base+'/reservations?code=HT-OUT123')).body.data.length,0);A.equal((await gate.get(base+'/reservations?code=HT-FAR123')).status,403);
  b=await chromium.launch();const pageFor=async(c,url)=>{const p=await b.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(10000);const [name,value]=c.cookie.split('=');await p.context().addCookies([{name,value,url:s.base}]);await p.goto(s.base+'/hotellerie/#'+url);return p;};
  const p=await pageFor(rec,'reservations');await p.getByRole('button',{name:'Ajouter une réservation'}).waitFor();await p.getByRole('searchbox',{name:'Code de réservation'}).fill('HT-FAR123');await p.getByRole('button',{name:'Rechercher',exact:true}).click();await p.getByText('Réservation trouvée.',{exact:true}).waitFor();const card=p.locator('[data-detail-card]');await card.getByText('Chambre 2 · HT-FAR123',{exact:true}).waitFor();await card.getByText('Code d’entrée valide.',{exact:true}).waitFor();A.equal(await card.count(),1);
  await p.getByRole('searchbox',{name:'Code de réservation'}).fill('HT-ACT123');await p.getByRole('button',{name:'Rechercher',exact:true}).click();await card.getByText('Chambre 2 · HT-ACT123',{exact:true}).waitFor();
  A.deepEqual(await card.locator('.hotel-actions button').allTextContents().then(a=>a.slice(0,3)),['Arrivée','Départ','Annuler']);
  await card.getByRole('button',{name:'Arrivée',exact:true}).click();await card.getByText('Arrivée et remise de clé enregistrées. Chambre occupée.',{exact:true}).waitFor();
  const prior=(await row('SELECT ends_at FROM hotel_room_schedule WHERE id=$1',[active.id])).ends_at;
  await card.getByText('Prolonger le séjour',{exact:true}).click();await card.getByRole('button',{name:'Enregistrer la prolongation'}).click();await card.getByText('Prolongation enregistrée.',{exact:true}).waitFor();
  A.ok(Math.abs((await row('SELECT ends_at FROM hotel_room_schedule WHERE id=$1',[active.id])).ends_at-prior-3600000)<1000);

  A.equal(await verify('ACT123'),false);A.equal(await verify('FAR123'),true);
  A.equal((await rec.put(reactivate,{code:'ACT123'})).status,403);A.equal((await gate.put(reactivate,{code:'ACT123'})).status,403);A.equal((await own.put(reactivate,{code:'OUT123'})).status,404);A.equal((await own.put(reactivate,{code:'END123'})).status,409);
  const settings=await pageFor(own,'parametres');await settings.getByLabel('Code à réactiver').fill('HT-ACT123');settings.once('dialog',d=>d.accept());await settings.getByRole('button',{name:'Réactiver le code'}).click();await settings.getByText('Code réactivé.',{exact:true}).waitFor();A.equal(await verify('ACT123'),true);
  A.equal((await row('SELECT state FROM hotel_rooms WHERE id=$1',[r])).state,'occupied');
  p.once('dialog',d=>d.accept());await card.getByRole('button',{name:'Départ',exact:true}).click();await card.getByText('Départ enregistré. Chambre en nettoyage.',{exact:true}).waitFor();A.equal(await verify('ACT123'),false);A.equal((await own.put(reactivate,{code:'ACT123'})).status,409);
  A.equal((await own.post(base+'/rooms/'+r2+'/state',{state:'occupied'})).status,200);A.equal(await verify('MAN123'),false);
  A.equal((await own.post(base+'/rooms/'+r2+'/state',{state:'available'})).status,200);A.equal(await verify('MAN123'),false);
  A.equal(Number((await row("SELECT count(*)::int AS n FROM audit_log WHERE action='hotel.gate_reactivated' AND venue_id=$1",[v])).n),1);
 }finally{await b?.close();await s?.close();await db.end();}
});
