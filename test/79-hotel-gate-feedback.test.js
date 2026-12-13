'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {chromium}=require('playwright');
test('Vigile : code futur valide en vert, refus en rouge, aucune modification du séjour',async()=>{
 const db=await freshDatabase();let s,b;try{
  const owner=await createUser(db,{username:'gate.owner.test',displayName:'Hôtel recette',roles:['merchant']});
  const guard=await createUser(db,{username:'gate.guard.test',displayName:'Vigile recette',roles:['hotel_employee']});
  const outsider=await createUser(db,{username:'gate.outside.test',displayName:'Hôtel tiers',roles:['merchant']});
  const row=async(q,v)=>(await db.query(q,v)).rows[0];
  const {id:v}=await row("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Vérification recette','gate-recette','hotel','active') RETURNING id",[owner]);
  const {id:w}=await row("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Autre vérification','gate-other','hotel','active') RETURNING id",[outsider]);
  await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status,permissions) VALUES($1,$2,'hotel_employee','active','{\"hotel.gate\":true,\"hotel_job\":\"security\"}')",[v,guard]);
  const room=async id=>(await row("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,'Chambre de recette',2,8000,'available') RETURNING id",[id])).id;
  const r=await room(v),foreign=await room(w);
  const stay=async(venue,roomId,ref,status,start,end)=>row("INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at) VALUES($1,$2,$3,'nightly',$4,now()+$5::interval,now()+$6::interval) RETURNING id",[venue,roomId,ref,status,start,end]);
  const upcoming=await stay(v,r,'HT-FUT123','confirmed','2 days','3 days');
  await stay(v,r,'HT-END123','confirmed','-2 days','-1 day');
  await stay(v,r,'HT-PEN123','pending','4 days','5 days');
  await stay(v,r,'HT-CAN123','cancelled','6 days','7 days');
  await stay(w,foreign,'HT-1234567890ABCDEF','confirmed','2 days','3 days');
  s=await startServer(db);const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:'gate.guard.test',password:TEST_PASSWORD})).status,200);
  const path='/api/venues/'+v+'/hotel/gate/verify';
  for(const code of ['HT-END123','HT-PEN123','HT-CAN123','HT-1234567890ABCDEF','???']){const q=await c.post(path,{code});A.equal(q.status,200);A.deepEqual(q.body.data,{valid:false});}
  b=await chromium.launch();const p=await b.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(9000);const [name,value]=c.cookie.split('=');await p.context().addCookies([{name,value,url:s.base}]);await p.goto(s.base+'/hotellerie/#entree');
  const input=p.getByLabel('Suite du code après HT-'),button=p.getByRole('button',{name:'Vérifier',exact:true}),status=p.locator('[data-gate-result]');
  await input.fill('fut123');await button.click();await status.getByText('✓ Code validé',{exact:true}).waitFor();A.equal(await status.evaluate(x=>getComputedStyle(x).color),'rgb(20, 83, 45)');
  A.equal((await row('SELECT checked_in_at FROM hotel_room_schedule WHERE id=$1',[upcoming.id])).checked_in_at,null);
  A.equal((await row('SELECT state FROM hotel_rooms WHERE id=$1',[r])).state,'available');
  await input.fill('HT-END123');await status.waitFor({state:'hidden'});await button.click();await status.getByText('✕ Code non valide',{exact:true}).waitFor();A.equal(await status.evaluate(x=>getComputedStyle(x).color),'rgb(153, 27, 27)');
  await p.route('**/hotel/gate/verify',route=>route.fulfill({status:503,json:{error:'Service temporairement indisponible.'}}));await button.click();await status.getByText('Vérification impossible',{exact:true}).waitFor();A.equal(await status.getAttribute('data-gate-result'),'error');
 }finally{await b?.close();await s?.close();await db.end();}
});
