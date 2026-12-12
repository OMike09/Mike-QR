'use strict';
const {randomUUID}=require('node:crypto');
const {test}=require('node:test'),A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('catalogue : inscription d’un nouveau type, sans option visible avant activation',async()=>{
 const pool=await freshDatabase();let server;
 try{
  server=await startServer(pool);const c=client(server.base);
  await pool.query("INSERT INTO venue_types(code,label) VALUES ('blanchisserie','Blanchisserie')");
  const options=()=>c.get('/api/public/registration/options');
  const payload={venueName:'Blanchisserie de recette',venueType:'blanchisserie',city:'Abidjan',ownerName:'Responsable recette',phone:'0708123478',password:TEST_PASSWORD};
  A.ok(!(await options()).body.data.types.includes('blanchisserie'));
  A.equal((await c.post('/api/public/registration',payload)).body.code,'VENUE_TYPE');
  await pool.query("UPDATE venue_types SET registration_enabled=true WHERE code='blanchisserie'");
  A.ok((await options()).body.data.venueTypes.some(t=>t.code==='blanchisserie'&&t.label==='Blanchisserie'));
  const r=await c.post('/api/public/registration',payload);A.equal(r.status,201,JSON.stringify(r.body));
  const {rows:[row]}=await pool.query('SELECT venue_type,status FROM venues WHERE name=$1',[payload.venueName]);
  A.deepEqual(row,{venue_type:'blanchisserie',status:'pending'});
  const {id,venueId,username}=r.body.data;
  await createUser(pool,{username:'pdg.type.recette',displayName:'PDG types',admin:true});
  const admin=client(server.base);A.equal((await admin.post('/api/auth/login',{identifier:'pdg.type.recette',password:TEST_PASSWORD})).status,200);
  A.equal((await admin.post('/api/admin/merchants/'+id+'/status',{status:'active'})).status,200);
  const own=client(server.base);A.equal((await own.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);
  const d=await own.get('/api/merchant/dashboard');A.equal(d.status,200,JSON.stringify(d.body));A.equal(d.body.data.etablissement.type_label,'Blanchisserie');
  const t=await own.get('/api/venues/'+venueId+'/tables');A.equal(t.status,403);A.equal(t.body.code,'VENUE_FEATURE_DISABLED');
  const base='/api/venues/'+venueId;
  const staff=await own.post(base+'/staff',{displayName:'Gérant de recette',username:'gerant.type.recette',role:'venue_manager',phone:'0708123490',password:'572943',permissions:[]});A.equal(staff.status,201,JSON.stringify(staff.body));
  const members=await own.get(base+'/staff');A.equal(members.status,200);A.ok(JSON.stringify(members.body).includes('Gérant de recette'));
  const date=new Date().toISOString().slice(0,10),amount=1200;
  const expense={key:randomUUID(),category:'Fournitures',description:'Dépense de recette',amount,date};
  const [first,retry]=await Promise.all([own.post(base+'/expenses',expense),own.post(base+'/expenses',expense)]);
  A.equal(first.status,201,JSON.stringify(first.body));A.equal(retry.status,201);A.equal(first.body.data.id,retry.body.data.id);
  const report=await own.get(base+'/expenses?from='+date+'&to='+date);A.equal(report.status,200);A.equal(report.body.data.rows.length,1);A.equal(Number(report.body.data.totals[0].total_xof),amount);
  const alerts=await own.get(base+'/notifications');A.equal(alerts.status,200,JSON.stringify(alerts.body));
  const matches=alerts.body.data.notifications.filter(n=>n.kind==='expense.created');A.equal(matches.length,1);A.equal(matches[0].data.expenseId,first.body.data.id);
  A.equal((await own.post(base+'/notifications/'+matches[0].id+'/lire',{})).status,200);
  A.ok(!(await own.get(base+'/notifications')).body.data.notifications.some(n=>n.id===matches[0].id));
  const entry={reference:'R-001',amount:3500,received:true};
  A.equal((await own.post(base+'/manual-receipts',{...entry,received:false})).status,400);
  const writes=await Promise.all([own.post(base+'/manual-receipts',entry),own.post(base+'/manual-receipts',entry)]);
  A.deepEqual(writes.map(w=>w.status).sort(),[200,201],JSON.stringify(writes.map(w=>w.body)));
  A.equal(writes[0].body.data.id,writes[1].body.data.id);
  A.equal((await own.post(base+'/manual-receipts',{...entry,amount:4000})).status,409);
  const received=await own.get(base+'/manual-receipts');A.equal(received.body.data.length,1);A.equal(received.body.data[0].amount_xof,3500);
  const qr=await own.post('/api/venues/'+venueId+'/qr-public',{});A.equal(qr.status,201,JSON.stringify(qr.body));
  const code=qr.body.data.publicCode, anonymously=client(server.base);
  const card=await anonymously.get('/api/public/venue-card/'+code);A.equal(card.status,200);A.equal(card.body.data.type_label,'Blanchisserie');
  A.ok(!Object.hasOwn(card.body.data,'owner_id'));
  const page=await fetch(server.base+'/q/'+code);A.equal(page.status,200);A.match(await page.text(),/q-fiche\.js/);
  if(process.env.HOTEL_CHROMIUM==='1'){
   const browser=await require('playwright').chromium.launch();
   try{
    for(const viewport of [{width:390,height:844},{width:1350,height:850}]){
     const ctx=await browser.newContext({viewport}),[name,value]=own.cookie.split('=');await ctx.addCookies([{name,value,url:server.base}]);
     const app=await ctx.newPage();await app.goto(server.base+'/espace/');
     await app.getByRole('heading',{name:'Blanchisserie de recette',exact:true}).waitFor({timeout:10000});
     A.equal(await app.locator('#menu [data-cle="tables"]').count(),0);A.equal(await app.locator('#menu [data-cle="hotellerie"]').count(),0);
     A.equal(await app.locator('#menu [data-cle="encaissements-manuels"]').count(),1);
     await app.goto(server.base+'/espace/#/encaissements-manuels');await app.getByRole('heading',{name:'Encaissements manuels'}).waitFor();await app.getByText(/R-001/).waitFor();
     await app.goto(server.base+'/espace/#/stocks');await app.getByRole('heading',{name:'Dépenses',exact:true}).waitFor();await app.getByText(/Dépense de recette/).last().waitFor({timeout:5000}).catch(async e=>{throw Error((await app.locator("#contenu").count()?await app.locator("#contenu").innerText():await app.locator("body").innerText())+e.message);});
     const visitor=await browser.newPage({viewport});await visitor.goto(server.base+'/q/'+code);await visitor.getByRole('heading',{name:'Blanchisserie de recette'}).waitFor();await visitor.close();await ctx.close();
    }
   }finally{await browser.close();}
  }
  A.equal((await own.post('/api/venues/'+venueId+'/qr-public/revoquer',{})).status,200);
  A.equal((await anonymously.get('/api/public/venue-card/'+code)).status,404);
 }finally{if(server)await server.close();await pool.end();}
});
