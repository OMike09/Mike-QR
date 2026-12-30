'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const {createMerchantService}=require('../src/modules/admin/merchants');
const root=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`CREATE DOMAIN code_court AS text;
 CREATE TABLE users(id uuid primary key default gen_random_uuid(),email text,username text,display_name text,phone text,password_hash text,status text,must_change_password bool,merchant_manager_id uuid);
 CREATE TABLE venues(id uuid primary key default gen_random_uuid(),owner_id uuid references users,name text,slug text,city text,status text,deleted_at timestamptz,public_contacts jsonb default '{}',logo_url text,cover_url text,
 venue_type code_court DEFAULT 'maquis' CONSTRAINT venues_venue_type_check CHECK(venue_type in ('hotel','maquis','bar','restaurant')));
 CREATE TABLE user_roles(user_id uuid,role_code text,granted_by uuid);
 CREATE TABLE audit_log(actor_id uuid,actor_label text,actor_role text,action text,entity_type text,entity_id uuid,summary text,request_id text);`);
 const migration=read('src/db/migrations/073_hotellerie_foundation.sql');
 await db.exec(migration.slice(migration.indexOf('CREATE TABLE hotel_activities'),migration.indexOf('CREATE TABLE hotel_activity_requests')));
 await db.exec(read('src/db/migrations/084_venue_type_registry.sql'));
 const {rows:[actor]}=await db.query("insert into users(display_name) values('Gestionnaire recette') returning id");
 const pool={query:db.query.bind(db),connect:async()=>({query:db.query.bind(db),release(){}})};
 const service=createMerchantService({pool});
 const args={displayName:'Marchand de recette',username:'marchand.recette',venueName:'Établissement de recette',city:'Bouaké',passwordHash:'fixture-sans-authentification',actor:{userId:actor.id,displayName:'Gestionnaire recette',roles:['platform_manager']}};
 return {db,service,args};
}

test('la création assistée conserve le type choisi et ouvre seulement l’activité hôtel appropriée',async t=>{
 const {db,service,args}=await fixture(t);
 for (const code of ['hotel','bar']){
  const user=await service.create({...args,username:'recette.'+code,venueType:code});
  assert.equal(user.status,'active');assert.equal(user.venue.status,'active');assert.equal(user.venue.venue_type,code);
  const {rows:[result]}=await db.query(`SELECT u.must_change_password,u.merchant_manager_id,
   EXISTS(SELECT 1 FROM hotel_activities h WHERE h.venue_id=v.id) AS hotel
   FROM users u JOIN venues v ON v.owner_id=u.id WHERE v.id=$1`,[user.venue.id]);
  assert.equal(result.merchant_manager_id,args.actor.userId); assert.equal(result.must_change_password,true);assert.equal(result.hotel,code==='hotel');
 }
});

test('pas de retour silencieux vers Maquis si le type est absent ou invalide',async t=>{
 const {db,service,args}=await fixture(t);
 for (const venueType of [undefined,'inconnu','cafe']) await assert.rejects(service.create({...args,venueType}),/Choisissez un type/);
 await assert.rejects(service.create({...args,venueName:'',venueType:'hotel'}),/nom de l’établissement/);
 const {rows:[row]}=await db.query('select count(*)::int as n from users'); assert.equal(row.n,1);
});

test('le module de changement initial se charge et ouvre la destination après un enregistrement réussi',async()=>{
 const handlers={}, elems={};
 const make=()=>({value:'',style:{},dataset:{},classList:{toggle(){}},addEventListener(name,fn){this[name]=fn;},focus(){},querySelectorAll(){return [];},querySelector(){return make();}});
 const rootNode={...make(),querySelector(key){return elems[key]??=(make());},querySelectorAll(){return [];}};
 const window={}; const API={post:async (...params)=>{handlers.sent=params;}};
 vm.runInNewContext(read('public/espace/mdp-impose.js'),{window,API,setTimeout});
 assert.equal(window.MDP_IMPOSE.force('123456'),1);
 const complete=window.MDP_IMPOSE.afficher(rootNode,{ouvrirApres:()=>{handlers.open=true;}});
 const form=elems['#form-mdp-impose'];
 assert.ok(form?.submit);
 for (const [key,value] of [['#mdp-provisoire','123456'],['#mdp-nouveau','234567'],['#mdp-confirme','234567']]){rootNode.querySelector(key).value=value;}
 await form.submit({preventDefault(){}});await complete;
 assert.equal(handlers.sent[0],'/api/auth/change-password');assert.equal(handlers.open,true);
});
