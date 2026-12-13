'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {mkdtemp,readdir,symlink,rm}=require('node:fs/promises');
const {join,resolve}=require('node:path');const {tmpdir}=require('node:os');
const {emptyDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {migrate}=require('../src/db/migrate');const {chromium}=require('playwright');
test('Hôtel : conservation des affectations, trois chambres et personnel partagé avec la réception',async()=>{
 const db=await emptyDatabase(),dir=await mkdtemp(join(tmpdir(),'klean-migrate-'));let s,b;
 try{
  const migrations=resolve(__dirname,'../src/db/migrations');for(const f of await readdir(migrations))if(/^0[0-9]{2}_/.test(f)&&Number(f.slice(0,3))<=93)await symlink(join(migrations,f),join(dir,f));await migrate(db,{dir});
  const owner=await createUser(db,{username:'affect.owner',displayName:'Propriétaire pilote',roles:['merchant']});
  const other=await createUser(db,{username:'affect.other',displayName:'Autre propriétaire',roles:['merchant']});
  const venue=async(o,n)=>(await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,$2,$3,'hotel','active') RETURNING id",[o,n,n.toLowerCase().replace(/ /g,'-')])).rows[0].id;
  const v=await venue(owner,'Hotel Commun'),vf=await venue(other,'Hotel Autre');
  const staff=async(name,rights,place=v)=>{const username='staff.'+name.toLowerCase(),id=await createUser(db,{username,displayName:name,roles:['hotel_employee']});await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status,permissions) VALUES($1,$2,'hotel_employee','active',$3)",[place,id,rights]);return {id,username};};
  const ada=await staff('Aline',{'hotel.cleaning':true,hotel_title:'Femme de chambre'}),ben=await staff('Bruno',{'hotel.cleaning':true,hotel_title:'Entretien'}),desk=await staff('Celine',{'hotel.rooms':true,'hotel.reservations':true,hotel_title:'Réceptionniste'}),outsider=await staff('Damien',{'hotel.cleaning':true},vf);
  const {rows:rooms}=await db.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) SELECT $1,'Test '||n,2,8000,'cleaning' FROM generate_series(1,3) n RETURNING id,name",[v]);const [one,two,three]=rooms.map(x=>x.id);
  await db.query('INSERT INTO hotel_housekeeping(venue_id,room_id,user_id) VALUES($1,$2,$3)',[v,two,ada.id]);await migrate(db);
  const saved=await db.query('SELECT user_id FROM hotel_housekeeping WHERE room_id=$1',[two]);A.deepEqual(saved.rows,[{user_id:ada.id}]);
  s=await startServer(db);const login=async username=>{const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);return c;};
  const root=await login('affect.owner'),a=await login(ada.username),otherAgent=await login(ben.username),reception=await login(desk.username);
  const path=`/api/venues/${v}/hotel/housekeeping`,batch=path+'/assignments';
  A.equal((await reception.put(batch,{assignments:[{roomId:two,userIds:[desk.id]}]})).status,403);
  const rejected=await root.put(batch,{assignments:[{roomId:one,userIds:[ada.id]},{roomId:three,userIds:[outsider.id]}]});A.equal(rejected.status,400);A.deepEqual((await a.get(path)).body.data.map(x=>x.id),[two]);
  const pageFor=async(c,w)=>{const p=await b.newPage({viewport:{width:w,height:844}});p.setDefaultTimeout(10500);const [name,value]=c.cookie.split('=');await p.context().addCookies([{name,value,url:s.base}]);return p;};
  if(process.env.HOTEL_CHROMIUM==='1'){
   b=await chromium.launch();const p=await pageFor(root,390);await p.goto(s.base+'/hotellerie/#personnel');
   for(let i=1;i<=3;i++){const card=p.locator('[data-assignment]').filter({hasText:'Chambre Test '+i});await card.locator('summary').click();await card.getByRole('checkbox',{name:/Aline/}).check();if(i===2){await card.getByRole('checkbox',{name:/Bruno/}).check();await card.getByRole('checkbox',{name:/Celine/}).check();}}
   await p.getByRole('button',{name:'Enregistrer les affectations'}).click();await p.getByText('Affectations enregistrées pour 3 chambre(s).',{exact:true}).waitFor();
   await p.locator('[data-klean-confirmation]').getByText('Affectations enregistrées.',{exact:true}).waitFor();
   const r=await pageFor(reception,390);await r.goto(s.base+'/hotellerie/#entretien');await r.getByRole('heading',{name:'Chambre Test 2',exact:true}).waitFor();A.equal(await r.getByRole('button',{name:'Marquer disponible'}).count(),0);
   const maid=await pageFor(a,390);await maid.goto(s.base+'/hotellerie/#entretien');for(let i=1;i<=3;i++)await maid.getByRole('heading',{name:'Chambre Test '+i,exact:true}).waitFor();await maid.locator('article').filter({hasText:'Chambre Test 2'}).getByRole('button',{name:'Marquer disponible'}).click();await r.getByText('Disponible',{exact:true}).waitFor();
  }else{
   A.equal((await root.put(batch,{assignments:[{roomId:one,userIds:[ada.id]},{roomId:two,userIds:[ada.id,ben.id,desk.id]},{roomId:three,userIds:[ada.id]}]})).status,200);
   A.equal((await a.put(path+'/'+two,{state:'available'})).status,200);
  }
  A.deepEqual((await a.get(path)).body.data.map(x=>x.id),[one,two,three]);A.deepEqual((await otherAgent.get(path)).body.data.map(x=>x.id),[two]);
  A.deepEqual((await reception.get(path)).body.data,[{id:two,name:'Test 2',state:'available',can_clean:false}]);
  A.equal((await reception.put(path+'/'+two,{state:'cleaning'})).status,403);
  A.equal((await otherAgent.put(path+'/'+one,{state:'available'})).status,404);
  A.equal((await root.put(batch,{assignments:[{roomId:two,userIds:[ada.id,desk.id]}]})).status,200);
  A.deepEqual((await otherAgent.get(path)).body.data,[]);
  A.deepEqual((await a.get(path)).body.data.map(x=>x.id),[one,two,three]);
 }finally{await b?.close();await s?.close();await db.end();await rm(dir,{recursive:true,force:true});}
});
