'use strict';
const {unauthorized,forbidden,notFound,conflict}=require('../http/http');
const {createSandbox,newDescription}=require('../modules/payments/feexpay-sandbox.cjs');
const path='/api/feexpay-sandbox-pilot';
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
 const read=async id=>(await pool.query('SELECT description,reference,status FROM feexpay_sandbox_pilot WHERE venue_id=$1 AND scenario=$2',[id,scenario])).rows[0];
 const view=r=>({data:{status:r?.status||'READY',description:r?.description||null,amount:500}});
 app.get(path,async c=>view(await read(await allowed(c))));
 app.post(path+'/start',async c=>{
  const id=await allowed(c),feex=client(),description=newDescription();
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
  if(!r?.reference||['CONFIRMED','FAILED'].includes(r.status))return view(r);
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
}
module.exports={registerFeexpayPilot};
