'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),{randomUUID}=require('node:crypto'),sharp=require('sharp'),decode=require('jsqr');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Personnel Hôtel, contrôle à l’entrée et demandes QR d’un séjour actif',async()=>{
 const db=await freshDatabase();let s,b;
 try{
  const owner=await createUser(db,{username:'hotel.owner.roles',displayName:'Hôtel recette',roles:['merchant']});
  const other=await createUser(db,{username:'hotel.other.roles',displayName:'Autre Hôtel',roles:['merchant']});
  const {rows:[v,w]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Hôtel des Lagunes','hotel-roles','hotel','active'),($2,'Autre Hôtel','hotel-other-roles','hotel','active') RETURNING id",[owner,other]);
  const {rows:[r,x]}=await db.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,'CHAMBRE 01',2,8000,'available'),($1,'CHAMBRE 02',2,8000,'cleaning') RETURNING id",[v.id]);
  const ref='HT-1234567890ABCDEF';const {rows:[stay]}=await db.query("INSERT INTO hotel_room_schedule(venue_id,room_id,reference,kind,state,starts_at,ends_at) VALUES($1,$2,$3,'nightly','confirmed',now()-interval '1 hour',now()+interval '5 hour') RETURNING id",[v.id,r.id,ref]);
  s=await startServer(db);const anon=client(s.base),root=client(s.base);A.equal((await root.post('/api/auth/login',{identifier:'hotel.owner.roles',password:TEST_PASSWORD})).status,200);
  const base='/api/venues/'+v.id+'/hotel',foreign='/api/venues/'+w.id+'/hotel';
  async function staff(job){const username='hotel.recette.'+job;const made=await root.post(base+'/team',{name:'Recette '+job,username,password:TEST_PASSWORD,job,permissions:['hotel.finance']});A.equal(made.status,201,JSON.stringify(made.body));const c=client(s.base);A.equal((await c.post('/api/auth/login',{identifier:username,password:TEST_PASSWORD})).status,200);A.equal((await c.post('/api/auth/change-password',{currentPassword:TEST_PASSWORD,newPassword:'563904'})).status,200);return {id:made.body.data.id,c};}
  await createUser(db,{username:'quota.pdg',displayName:'PDG quota',admin:true});const pdg=client(s.base);A.equal((await pdg.post('/api/auth/login',{identifier:'quota.pdg',password:TEST_PASSWORD})).status,200);
  const quotas='/api/admin/venues/'+v.id+'/quotas';A.equal((await pdg.put(quotas,{maxHotelStaff:0})).body.data.hotelStaff.maximum,0);
  A.equal((await root.post(base+'/team',{name:'Bloqué',username:'quota.blocked',password:TEST_PASSWORD,job:'reception'})).body.code,'HOTEL_STAFF_QUOTA');
  A.equal((await pdg.put(quotas,{maxHotelStaff:3})).body.data.hotelStaff.maximum,3);
  const reception=await staff('reception'),room=await staff('housekeeping'),guard=await staff('security');
  A.ok((await guard.c.get('/api/hotel/workspaces')).body.data[0].gate);A.equal((await guard.c.get(base+'/guests')).status,403);
  A.equal((await guard.c.post(foreign+'/gate/verify',{code:ref})).status,404);
  const verdict=(await guard.c.post(base+'/gate/verify',{code:ref})).body.data;A.equal(verdict.valid,true);A.deepEqual(Object.keys(verdict.stay).sort(),['ends_at','room_name','starts_at','timezone']);
  A.equal((await room.c.post(base+'/gate/verify',{code:ref})).status,403);
  A.equal((await reception.c.get(base+'/expenses')).status,403);
  A.equal((await root.put(base+'/housekeeping/'+r.id+'/assignment',{userId:room.id})).status,200);
  A.equal((await room.c.put(base+'/housekeeping/'+x.id,{state:'available'})).status,404);
  const q=await fetch(s.base+base+'/rooms/'+r.id+'/service-qr',{headers:{cookie:reception.c.cookie}});A.equal(q.status,200);
  const image=await sharp(Buffer.from(await q.arrayBuffer())).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const url=new URL(decode(new Uint8ClampedArray(image.data),image.info.width,image.info.height).data);A.equal(url.pathname,'/chambre/');A.equal(url.searchParams.get('r'),Buffer.from(r.id.replaceAll('-',''),'hex').toString('base64url'));
  const endpoint='/api/public/hotel-room/'+r.id+'/requests',payload={reference:ref,kind:'towels',message:'Serviettes supplémentaires',key:randomUUID()};
  A.equal((await anon.post(endpoint,payload)).status,403);
  A.equal((await reception.c.post(base+'/reception/'+stay.id+'/arrival',{})).status,200);
  A.equal((await anon.post('/api/public/hotel-room/'+x.id+'/requests',payload)).status,403);
  const req=await anon.post(endpoint,payload);A.equal(req.status,201,JSON.stringify(req.body));
  A.equal((await anon.post(endpoint,payload)).body.data.id,req.body.data.id);
  A.equal((await guard.c.get(base+'/room-requests')).status,403);
  const inbox=await reception.c.get(base+'/room-requests');A.equal(inbox.body.data.length,1);
  A.equal((await reception.c.post(base+'/room-requests/'+req.body.data.id+'/done',{})).status,200);
  let desk,keeper,customer;
  if(process.env.HOTEL_CHROMIUM==='1'){
   b=await require('playwright').chromium.launch();
   async function pageFor(c,viewport){const ctxt=await b.newContext({viewport});if(c){const [name,value]=c.cookie.split('=');await ctxt.addCookies([{name,value,url:s.base}]);}return ctxt.newPage();}
   desk=await pageFor(reception.c,{width:1440,height:900});await desk.goto(s.base+'/hotellerie/#demandes-chambres');await desk.getByRole('heading',{name:'Demandes des chambres',exact:true}).waitFor();
   await db.query("UPDATE venue_members SET permissions=permissions||'{\"hotel.restaurant\":true}'::jsonb WHERE venue_id=$1 AND user_id=$2",[v.id,reception.id]);
   await desk.goto(s.base+'/hotellerie/?recette=restauration#restauration');await desk.getByRole('heading',{name:'Restauration',exact:true}).waitFor();await desk.getByRole('link',{name:'Commandes',exact:true}).click();await desk.getByRole('heading',{name:'Commandes',exact:true}).waitFor();
   A.equal(await desk.getByRole('link',{name:'Mes Produits',exact:true}).count(),0);
   A.equal((await reception.c.get('/api/venues/'+v.id+'/credits')).status,403);
   await desk.goto(s.base+'/hotellerie/#demandes-chambres');await desk.getByRole('heading',{name:'Demandes des chambres',exact:true}).waitFor();
   const keys=await desk.locator('#menu [data-cle]').evaluateAll(a=>a.map(e=>e.dataset.cle));
   A.equal(keys[keys.indexOf('reservations')+1],'reception');
   await desk.goto(s.base+'/hotellerie/#reception');await desk.getByRole('heading',{name:'Départs',exact:true}).waitFor();
   const finder=desk.getByRole('searchbox',{name:'Filtrer par référence'}),depart=desk.getByRole('button',{name:'Enregistrer le départ'});
   await depart.waitFor();await finder.fill('HT-NOT123');await depart.waitFor({state:'hidden'});await finder.fill(ref);await depart.waitFor();
   if(process.env.SCREENS24)await desk.screenshot({path:process.env.SCREENS24+'-arrivees.png',fullPage:true});
   const staffPage=await pageFor(root,{width:1440,height:900});await staffPage.goto(s.base+'/hotellerie/#personnel');await staffPage.getByRole('heading',{name:'Comptes du personnel'}).waitFor();
   await staffPage.getByRole('heading',{name:'Affectations des chambres'}).waitFor();await staffPage.getByRole('button',{name:'Créer un compte hôtelier'}).waitFor();
   if(process.env.SCREENS24)await staffPage.screenshot({path:process.env.SCREENS24+'-personnel.png',fullPage:true});

   await desk.goto(s.base+'/hotellerie/#accueil');await desk.getByRole('heading',{name:'Hôtel des Lagunes',exact:true}).waitFor();
   if(process.env.HOTEL_CAPTURE_PREFIX)await desk.screenshot({path:process.env.HOTEL_CAPTURE_PREFIX+'-reception.png',fullPage:true});
   await desk.goto(s.base+'/hotellerie/#demandes-chambres');await desk.getByRole('heading',{name:'Demandes des chambres',exact:true}).waitFor();
   const guardPage=await pageFor(guard.c,{width:1440,height:900});await guardPage.goto(s.base+'/hotellerie/#accueil');
   await guardPage.getByRole('heading',{name:'Contrôle à l’entrée',exact:true}).waitFor();A.equal(await guardPage.locator('#menu [data-cle="reservations"]').count(),0);
   if(process.env.HOTEL_CAPTURE_PREFIX)await guardPage.screenshot({path:process.env.HOTEL_CAPTURE_PREFIX+'-vigile.png',fullPage:true});
   customer=await pageFor(null,{width:390,height:844});await customer.goto(s.base+url.pathname+url.search);await customer.getByRole('heading',{name:'Demandes depuis votre chambre'}).waitFor();
   if(process.env.HOTEL_CAPTURE_PREFIX)await customer.screenshot({path:process.env.HOTEL_CAPTURE_PREFIX+'-client.png'});
   await customer.getByLabel('Votre code de séjour').fill(ref);await customer.getByLabel('Précisez votre demande').fill('Besoin de deux serviettes');await customer.getByRole('button',{name:'Envoyer au personnel'}).click();
   await customer.getByText('Demande envoyée à la réception.').waitFor();await desk.getByText('Besoin de deux serviettes',{exact:true}).waitFor({timeout:9000});
   if(process.env.HOTEL_CAPTURE_PREFIX)await desk.screenshot({path:process.env.HOTEL_CAPTURE_PREFIX+'-demandes.png'});
   const manager=await pageFor(root,{width:1440,height:900});await manager.goto(s.base+'/hotellerie/#personnel');await manager.getByRole('heading',{name:'Recette housekeeping',exact:true}).waitFor();
   if(process.env.HOTEL_CAPTURE_PREFIX)await manager.screenshot({path:process.env.HOTEL_CAPTURE_PREFIX+'-personnel.png'});
   await desk.goto(s.base+'/hotellerie/#chambres');await desk.locator('[data-hotel-room="'+r.id+'"] [data-state="occupied"]').waitFor();
   keeper=await pageFor(room.c,{width:390,height:844});await keeper.goto(s.base+'/hotellerie/#accueil');await keeper.getByRole('heading',{name:'Entretien',exact:true}).waitFor();
  }
  A.equal((await reception.c.post(base+'/reception/'+stay.id+'/departure',{})).status,200);
  A.equal((await anon.post(endpoint,{...payload,key:randomUUID()})).status,403);
  A.equal((await room.c.get(base+'/housekeeping')).body.data[0].state,'cleaning');
  if(keeper){await keeper.getByText('À nettoyer',{exact:true}).waitFor({timeout:9000});if(process.env.HOTEL_CAPTURE_PREFIX)await keeper.screenshot({path:process.env.HOTEL_CAPTURE_PREFIX+'-entretien.png',fullPage:true});await keeper.getByRole('button',{name:'Marquer disponible'}).click({timeout:9000});await keeper.locator('[data-klean-confirmation]').getByText('Action enregistrée.',{exact:true}).waitFor();await keeper.getByText('Chambre marquée disponible.',{exact:true}).waitFor();await desk.locator('[data-hotel-room="'+r.id+'"] [data-state="available"]').waitFor({timeout:9000});}
  else A.equal((await room.c.put(base+'/housekeeping/'+r.id,{state:'available'})).status,200);
  for(const c of [root,reception.c])A.equal((await c.get(base+'/rooms')).body.data.rooms.find(y=>y.id===r.id).state,'available');
 }finally{await b?.close();await s?.close();await db.end();}
});
