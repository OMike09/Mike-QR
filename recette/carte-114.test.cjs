'use strict';
const test=require('node:test');const A=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const {PGlite}=require('@electric-sql/pglite');
const {ajouterCarteDeDepart}=require('../src/modules/catalog/starter');
const {createOrderService}=require('../src/modules/orders/service');
const ids=[1,2,3,4,5].map(i=>`00000000-0000-4000-8000-00000000000${i}`);
test('les nouveaux catalogues correspondent au type et n’écrasent pas les articles saisis',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`CREATE TABLE categories(id uuid primary key default gen_random_uuid(),venue_id uuid,name text,position int,service_mode text,deleted_at timestamptz);
 CREATE UNIQUE INDEX categories_names ON categories(venue_id,lower(name)) WHERE deleted_at IS NULL;
 CREATE TABLE products(id uuid primary key default gen_random_uuid(),venue_id uuid,category_id uuid,name text,price_xof bigint not null,is_available bool,position int,service_mode text,deleted_at timestamptz);
 CREATE UNIQUE INDEX products_names ON products(venue_id,lower(name)) WHERE deleted_at IS NULL;`);
 await db.query("INSERT INTO products(venue_id,name,price_xof) VALUES ($1,'Produit historique',1400)",[ids[4]]);
 await db.exec(fs.readFileSync(path.join(__dirname,'../src/db/migrations/136_catalogue_sans_prix.sql'),'utf8'));
 for(const [i,type] of ['restaurant','bar','maquis','hotel'].entries()){
  await ajouterCarteDeDepart(db,ids[i],type);
  const {rows:[r]}=await db.query(`SELECT count(*)::int AS total,count(price_xof)::int AS prix,count(*) FILTER(WHERE service_mode='direct')::int AS boissons,count(*) FILTER(WHERE NOT is_available)::int AS masques FROM products WHERE venue_id=$1`,[ids[i]]);
  A.deepEqual(r,{total:[27,15,15,0][i],prix:0,boissons:i===3?0:15,masques:0});
 }
 await db.query("UPDATE products SET price_xof=700 WHERE venue_id=$1 AND name='Coca-Cola'",[ids[0]]);
 await ajouterCarteDeDepart(db,ids[0],'restaurant');
 const {rows:[r]}=await db.query("SELECT count(*)::int AS total,max(price_xof)::int AS prix FROM products WHERE venue_id=$1",[ids[0]]);
 A.deepEqual(r,{total:27,prix:700});
 A.equal(Number((await db.query("SELECT price_xof FROM products WHERE venue_id=$1",[ids[4]])).rows[0].price_xof),1400);
});

test('une demande manuelle de commande sans prix est refusée avant toute écriture',async()=>{
 const calls=[];const db={query:async sql=>{calls.push(sql);if(sql.includes('FROM orders WHERE'))return {rows:[]};if(sql.includes('FROM products p'))return {rows:[{id:ids[1],name:'Coca-Cola',is_available:true,price_xof:null}]};if(sql.includes('kit78_formules_effectives'))return {rows:[]};throw Error('Requête imprévue');}};
 const service=createOrderService({pool:db});
 await A.rejects(service.createOrderWithClient(db,{venueId:ids[0],idempotencyKey:ids[2],items:[{productId:ids[1],quantity:1}]}),/prix de « Coca-Cola »/);
 A.equal(calls.length,3);
});
