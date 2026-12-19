'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const {unauthorized,forbidden,notFound,conflict}=require('../http/http');
const {createSandbox,newDescription}=require('../modules/payments/feexpay-sandbox.cjs');
const path='/api/feexpay-sandbox-pilot';
function signed(headers,raw,secret,now=Date.now()){
 const t=headers['x-feexpay-timestamp'],id=headers['x-feexpay-delivery-id'],h=headers['x-feexpay-signature'];
 if(!/^fxp_whsec_[A-Za-z0-9_-]{12,200}$/.test(secret||'')||!Buffer.isBuffer(raw)||typeof t!=='string'||!/^\d{10}$/.test(t)||Math.abs(now/1000-Number(t))>300||typeof id!=='string'||!/^[A-Za-z0-9-]{8,100}$/.test(id)||typeof h!=='string'||h.length>1024)return false;
 const mac=createHmac('sha256',secret).update(`${t}.${id}.`).update(raw).digest();
 return h.split(',').some(x=>{const m=/^v1=([a-f0-9]{64})$/i.exec(x.trim());return m&&timingSafeEqual(mac,Buffer.from(m[1],'hex'));});
}
function registerFeexpayPilot(app,{pool,env=process.env,adapter=createSandbox}){
 async function allowed(c){
  c.res.setHeader('Cache-Control','no-store');
  if(env.FEEXPAY_PILOT_ENABLED!=='true')throw notFound();
  const a=c.auth?.access;if(!a)throw unauthorized();
  if(a.mustChangePassword||!a.roles?.includes('merchant'))throw forbidden();
  const {rows}=await pool.query(`SELECT v.id FROM venues v JOIN users u ON u.id=v.owner_id
    WHERE v.slug=$1 AND u.username=$2 AND v.owner_id=$3 AND v.status='active'
      AND u.status IN ('active','activated') AND v.deleted_at IS NULL AND u.deleted_at IS NULL`,['mikeresto-414a','mik01',a.userId]);
  if(rows.length!==1)throw forbidden('Ce pilote est réservé au propriétaire de MikeResto.');
  return rows[0].id;
 }
 const client=()=>{try{return adapter({apiKey:env.FEEXPAY_SANDBOX_KEY,shop:env.FEEXPAY_SANDBOX_SHOP});}catch{throw conflict('Variables sandbox absentes ou non valides.');}};
 function registerScenario(path,scenario,fixture='success'){
 const read=async id=>(await pool.query('SELECT description,reference,status,confirmed_by_webhook_at FROM feexpay_sandbox_pilot WHERE venue_id=$1 AND scenario=$2',[id,scenario])).rows[0];
 const view=r=>({data:{status:r?.status||'READY',description:r?.description||null,amount:500,confirmedByWebhook:!!r?.confirmed_by_webhook_at}});
 app.get(path,async c=>view(await read(await allowed(c))));
 app.post(path+'/start',async c=>{
  const id=await allowed(c);
  if(scenario==='webhook'&&!/^fxp_whsec_[A-Za-z0-9_-]{12,200}$/.test(env.FEEXPAY_SANDBOX_WEBHOOK_SECRET||''))throw conflict('Configurez d’abord le secret du webhook sandbox.');
  const feex=client(),description=newDescription();
  const reservation=await pool.query(`INSERT INTO feexpay_sandbox_pilot(venue_id,description,scenario) VALUES($1,$2,$3) ON CONFLICT(venue_id,scenario) DO NOTHING RETURNING venue_id`,[id,description,scenario]);
  if(!reservation.rows.length)return view(await read(id));
  try{
   const {reference}=await feex.startFixture({description,fixture});
   await pool.query(`UPDATE feexpay_sandbox_pilot SET reference=$2,status='PENDING' WHERE venue_id=$1 AND scenario=$3 AND status='SENDING'`,[id,reference,scenario]);
  }catch{
   await pool.query(`UPDATE feexpay_sandbox_pilot SET status='UNKNOWN' WHERE venue_id=$1 AND scenario=$2 AND status='SENDING'`,[id,scenario]);
  }
  return view(await read(id));
 });
 app.post(path+'/verify',async c=>{
  const id=await allowed(c),r=await read(id);
  if(scenario==='webhook'||!r?.reference||['CONFIRMED','FAILED'].includes(r.status))return view(r);
  let v;try{v=await client().verify({reference:r.reference,description:r.description,amount:500});}catch{throw conflict('Vérification FeexPay indisponible. Réessayez la vérification, pas l’encaissement.');}
  const state=v.confirmed?'CONFIRMED':['FAILED','MISMATCH','PENDING'].includes(v.status)?v.status:'UNKNOWN';
  await pool.query(`UPDATE feexpay_sandbox_pilot SET status=$3 WHERE venue_id=$1 AND reference=$2 AND scenario=$4 AND status NOT IN ('CONFIRMED','FAILED')`,[id,r.reference,state,scenario]);
  return view(await read(id));
 });
 }
 registerScenario(path,'merchant');
 registerScenario(path+'/client','client');
 registerScenario(path+'/refused','refused','refused');
 registerScenario(path+'/pending','pending','pending');
 registerScenario(path+'/automatic','webhook','webhook');
 app.post(path+'/webhook',async c=>{
  c.res.setHeader('Cache-Control','no-store');
  if(env.FEEXPAY_PILOT_ENABLED!=='true'||!env.FEEXPAY_SANDBOX_WEBHOOK_SECRET)throw notFound();
  const headers=c.req.headers;
  if(!signed(headers,c.rawBody,env.FEEXPAY_SANDBOX_WEBHOOK_SECRET))throw unauthorized();
  const ref=c.body?.reference,delivery=headers['x-feexpay-delivery-id'];
  if(typeof ref!=='string'||!/^[a-z0-9-]{5,100}$/i.test(ref))return {data:{received:true}};
  const {rows:[r]}=await pool.query(`SELECT p.description,p.reference,p.status FROM feexpay_sandbox_pilot p JOIN venues v ON v.id=p.venue_id JOIN users u ON u.id=v.owner_id
   WHERE p.reference=$1 AND p.scenario='webhook' AND v.slug='mikeresto-414a' AND u.username='mik01'
    AND v.status='active' AND u.status IN ('active','activated') AND v.deleted_at IS NULL AND u.deleted_at IS NULL`,[ref]);
  if(!r||['CONFIRMED','FAILED'].includes(r.status))return {data:{received:true}};
  if((await pool.query('SELECT 1 FROM feexpay_sandbox_webhook_deliveries WHERE delivery_id=$1',[delivery])).rows.length)return {data:{received:true}};
  const again=()=>({status:503,data:{received:false}});
  let v;try{v=await client().verify({reference:r.reference,description:r.description,amount:500});}catch{return again();}
  if(!v.confirmed&&v.status!=='FAILED')return again();
  const state=v.confirmed?'CONFIRMED':'FAILED';
  await pool.query(`WITH accepted AS (
   INSERT INTO feexpay_sandbox_webhook_deliveries(delivery_id,reference) VALUES($1,$2) ON CONFLICT(delivery_id) DO NOTHING RETURNING reference
  ) UPDATE feexpay_sandbox_pilot p SET status=$3,confirmed_by_webhook_at=CASE WHEN $3='CONFIRMED' THEN now() END
    FROM accepted a WHERE p.reference=a.reference AND p.scenario='webhook' AND p.status NOT IN ('CONFIRMED','FAILED')`,[delivery,ref,state]);
  return {data:{received:true}};
 });
}
module.exports={registerFeexpayPilot,signed};
