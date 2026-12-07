'use strict';
const services=new WeakMap();
function menuEvents(pool){
 if(services.has(pool))return services.get(pool);
 const listeners=new Set();let client,pending;
 function release(){const c=client;client=null;c?.release(true);}
 async function open(){if(client)return;pending ||= (async()=>{
  const c=await pool.connect();
  c.on('notification',n=>{if(n.channel==='md_menu_public')for(const f of listeners)if(f.key===n.payload||(n.payload==='menu:*'&&f.key.startsWith('menu:')))void f.signal();});
  c.on('error',()=>{if(client===c){release();for(const f of listeners)f.res.end();}});
  try{await c.query('LISTEN md_menu_public');client=c;}catch(e){c.release(true);throw e;}
 })().finally(()=>{pending=null;});await pending;}
 const connect=async(key,res,authorize)=>{
  await open();if(res.destroyed){if(!listeners.size)release();return;}
  let running=false,queued=false;
  const write=s=>{if(!res.destroyed&&!res.writableEnded&&!res.write(s))res.end();};
  const f={key,res,async signal(){if(running){queued=true;return;}running=true;try{if(authorize)await authorize();write('event: menu\ndata: {}\n\n');}catch{res.end();}finally{running=false;if(queued&&!res.destroyed&&!res.writableEnded){queued=false;void f.signal();}}}};
  listeners.add(f);
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'});
  const heartbeat=setInterval(()=>write(': maintien\n\n'),20000),expire=setTimeout(()=>res.end(),120000);
  heartbeat.unref();expire.unref();res.once('close',()=>{clearInterval(heartbeat);clearTimeout(expire);listeners.delete(f);if(!listeners.size)release();});
  write('retry: 5000\nevent: menu\ndata: {}\n\n');
 };
 services.set(pool,connect);return connect;
}
module.exports={menuEvents};
