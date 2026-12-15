'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),{PGlite}=require('@electric-sql/pglite');
const source=fs.readFileSync('src/routes/hotel.routes.js','utf8'),ctx=vm.createContext({forbidden:s=>Error(s)});vm.runInContext(source.slice(source.indexOf('async function consumeReservationAccessCode'),source.indexOf('function occupancy')),ctx);
test('PostgreSQL : un code attribué devient utilisé dans la transaction du pass et n’est pas consommé si elle échoue',async()=>{
 const db=new PGlite();try{await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,status text);CREATE TABLE venues(id uuid PRIMARY KEY,owner_id uuid);CREATE TABLE venue_members(venue_id uuid,user_id uuid,role_code text,status text);CREATE TABLE venue_merchant_accounts(venue_id uuid,user_id uuid,status text);CREATE TABLE hotel_directory_preparation(singleton boolean);CREATE TABLE passes(code text PRIMARY KEY);`);await db.exec(fs.readFileSync('src/db/migrations/107_directory_reservation_codes.sql','utf8'));
 const venue='11111111-1111-1111-1111-111111111111',owner='22222222-2222-2222-2222-222222222222',issuer='33333333-3333-3333-3333-333333333333';
 await db.query("INSERT INTO users(id,status) VALUES($1,'active'),($2,'active')",[owner,issuer]);await db.query('INSERT INTO venues(id,owner_id) VALUES($1,$2)',[venue,owner]);await db.query("INSERT INTO hotel_directory_access_codes(code,venue_id,recipient_id,issuer_id) VALUES('RES-1D3TE4',$1,$2,$3)",[venue,owner,issuer]);
 const adapt=tx=>({query:async(sql,args)=>{const r=await tx.query(sql,args);return {...r,rowCount:r.rows.length};}});
 await A.rejects(db.transaction(async tx=>{await ctx.consumeReservationAccessCode(adapt(tx),venue,'RES-1D3TE4');throw Error('pass indisponible');}),/pass indisponible/);
 A.equal((await db.query("SELECT used_at FROM hotel_directory_access_codes WHERE code='RES-1D3TE4'")).rows[0].used_at,null);
 await db.transaction(async tx=>{await ctx.consumeReservationAccessCode(adapt(tx),venue,'RES-1D3TE4');await tx.query("INSERT INTO passes VALUES('RES-1D3TE4')");});await A.rejects(ctx.consumeReservationAccessCode(adapt(db),venue,'RES-1D3TE4'),/déjà été utilisé/);A.ok((await db.query('SELECT used_at FROM hotel_directory_access_codes')).rows[0].used_at);
 }finally{await db.close();}
});
