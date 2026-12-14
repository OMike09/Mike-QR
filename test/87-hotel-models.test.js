'use strict';
const {chromium}=require('playwright');const A=require('node:assert/strict');const {test}=require('node:test');const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Un modèle, deux variantes et attribution concurrente de la dernière chambre',async()=>{
 const db=await freshDatabase();let s,b;try{
 const owner=await createUser(db,{username:'owner.model39',displayName:'Owner',roles:['merchant']});
 const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,city,address) VALUES($1,'Hôtel recette','model-test','hotel','active','Abidjan','Cocody') RETURNING id",[owner]);
 s=await startServer(db);const admin=client(s.base),guest=client(s.base),prefix='/api/venues/'+v.id+'/hotel';
 A.equal((await admin.post('/api/auth/login',{identifier:'owner.model39',password:TEST_PASSWORD})).status,200);
 const made=await admin.post(prefix+'/room-models',{name:'Confort',capacity:2,nightlyXof:15000,variants:[{label:'Standard',count:1},{label:'Balcon et vue',count:2,extra:5000}]});A.equal(made.status,201,JSON.stringify(made.body));
 const {rows}=await db.query('SELECT id,label FROM hotel_room_variants WHERE model_id=$1 ORDER BY label',[made.body.data.id]);
 const start=new Date(Date.now()+86400000*5).toISOString().slice(0,10),end=new Date(Date.now()+86400000*6).toISOString().slice(0,10),payload={kind:'nightly',startsAt:start+'T14:00:00Z',endsAt:end+'T11:00:00Z',guestName:'Recette',guestPhone:'0708123456',guestsCount:1};
 const api='/api/public/hotel/model-test';const [balcon,standard]=rows;const results=await Promise.all([1,2].map(()=>guest.post(api+'/reservations',{...payload,variantId:standard.id})));A.deepEqual(results.map(r=>r.status).sort(),[201,409],JSON.stringify(results));
 const booked=await guest.post(api+'/reservations',{...payload,variantId:balcon.id});A.equal(booked.status,201,JSON.stringify(booked.body));A.equal(Number(booked.body.data.amount_xof),20000);
 const period='?'+new URLSearchParams({from:payload.startsAt,to:payload.endsAt});
 A.equal((await guest.get(prefix+'/room-models'+period)).status,401);
 const stock=await admin.get(prefix+'/room-models'+period);A.equal(stock.status,200);A.deepEqual(stock.body.data.map(r=>[r.label,r.total,r.remaining]),[['Balcon et vue',2,1],['Standard',1,0]]);
 await db.query("UPDATE hotel_room_schedule SET confirm_by=now()-interval '1 second' WHERE room_id IN (SELECT id FROM hotel_rooms WHERE model_variant_id=$1)",[standard.id]);
 A.equal((await admin.get(prefix+'/room-models'+period)).body.data.find(r=>r.label==='Standard').remaining,1);
 b=await chromium.launch(process.env.KLEAN_CHROMIUM?{executablePath:process.env.KLEAN_CHROMIUM}:{});const page=await b.newPage();page.setDefaultTimeout(7000);
 await page.goto(s.base+'/hotel/?e=model-test');await page.getByRole('heading',{name:'Confort',exact:true}).waitFor();A.equal(await page.locator('.hotel-room-card').count(),1);A.equal(await page.getByRole('button',{name:'Choisir cette variante'}).count(),2);
 await page.getByRole('button',{name:'Choisir cette variante'}).first().click();await page.getByRole('heading',{name:/Réserver Confort/}).waitFor();
 const t=await db.query("INSERT INTO qr_codes(venue_id,public_code,kind) VALUES($1,'recettetracking39','venue')",[v.id]);
 await page.goto(s.base+'/q/recettetracking39');await page.getByText('Suivre une commande ou une réservation',{exact:true}).click();await page.getByLabel('Collez votre code privé de suivi').fill('RES-'+booked.body.data.token);await page.getByRole('button',{name:'Vérifier le statut'}).click();await page.getByRole('heading',{name:'Suivi de la réservation'}).waitFor();await page.getByText(/En attente de confirmation/).first().waitFor();
 const {rows:[stay]}=await db.query('SELECT id FROM hotel_room_schedule WHERE reference=$1',[booked.body.data.reference]);
 A.equal((await guest.post(prefix+'/reservations/'+stay.id+'/decision',{state:'confirmed'})).status,401);
 A.equal((await admin.post(prefix+'/reservations/'+stay.id+'/decision',{state:'confirmed'})).status,200);await page.reload();await page.getByText('Confirmée',{exact:false}).first().waitFor();
 const staff=await b.newPage();const eq=admin.cookie.indexOf('=');await staff.context().addCookies([{name:admin.cookie.slice(0,eq),value:admin.cookie.slice(eq+1),url:s.base}]);await staff.goto(s.base+'/hotel/');await staff.evaluate(()=>{window.UI={echapper:x=>{const node=document.createElement('span');node.textContent=x??'';return node.innerHTML;}};window.API={get:async url=>(await (await fetch(url)).json()).data};});
 await staff.addScriptTag({url:s.base+'/hotel/merchant.js?v=34'});await staff.evaluate(async id=>{await HotelMerchant.afficher(document.querySelector('main'),{etablissement:{id,slug:'model-test'}},'chambres');},v.id);
 await staff.getByRole('heading',{name:'Modèles de chambres'}).waitFor();await staff.getByLabel('Du',{exact:true}).fill(payload.startsAt.slice(0,16));await staff.getByLabel('Au',{exact:true}).fill(payload.endsAt.slice(0,16));await staff.getByRole('button',{name:'Vérifier les quantités'}).click();await staff.getByText('1 / 2',{exact:true}).waitFor();
 }finally{await b?.close();await s?.close();await db.end();}
});
