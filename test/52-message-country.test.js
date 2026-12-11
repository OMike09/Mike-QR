'use strict';
const {test}=require('node:test');const A=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const {freshDatabase,startServer,createUser,client,TEST_PASSWORD}=require('./helpers');
test('Messagerie : un rattachement historique hors pays ne permet ni lecture ni écriture',async()=>{
 const db=await freshDatabase();let server;const previous=process.env.KLEAN_COUNTRIES_TEST;process.env.KLEAN_COUNTRIES_TEST='1';
 try{
 const manager=await createUser(db,{username:'manager.msg',displayName:'Gestionnaire BF',roles:['platform_manager']});
 await db.query("UPDATE users SET country_code='BF' WHERE id=$1",[manager]);
 const cases=[];
 for(const code of ['BF','CI','ML','TG']){
  const owner=await createUser(db,{username:'message.'+code.toLowerCase(),displayName:'Marchand '+code,roles:['merchant']});
  await db.query('UPDATE users SET country_code=$2,merchant_manager_id=$3 WHERE id=$1',[owner,code,manager]);
  const {rows:[venue]}=await db.query("INSERT INTO venues(owner_id,name,slug,venue_type,status,country_code) VALUES($1,$2,$3,'maquis','active',$4) RETURNING id",[owner,'Venue '+code,'message-'+code.toLowerCase(),code]);
  const {rows:[message]}=await db.query('INSERT INTO internal_messages(venue_id,sender_id,recipient_id,body,client_key,image) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[venue.id,owner,manager,'Historique '+code,randomUUID(),'data:image/png;base64,iVBORw0KGgo=']);
  cases.push({code,owner,venue:venue.id,message:message.id});
 }
 server=await startServer(db);const c=client(server.base);A.equal((await c.post('/api/auth/login',{identifier:'manager.msg',password:TEST_PASSWORD})).status,200);
 const [local,...autres]=cases;const p='/api/messages';
 A.deepEqual((await c.get(p+'/contacts')).body.data.venues.map(v=>v.id),[local.venue]);
 A.deepEqual((await c.get(p+'?q=Historique')).body.data.map(m=>m.id),[local.message]);
 A.deepEqual((await c.get(p+'/conversations')).body.data.map(m=>m.venue_id),[local.venue]);
 A.equal((await c.get(p+'/unread')).body.data.count,1);
 for(const x of autres){
  A.equal((await c.get(p+'/contacts?venue='+x.venue)).status,404);
  A.equal((await c.post(p,{venueId:x.venue,recipientId:x.owner,body:'Interdit',key:randomUUID()})).status,404);
  A.equal((await c.post(p+'/'+x.message+'/read',{})).status,404);
  A.equal((await c.post(p+'/conversations/read',{venueId:x.venue,peerId:x.owner})).body.data.updated,0);
  const img=await fetch(server.base+p+'/'+x.message+'/image',{headers:{cookie:c.cookie}});A.equal(img.status,404);await img.arrayBuffer();
 }
 A.equal((await c.post(p,{venueId:local.venue,recipientId:local.owner,body:'Autorisé',key:randomUUID()})).status,200);
 A.equal((await c.post(p+'/'+local.message+'/read',{})).status,200);
 const {rows:[result]}=await db.query('SELECT count(*)::int AS total,count(read_at)::int AS lus FROM internal_messages');A.deepEqual(result,{total:5,lus:1});
 const abort=new AbortController();const stream=await fetch(server.base+p+'/events',{headers:{cookie:c.cookie},signal:abort.signal});
 A.equal(stream.status,200);A.match(stream.headers.get('content-type'),/text\/event-stream/);
 const reader=stream.body.getReader(),dec=new TextDecoder();let buffer='';
 const evenement=async expected=>{const stop=setTimeout(()=>abort.abort(),8500);try{while(true){const match=/event: change\ndata: (.+)\n\n/.exec(buffer);if(match){buffer=buffer.slice(match.index+match[0].length);A.equal(JSON.parse(match[1]).count,expected);return;}const r=await reader.read();A.equal(r.done,false);buffer+=dec.decode(r.value,{stream:true});}}finally{clearTimeout(stop);}};
 try{
  await evenement(0);
  await db.query('UPDATE internal_messages SET read_at=NULL WHERE id=$1',[local.message]);
  await evenement(1);
  await db.query('UPDATE users SET merchant_manager_id=NULL WHERE id=$1',[local.owner]);
  await evenement(0);
 }finally{abort.abort();await reader.cancel().catch(()=>{});}
 await db.query('UPDATE users SET merchant_manager_id=NULL WHERE id=$1',[local.owner]);
 A.deepEqual((await c.get(p)).body.data,[]);
 }finally{if(previous===undefined)delete process.env.KLEAN_COUNTRIES_TEST;else process.env.KLEAN_COUNTRIES_TEST=previous;await server?.close();await db.end();}
});
