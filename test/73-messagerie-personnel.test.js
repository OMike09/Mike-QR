'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Messagerie : échanges entre agents hôtel, marchand limité aux administrateurs et gestionnaires',async()=>{
 const db=await freshDatabase();let s,b;try{
  const make=async(name,roles,admin=false)=>({name,id:await createUser(db,{username:name,displayName:name,roles,admin})});
  const owner=await make('msg.owner',['merchant']),a=await make('msg.aa',['hotel_employee']),peer=await make('msg.bb',['hotel_employee']),pdg=await make('msg.pdg',[],true);
  const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel messages','hotel-messages','hotel','active') RETURNING id",[owner.id]);
  await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status,permissions) VALUES($1,$2,'hotel_employee','active','{\"hotel.rooms\":true}'),($1,$3,'hotel_employee','active','{\"hotel.rooms\":true}')",[v.id,a.id,peer.id]);
  s=await startServer(db);for(const u of [owner,a,peer,pdg]){u.c=client(s.base);A.equal((await u.c.post('/api/auth/login',{identifier:u.name,password:TEST_PASSWORD})).status,200);}
  const path='/api/messages',send=(from,to)=>from.c.post(path,{venueId:v.id,recipientId:to.id,key:randomUUID(),body:'Message de recette'});
  A.equal((await send(a,peer)).status,200);A.equal((await peer.c.get(path)).body.data.length,1);A.equal((await send(owner,peer)).status,404);A.equal((await send(owner,pdg)).status,200);
  A.ok(!(await owner.c.get(path+'/contacts?venue='+v.id)).body.data.contacts.some(x=>x.id===peer.id));
  b=await require('playwright').chromium.launch();const page=await b.newPage();const [name,value]=a.c.cookie.split('=');await page.context().addCookies([{name,value,url:s.base}]);await page.goto(s.base+'/hotellerie/');const link=page.getByRole('link',{name:/Messages/});await link.waitFor({timeout:7000});await page.waitForResponse(r=>r.url().endsWith('/api/messages/unread'),{timeout:4500}).catch(()=>{});A.equal((await send(peer,a)).status,200);await link.locator('[data-badge-messages]').getByText('1').waitFor({timeout:9000});await page.getByText('Nouveau message reçu',{exact:true}).waitFor({timeout:6000});await link.click({timeout:7000});await page.getByRole('heading',{name:'Conversations'}).waitFor({timeout:7000});await page.locator('select[name=recipient] option').filter({hasText:peer.name}).waitFor({state:'attached',timeout:7000});
 }finally{await b?.close();await s?.close();await db.end();}
});
