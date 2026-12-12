'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Fonctions : désactivation administrative, masquage personnel et périmètre du gestionnaire',async()=>{
 const db=await freshDatabase();let s,b;try{
  const u={};for(const [name,roles,admin] of [['owner',['merchant'],false],['employee',['waiter'],false],['pdg',[],true],['manager',['platform_manager'],false]])u[name]=await createUser(db,{username:'features.'+name,displayName:name,roles,admin});
  const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Restaurant de recette','feature-test','restaurant','active') RETURNING id",[u.owner]);
  await db.query("INSERT INTO venue_members(venue_id,user_id,role_code,status) VALUES($1,$2,'waiter','active')",[v.id,u.employee]);
  await db.query("INSERT INTO user_permissions(user_id,permission_code,allowed) VALUES($1,'staff.quotas',true)",[u.manager]);
  s=await startServer(db);const sessions={};for(const name of Object.keys(u)){const c=sessions[name]=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:'features.'+name,password:TEST_PASSWORD})).status,200);}
  const {owner,employee,pdg,manager}=sessions,base='/api/venues/'+v.id,settings=base+'/feature-controls/orders';
  A.equal((await manager.put(settings,{mode:'admin',value:true})).status,404);
  A.equal((await owner.put(settings,{mode:'admin',value:true})).status,403);
  A.equal((await pdg.put(settings,{mode:'admin',value:true})).status,200);
  for(const c of [owner,employee])A.equal((await c.get(base+'/circuit')).body.code,'FEATURE_ADMIN_DISABLED');
  b=await require('playwright').chromium.launch();const page=await b.newPage();const [name,value]=employee.cookie.split('=');await page.context().addCookies([{name,value,url:s.base}]);await page.goto(s.base+'/equipe/#/commandes');await page.getByText(/Cette fonctionnalité a été désactivée/).waitFor({timeout:7000});
  A.equal((await pdg.put(settings,{mode:'admin',value:false})).status,200);
  A.equal((await owner.put(settings,{mode:'staff',value:true})).status,200);
  A.equal((await owner.get(base+'/circuit')).status,200);A.equal((await employee.get(base+'/circuit')).body.code,'FEATURE_STAFF_HIDDEN');
  await page.reload();await page.getByText(/n’est pas accessible depuis votre compte personnel/).waitFor({timeout:7000});A.equal(await page.locator('#menu [data-cle=commandes]').count(),0);
  await db.query('UPDATE users SET merchant_manager_id=$2 WHERE id=$1',[u.owner,u.manager]);A.equal((await manager.put(settings,{mode:'admin',value:true})).status,200);
 }finally{await b?.close();await s?.close();await db.end();}
});
