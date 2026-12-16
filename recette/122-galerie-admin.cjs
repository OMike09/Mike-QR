'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');const {Pool}=require('pg');const sharp=require('sharp');const fs=require('node:fs');
const {registerQrGallery}=require('../src/routes/qr-gallery.routes');
process.env.NODE_ENV='test';
test('Galerie : droits, téléchargement, doublons, remplacement et retrait sur PostgreSQL',async()=>{
 const connectionString=process.env.DATABASE_URL_TEST;if(!connectionString||!new URL(connectionString).pathname.includes('audit'))throw Error('Utiliser une base de recette dédiée (nom audit…)');
 const parent=new Pool({connectionString}),schema='gallery_'+Date.now();await parent.query('CREATE SCHEMA '+schema);const pool=new Pool({connectionString,options:'-c search_path='+schema+',public'});
 try{
 await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),country_code text,status text DEFAULT 'active',deleted_at timestamptz);CREATE TABLE venues(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text);CREATE TABLE platform_countries(code text PRIMARY KEY,name text,is_active boolean DEFAULT true);CREATE TABLE audit_log(actor_id uuid,actor_label text,action text,entity_type text,entity_id uuid,summary text,after_data jsonb);INSERT INTO platform_countries(code,name) VALUES('CI','Côte d’Ivoire'),('BF','Burkina Faso');`);
 await pool.query(fs.readFileSync(require.resolve('../src/db/migrations/064_qr_gallery.sql'),'utf8'));await pool.query("ALTER TABLE qr_gallery_entries ADD COLUMN country_code text,ADD COLUMN brand_name text NOT NULL DEFAULT ''");
 const {rows:users}=await pool.query("INSERT INTO users(country_code) VALUES('CI'),('CI'),('BF'),('CI') RETURNING id");
 const pdg={isPlatformAdmin:true,roles:[],userId:users[0].id},manager={roles:['platform_manager'],userId:users[1].id,can:x=>x==='gallery.publish_country'},outside={...manager,userId:users[2].id},merchant={roles:['merchant'],userId:users[3].id,can:()=>false};
 const paths=new Map();registerQrGallery({put:(p,f)=>paths.set('PUT '+p,f),get:(p,f)=>paths.set('GET '+p,f),post:(p,f)=>paths.set('POST '+p,f)},{pool});
 const go=async(method,path,{a=pdg,body={},params={},query=''}={})=>{const headers={};try{return {...await paths.get(method+' /api/qr-gallery'+path)({auth:{access:a},body,params,query:new URLSearchParams(query),res:{setHeader:(k,v)=>headers[k]=v}}),headers};}catch(err){return {status:err.status||err.statusCode,code:err.code,message:err.message};}};
 const art=async background=>'data:image/png;base64,'+(await sharp({create:{width:55,height:45,channels:3,background}}).png().toBuffer()).toString('base64');
 const form={name:'Rosé Sélection',category:'Vins',image:await art('red')};delete process.env.KLEAN_COUNTRIES_TEST;
 const first=await go('POST','/admin/publish',{body:form});A.ok(first.data?.id,JSON.stringify(first));const id=first.data.id;
 for(const body of [{...form,name:'Autre vin'},{...form,name:'rose   selection',image:await art('blue')}])A.equal((await go('POST','/admin/publish',{body})).code,'GALLERY_DUPLICATE');
 A.equal((await go('GET','/admin/download/:id',{a:merchant,params:{id}})).status,403);A.match((await go('GET','/admin/download/:id',{params:{id}})).headers['Content-Disposition'],/^attachment;/);
 const old=(await pool.query('SELECT blob_id FROM qr_gallery_entries WHERE id=$1',[id])).rows[0].blob_id;A.ok((await go('POST','/admin/publish',{body:{...form,id,image:await art('blue')}})).data.id);
 A.notEqual((await pool.query('SELECT blob_id FROM qr_gallery_entries WHERE id=$1',[id])).rows[0].blob_id,old);A.ok((await go('GET','/image/:id',{params:{id:old}})).raw);
 await pool.query("INSERT INTO qr_gallery_entries(actor_id,name,category,blob_id,state) SELECT actor_id,'Autre entrée',category,blob_id,'published' FROM qr_gallery_entries WHERE id=$1",[id]);
 A.ok((await go('GET','/admin',{query:'state=published'})).data.every(r=>r.doublons.length===1));
 const removal={params:{id},body:{state:'withdrawn',reason:'Test retrait'}};A.equal((await go('POST','/admin/:id/decision',{...removal,a:merchant})).status,403);A.equal((await go('POST','/admin/:id/decision',removal)).data.ok,true);
 process.env.KLEAN_COUNTRIES_TEST='1';const national=await go('POST','/admin/country-publish',{a:manager,body:{...form,countryCode:'CI'}});A.equal(national.status,201,JSON.stringify(national));const n=national.data.id;
 A.ok((await go('GET','/admin/download/:id',{a:manager,params:{id:n}})).raw);A.equal((await go('GET','/admin/download/:id',{a:outside,params:{id:n}})).status,404);
 A.equal((await go('POST','/admin/country-publish',{a:outside,body:{...form,id:n,countryCode:'BF'}})).status,404);
 A.equal((await go('POST','/admin/:id/decision',{...removal,a:outside,params:{id:n}})).status,404);
 A.equal((await go('POST','/admin/:id/decision',{...removal,a:manager,params:{id:n}})).data.ok,true);
 }finally{delete process.env.KLEAN_COUNTRIES_TEST;await pool.end();await parent.query('DROP SCHEMA '+schema+' CASCADE');await parent.end();}
});
