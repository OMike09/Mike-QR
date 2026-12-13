'use strict';
const A=require('node:assert/strict');
const {test}=require('node:test');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {chromium}=require('playwright');
test('Jèko : préparation propriétaire, isolation par établissement et aucun encaissement',async()=>{
 const db=await freshDatabase();let s,b;
 try{
  const user=(username,role)=>createUser(db,{username,displayName:username,roles:[role]});
  const owner=await user('jeko.pilote','merchant'),other=await user('jeko.autre','merchant'),staff=await user('jeko.agent','hotel_employee');
  async function venue(o,name,type){const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,$2,$3,$4,'active') RETURNING id",[o,name,name.toLowerCase().replace(/ /g,'-'),type]);return v.id;}
  const bar=await venue(owner,'Bar Jeko','bar'),hotel=await venue(owner,'Hotel Jeko','hotel'),second=await venue(owner,'Second Hotel Jeko','hotel'),foreign=await venue(other,'Bar Autre','bar');
  await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status,permissions) VALUES($1,$2,'hotel_employee','active',$3)",[hotel,staff,{'hotel.rooms':true,'hotel.reservations':true,hotel_job:'reception'}]);
  s=await startServer(db);
  async function login(username){const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);return c;}
  const c=await login('jeko.pilote'),agent=await login('jeko.agent');const path=id=>'/api/venues/'+id+'/jeko/setup';
  A.equal((await client(s.base).get(path(bar))).status,401);A.equal((await c.get(path(foreign))).status,404);A.equal((await agent.get(path(hotel))).status,403);A.equal((await c.get(path('bad'))).status,400);
  for(const [id,name] of [[bar,'Bar Jeko'],[hotel,'Hotel Jeko'],[second,'Second Hotel Jeko']]){const r=await c.get(path(id));A.equal(r.status,200);A.deepEqual(r.body.data,{venueId:id,venueName:name,provider:'jeko',status:'not_connected',setupAvailable:false,checkoutEnabled:false,payoutEnabled:false});A.ok([404,405].includes((await c.post(path(id),{})).status));}
  b=await chromium.launch();const [name,value]=c.cookie.split('=');const page=await b.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(8000);await page.context().addCookies([{name,value,url:s.base}]);
  const outbound=[];page.on('request',r=>{if(new URL(r.url()).hostname.endsWith('jeko.africa'))outbound.push(r.url());});
  for(const [url,label] of [['/espace/#/parametres','Bar Jeko'],['/hotellerie/?hotel='+hotel+'#parametres','Hotel Jeko'],['/hotellerie/?hotel='+second+'#parametres','Second Hotel Jeko']]){
   await page.goto(s.base+url);const section=page.locator('[data-jeko-setup]');await section.getByText('Non connecté',{exact:true}).waitFor();await section.getByText(label,{exact:true}).waitFor();
   const existing=section.getByText('J’ai déjà un compte Jèko',{exact:true});await existing.click();await section.getByText(/demande de rattachement/).waitFor();
   const fresh=section.getByText('Je n’ai pas de compte Jèko',{exact:true});await fresh.click();await section.getByText(/parcours d’inscription/).waitFor();
   A.equal(await section.locator('button,input').count(),0);
  }
  A.deepEqual(outbound,[]);
 }finally{await b?.close();await s?.close();await db.end();}
});
