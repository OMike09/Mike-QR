'use strict';
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
const {chromium}=require('playwright');
test('Confirmations visibles : marchand, PDG, gestionnaire, fournisseur, OrgEvent et compte commun',async()=>{
 const db=await freshDatabase({parcoursHistoriquesMultiSessions:true});let s,b;try{
  const user=(username,role,admin=false)=>createUser(db,{username,displayName:username,roles:role?[role]:[],admin});
  const owner=await user('conf.marchand','merchant'),supplier=await user('conf.fournisseur','supplier');
  await user('conf.pdg',null,true);await user('conf.gestion','platform_manager');const org=await user('conf.ogevent','ogevent');
  const row=async(sql,args)=>(await db.query(sql,args)).rows[0];
  const v=(await row("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Bar recette','conf-bar','bar','active') RETURNING id",[owner])).id;
  const prod=(await row("INSERT INTO products(venue_id,name,price_xof,track_stock) VALUES($1,'Test stock',100,true) RETURNING id",[v])).id;
  const vendor=(await row("INSERT INTO venue_suppliers(venue_id,name) VALUES($1,'Fournisseur test') RETURNING id",[v])).id;
  await db.query("INSERT INTO supplier_profiles(user_id,company,contact) VALUES($1,'Fournisseur test','Contact test')",[supplier]);
  await db.query('INSERT INTO supplier_account_links(user_id,supplier_id) VALUES($1,$2)',[supplier,vendor]);
  await db.query("INSERT INTO supplier_offers(venue_id,product_id,quantity,target_price,delivery_place,delivery_on,deadline,status,created_by) VALUES($1,$2,2,100,'Test',CURRENT_DATE+2,CURRENT_DATE+1,'published',$3)",[v,prod,owner]);
  s=await startServer(db);b=await chromium.launch();
  async function page(username,url){const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:'conf.'+username,password:TEST_PASSWORD})).status,200);const p=await b.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(9000);const [name,value]=c.cookie.split('=');await p.context().addCookies([{name,value,url:s.base}]);await p.goto(s.base+url);await p.waitForFunction(()=>window.KleanConfirmation);return p;}
  const signal=(p,text='Action enregistrée.')=>p.locator('[data-klean-confirmation]').getByText(text,{exact:true}).waitFor();
  const merchant=await page('marchand','/espace/#/parametres');await merchant.waitForFunction(()=>window.API);
  await merchant.evaluate(async()=>{await API.get('/api/auth/profile');try{await API.post('/api/merchant/categories',{name:''});}catch(e){if(e.status<400)throw e;}});A.equal(await merchant.locator('[data-klean-confirmation]').count(),0);
  await merchant.evaluate(()=>API.post('/api/merchant/categories',{name:'Nouvelle catégorie'}));await signal(merchant);A.ok(await row("SELECT 1 FROM categories WHERE venue_id=$1 AND name='Nouvelle catégorie'",[v]));
  for(const [role,route,method,payload] of [['pdg','/api/admin/ticker','put',{action:'save',config:{enabled:false,text:''}}],['gestion','/api/manager/me','patch',{displayName:'Gestionnaire recette'}]]){
   const p=await page(role,'/admin/');await p.waitForFunction(()=>window.API);
   await p.evaluate(([m,u,d])=>API[m](u,d),[method,route,payload]);await signal(p);await p.close();
  }
  const vendorPage=await page('fournisseur','/fournisseur/');const reply=vendorPage.getByRole('button',{name:'Envoyer une réponse'});await reply.waitFor();await vendorPage.getByLabel('Date de livraison').fill(new Date(Date.now()+86400000).toISOString().slice(0,10));await reply.click();await signal(vendorPage);A.ok(await row('SELECT id FROM supplier_offer_replies WHERE user_id=$1',[supplier]));
  const pdg=client(s.base);A.equal((await pdg.post('/api/auth/login',{identifier:'conf.pdg',password:TEST_PASSWORD})).status,200);A.equal((await pdg.post('/api/ogevent/messages/'+org,{body:'Question de recette'})).status,201);
  const og=await page('ogevent','/ogevent/');await og.locator('#tabs').getByRole('button',{name:/^Messages/}).click();await og.getByText(/Question de recette/).waitFor();await og.getByLabel('Votre message').fill('Réponse de recette');await og.getByRole('button',{name:'Envoyer',exact:true}).click();await signal(og,'Message envoyé.');

  const personal=await page('marchand','/compte/');await personal.getByLabel('Mot de passe actuel').fill(TEST_PASSWORD);await personal.getByLabel('Nouveau mot de passe',{exact:true}).fill('563904');await personal.getByLabel('Confirmer le nouveau mot de passe').fill('563904');await personal.getByRole('button',{name:'Changer le mot de passe'}).click();await signal(personal,'Modification du mot de passe enregistrée.');
 }finally{await b?.close();await s?.close();await db.end();}
});
test('Aucun signe de succès sur erreur, scan, session, lecture ou résultat non confirmé',async()=>{
 const b=await chromium.launch();try{const p=await b.newPage();await p.setContent('<main></main>');await p.addScriptTag({path:require.resolve('../public/confirmation-action.js')});
 await p.evaluate(()=>{const v='/api/venues/1/hotel/housekeeping/assignments',ok={data:{id:1}};
  for(const [status,payload,method,path,redirected] of [[400,ok,'PUT',v],[403,ok,'PUT',v],[409,ok,'PUT',v],[500,ok,'PUT',v],[202,ok,'PUT',v],[200,{data:{ok:false}},'PUT',v],[200,{data:{status:'error'}},'PUT',v],[200,{},'PUT',v],[200,ok,'PUT',v,true],[200,ok,'GET',v],[200,ok,'POST','/api/ogevent/events/1/scan'],[200,ok,'POST','/api/ogevent/messages/1/read'],[200,ok,'POST','/api/auth/login']])window.KleanConfirmation.response({status,redirected},payload,method,path);
 });A.equal(await p.locator('[data-klean-confirmation]').count(),0);
 }finally{await b.close();}
});
