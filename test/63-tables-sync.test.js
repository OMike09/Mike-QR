'use strict';
const {test}=require('node:test');
const A=require('node:assert/strict');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');

test('Marchant : tables, catégories, produits, stocks et équipe synchronisés à deux sessions', {skip:process.env.HOTEL_CHROMIUM!=='1'},async()=>{
 const pool=await freshDatabase();let server,browser;
 try{
  const uid=await createUser(pool,{username:'tables.sync',displayName:'Propriétaire',roles:['merchant']});
  const other=await createUser(pool,{username:'tables.autre',displayName:'Autre',roles:['merchant']});
  await pool.query('UPDATE users SET concurrent_session_limit=2 WHERE id=$1',[uid]);
  const {rows:[v]}=await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Bar des palmiers','bar-palmiers','bar','active') RETURNING id",[uid]);
  await pool.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Autre bar','autre-bar','bar','active')",[other]);
  server=await startServer(pool);
  const login=async identifier=>{const c=client(server.base);const r=await c.post('/api/auth/login',{identifier,password:TEST_PASSWORD});A.equal(r.status,200);return c;};
  const reader=await login('tables.sync'),writer=await login('tables.sync'),outsider=await login('tables.autre');
  const path='/api/venues/'+v.id+'/tables';A.equal((await outsider.get(path)).status,404);
  browser=await require('playwright').chromium.launch();const ctx=await browser.newContext();
  const [name,value]=reader.cookie.split('=');await ctx.addCookies([{name,value,url:server.base}]);
  const page=await ctx.newPage();await page.goto(server.base+'/espace/#/tables');await page.getByRole('heading',{name:'Mes Tables',exact:true}).waitFor({timeout:8500});
  const created=await writer.post(path,{label:'Terrasse synchro',number:21,seats:4});A.equal(created.status,201,JSON.stringify(created.body));
  const cards=page.locator('#liste-tables');await cards.getByText(/Terrasse synchro/i).first().waitFor({timeout:8500});
  await ctx.setOffline(true);
  const tablePath=path+'/'+created.body.data.id;
  A.equal((await writer.patch(tablePath,{label:'Jardin synchro'})).status,200);
  A.equal(await cards.getByText(/Jardin synchro/i).count(),0);
  await ctx.setOffline(false);await cards.getByText(/Jardin synchro/i).first().waitFor({timeout:8500});
  const archived=await writer.del(tablePath);A.ok([200,204].includes(archived.status),JSON.stringify(archived.body));
  await cards.getByText(/Jardin synchro/i).first().waitFor({state:'detached',timeout:8500});
  await page.goto(server.base+'/espace/#/categories');await page.locator('#liste-categories').waitFor({timeout:8500});
  const cat=await writer.post('/api/merchant/categories',{name:'Boissons synchronisées'});A.equal(cat.status,201,JSON.stringify(cat.body));
  await page.locator('#liste-categories').getByText('Boissons synchronisées',{exact:true}).waitFor({timeout:8500});
  await page.goto(server.base+'/espace/#/produits');await page.locator('#filtres-produits').waitFor({timeout:8500});
  const prod=await writer.post('/api/merchant/products',{name:'Jus synchronisé',price:1200,categoryId:cat.body.data.id,trackStock:true,stockQuantity:8});A.equal(prod.status,201,JSON.stringify(prod.body));
  await page.getByText('Jus synchronisé',{exact:true}).waitFor({timeout:8500});
  await page.goto(server.base+'/espace/#/stocks');const stock=page.locator('tr').filter({hasText:'Jus synchronisé'});await stock.getByText('8 en stock',{exact:true}).waitFor({timeout:8500});
  const maj=await writer.post(`/api/venues/${v.id}/stocks/${prod.body.data.id}`,{delta:4,motif:'Réapprovisionnement recette'});A.ok([200,201].includes(maj.status),JSON.stringify(maj.body));
  await stock.getByText('12 en stock',{exact:true}).waitFor({timeout:8500});

  await page.goto(server.base+'/espace/#/equipe');await page.locator('#liste-equipe').waitFor({timeout:8500});
  const member=await writer.post(`/api/venues/${v.id}/staff`,{displayName:'Serveuse synchronisée',username:'serveuse.sync63',role:'waitress',phone:'0708123456',password:'572943',permissions:[]});
  A.equal(member.status,201,JSON.stringify(member.body));await page.locator('#liste-equipe').getByText('Serveuse synchronisée',{exact:true}).waitFor({timeout:8500});

  await page.goto(server.base+'/espace/#/stocks');await page.getByRole('button',{name:'Achats et réserve',exact:true}).click();
  const reserve=page.locator('tr').filter({hasText:'Jus synchronisé'}).filter({has:page.locator('td strong')});await reserve.getByText('0',{exact:true}).waitFor({timeout:8500});
  const inv=await writer.post(`/api/venues/${v.id}/reserve/${prod.body.data.id}/inventory`,{expected:0,counted:7,motif:'Inventaire synchronisé'});A.equal(inv.status,200,JSON.stringify(inv.body));
  await reserve.getByText('7',{exact:true}).waitFor({timeout:8500});
  await page.goto(server.base+'/espace/#/consignations');await page.getByRole('button',{name:'Retirer une Consignation',exact:true}).click();
  await page.locator('#filtre-consignation [name=q]').blur();
  const cons=`/api/venues/${v.id}/consignments`,type=await writer.post(cons+'/types',{name:'Casier recette',unitLabel:'casier',depositXof:3000});A.equal(type.status,201,JSON.stringify(type.body));
  const depot=await writer.post(cons+'/deposits',{typeId:type.body.data.id,quantity:2,partyName:'Client dépôt synchronisé',partyPhone:'0708123489',idempotencyKey:'sync-recette-consignation-001'});A.equal(depot.status,201,JSON.stringify(depot.body));
  await page.getByRole('row').filter({hasText:'Client dépôt synchronisé'}).waitFor({timeout:8500});
  await page.locator('[data-consign-credit]').selectOption('credit');await page.locator('[data-credit-list]').waitFor({timeout:8500});await page.locator('[data-consign-credit]').blur();
  const credit=`/api/venues/${v.id}/credits`,uuid=require('node:crypto').randomUUID;
  const owed=await writer.post(credit,{customer:'Client crédit synchronisé',items:[{productId:prod.body.data.id,quantity:1}],requestKey:uuid()});A.equal(owed.status,201,JSON.stringify(owed.body));
  const creditRow=page.locator('[data-credit-list] article').filter({hasText:'Client crédit synchronisé'});await creditRow.getByText(/En cours/).waitFor({timeout:8500});
  const paid=await writer.post(credit+'/'+owed.body.data.id+'/payments',{amount:1200,method:'cash',requestKey:uuid()});A.equal(paid.status,201,JSON.stringify(paid.body));
  await creditRow.getByText(/Remboursé/).waitFor({timeout:8500});

 }finally{await browser?.close();await server?.close();await pool.end();}
});
