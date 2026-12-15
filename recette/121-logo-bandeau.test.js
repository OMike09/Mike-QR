'use strict';
const A=require('node:assert/strict'),{test}=require('node:test'),sharp=require('sharp');const {freshDatabase,startServer,createUser}=require('./helpers');
test('Logo historique JPEG crème : variante bandeau transparente, original préservé et accès privé inchangé',async()=>{
 const db=await freshDatabase();let s;try{
 const owner=await createUser(db,{username:'logo.historique',displayName:'Audit',roles:['merchant']});const {rows:[v]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status) VALUES($1,'Logo historique','logo-historique','bar','active') RETURNING id",[owner]);
 const jpg=await sharp(Buffer.from('<svg width="200" height="200"><rect width="200" height="200" fill="#f5eee2"/><circle cx="100" cy="100" r="79" fill="#17233a"/><circle cx="100" cy="100" r="29" fill="#d9ab59"/></svg>')).jpeg().toBuffer();
 const {rows:[m]}=await db.query("INSERT INTO media(venue_id,owner_id,kind,mime,bytes,data,checksum) VALUES($1,$2,'logo','image/jpeg',$3,$4,'local') RETURNING id",[v.id,owner,jpg.length,jpg]);
 s=await startServer(db);const url=s.base+'/api/media/'+m.id;let r=await fetch(url);A.deepEqual(Buffer.from(await r.arrayBuffer()),jpg);
 r=await fetch(url+'?logo=transparent');A.equal(r.status,200);A.equal(r.headers.get('content-type'),'image/webp');A.equal(r.headers.get('cache-control'),'no-store');const b=Buffer.from(await r.arrayBuffer());A.equal((await sharp(b).ensureAlpha().raw().toBuffer())[3],0);
 await db.query("UPDATE venues SET status='pending' WHERE id=$1",[v.id]);A.equal((await fetch(url+'?logo=transparent')).status,404);
 }finally{await s?.close();await db.end();}
});
