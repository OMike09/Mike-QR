'use strict';
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('../test/helpers');
const {chromium}=require('playwright');
(async()=>{const db=await freshDatabase();let s,b;try{
 const owner=await createUser(db,{username:'audit.owner',displayName:'Compte audit',roles:['merchant']});
 const {rows:[first,second]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,created_at) VALUES($1,'Hôtel Alpha','audit-alpha','hotel','active',now()-interval '1 day'),($1,'Hôtel Bêta','audit-beta','hotel','active',now()) RETURNING id",[owner]);
 for(const role of ['supplier','ogevent','platform_manager'])await createUser(db,{username:'audit.'+role,displayName:'Audit '+role,roles:[role]});
 s=await startServer(db);const user=client(s.base);if((await user.post('/api/auth/login',{identifier:'audit.owner',password:TEST_PASSWORD})).status!==200)throw Error('Connexion');
 b=await chromium.launch();const page=await b.newPage({viewport:{width:390,height:844}});const [name,value]=user.cookie.split('=');await page.context().addCookies([{name,value,url:s.base}]);
 await page.goto(`${s.base}/hotellerie/?hotel=${second.id}#restauration`);await page.getByRole('heading',{name:'Restauration',exact:true}).waitFor();
 const target=await page.getByRole('link',{name:'Mes produits',exact:true}).getAttribute('href');await page.goto(s.base+target);await page.getByRole('heading',{name:'La carte',exact:true}).waitFor({timeout:8000});
 console.log(JSON.stringify({scenario:'Propriétaire multihôtel : ouvrir Mes produits pour le deuxième hôtel',expected:second.id,actual:new URL(page.url()).searchParams.get('restauration'),result:'catalogue ouvert',url:page.url()}));
 const scoped=await page.context().request.post(s.base+'/api/merchant/products',{headers:{'X-Klean-Hotel':second.id},data:{name:'Produit Hôtel Bêta',price:650}});if(scoped.status()!==201)throw Error('Création ciblée : '+await scoped.text());
 const {rows:[saved]}=await db.query("SELECT venue_id FROM products WHERE name='Produit Hôtel Bêta'");if(saved.venue_id!==second.id)throw Error('Écriture dans le mauvais hôtel');
 const denied=await page.context().request.get(s.base+'/api/merchant/products',{headers:{'X-Klean-Hotel':'00000000-0000-4000-8000-000000000099'}});if(denied.status()!==404)throw Error('Hôtel étranger non refusé');
 console.log(JSON.stringify({scenario:'Écriture catalogue et contexte hôtel',correctBranch:true,unknownHotelRejected:true}));
 await page.goto(s.base+'/hotellerie/?hotel='+first.id+'#parametres');await page.getByRole('heading',{name:'Fonctionnalités visibles par le personnel'}).waitFor();
 console.log(JSON.stringify({scenario:'Réglages de visibilité Hôtel sur 390 px',result:'visible',horizontalOverflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)}));
 const {rows:[room]}=await db.query("INSERT INTO hotel_rooms(venue_id,name,capacity,nightly_xof,state) VALUES($1,'Chambre audit',2,7000,'available') RETURNING id",[first.id]);
 await db.query("UPDATE venues SET stock_display='exact' WHERE id=$1",[first.id]);
 const {rows:[prod]}=await db.query("INSERT INTO products(venue_id,name,price_xof,track_stock,stock_quantity,stock_visible) VALUES($1,'Eau audit',500,true,3,true) RETURNING id",[first.id]);
 const marker=Buffer.from(room.id.replaceAll('-',''),'hex').toString('base64url'),customer=await b.newPage({viewport:{width:390,height:844}});
 await customer.goto(s.base+'/chambre/?r='+marker);const menu=customer.getByRole('button',{name:'Menu & boissons'});await menu.click();await customer.getByText(/Eau audit.*3 disponible/).waitFor();
 await db.query('UPDATE products SET stock_quantity=0 WHERE id=$1',[prod.id]);await menu.click();await menu.click();await customer.getByText(/Eau audit.*Épuisé/).waitFor();
 console.log(JSON.stringify({scenario:'Réouverture menu après épuisement d’un produit',stillShowsOldStock:await customer.getByText(/Eau audit.*3 disponible/).isVisible()}));
 await customer.reload();await menu.click();await customer.getByText(/Eau audit.*Épuisé/).waitFor();console.log(JSON.stringify({scenario:'Stock après rechargement complet',result:'Épuisé'}));
 for(const [role,path] of [['supplier','/fournisseur/'],['ogevent','/ogevent/'],['platform_manager','/admin/']]){
  const c=client(s.base),login=await c.post('/api/auth/login',{identifier:'audit.'+role,password:TEST_PASSWORD});const p=await b.newPage({viewport:{width:390,height:844}});
  const errors=[];p.on('pageerror',e=>errors.push(e.message));const [cookieName,cookieValue]=c.cookie.split('=');await p.context().addCookies([{name:cookieName,value:cookieValue,url:s.base}]);await p.goto(s.base+path);await p.locator('h1').first().waitFor();await p.waitForTimeout(900);
  console.log(JSON.stringify({scenario:'Ouverture '+role,login:login.status,heading:await p.locator('h1').first().textContent(),messagesLinks:await p.locator('a').filter({hasText:/^Messages/}).count(),visibleMessages:await p.getByRole('link',{name:'Messages',exact:true}).count(),overflowElements:await p.evaluate(()=>[...document.querySelectorAll('body *')].filter(x=>x.getBoundingClientRect().right>innerWidth+3).slice(0,6).map(x=>x.tagName+'.'+x.className)),consoleErrors:errors,overflow:await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)}));await p.close();
 }
 }finally{await b?.close();await s?.close();await db.end();}})().catch(e=>{console.error(e);process.exitCode=1;});
