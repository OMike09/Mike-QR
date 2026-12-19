'use strict';
// Module non monté dans le serveur HTTP. Injecter un adaptateur de production audité avant toute activation.
const {randomBytes}=require('node:crypto');
const refOk=x=>typeof x==='string'&&/^[a-z0-9-]{5,40}$/i.test(x);
const same=(a,b)=>a===b;
function money(x){if(typeof x==='number'&&!Number.isSafeInteger(x))return null;const s=typeof x==='string'||typeof x==='number'?String(x):'';return /^[1-9][0-9]{0,18}$/.test(s)?s:null;}
function createFeexpayOrders({pool,transaction,provider,scope}){
 if(!scope?.venueId||typeof scope.shop!=='string'||!scope.shop.trim()||scope.shop.length>100||provider?.environment!=='production'||typeof provider.readVerified!=='function')throw Error('Adaptateur production audité et périmètre pilote requis.');
 const q=(db,s,p)=>db.query(s,p);
 async function orderLocked(db,id){
  const {rows:[r]}=await q(db,`SELECT id,venue_id,status,payment_status,total_xof FROM orders WHERE id=$1 AND venue_id=$2 FOR UPDATE`,[id,scope.venueId]);
  if(!r)return null;
  const {rows:[extra]}=await q(db,`SELECT EXISTS(SELECT 1 FROM cash_receipts WHERE order_id=$1) OR EXISTS(SELECT 1 FROM payments WHERE order_id=$1 AND status IN ('pending','confirmed')) AS already`,[id]);
  return {...r,eligible:r.payment_status==='unpaid'&&!['cancelled','refused','completed'].includes(r.status)&&!extra.already&&!!money(r.total_xof)};
 }
 async function reserve(orderId){return transaction(pool,async db=>{
  const r=await orderLocked(db,orderId);if(!r?.eligible)return {state:'blocked'};
  const {rows:[old]}=await q(db,`SELECT id,merchant_reference,amount_xof,status FROM feexpay_order_intents WHERE order_id=$1 AND venue_id=$2 AND status IN ('reserved','pending','review','applied')`,[orderId,scope.venueId]);
  if(old)return {state:old.status,created:false,intent:old};
  const {rows:[intent]}=await q(db,`INSERT INTO feexpay_order_intents(venue_id,order_id,amount_xof,shop,merchant_reference) VALUES($1,$2,$3,$4,$5) RETURNING id,merchant_reference,amount_xof,status`,[scope.venueId,orderId,r.total_xof,scope.shop,'ks-'+randomBytes(12).toString('hex')]);
  return {state:'reserved',created:true,intent};
 });}
 async function bind(intentId,providerRef){
  if(!refOk(providerRef))throw Error('Référence prestataire invalide.');
  const {rows:[r]}=await q(pool,`UPDATE feexpay_order_intents SET provider_reference=$3,status='pending',touched_at=now() WHERE id=$1 AND venue_id=$2 AND status='reserved' AND provider_reference IS NULL RETURNING id`,[intentId,scope.venueId,providerRef]);
  return !!r;
 }
 async function verify(providerRef){
  if(!refOk(providerRef))return {state:'unknown'};
  const {rows:[i]}=await q(pool,`SELECT * FROM feexpay_order_intents WHERE provider_reference=$1 AND venue_id=$2`,[providerRef,scope.venueId]);
  if(!i||i.shop!==scope.shop)return {state:'unknown'};
  if(i.status!=='pending')return {state:i.status};
  // Le résultat vient d'une lecture serveur auprès du prestataire, jamais d'un retour navigateur.
  const proof=await provider.readVerified(providerRef);
  if(!proof||!same(proof.environment,'production')||!same(proof.reference,providerRef)||!same(proof.merchantReference,i.merchant_reference)||!same(proof.shop,i.shop)||!same(proof.currency,'XOF')||money(proof.amount)!==money(i.amount_xof))return {state:'unmatched'};
  if(!['SUCCESSFUL','FAILED'].includes(proof.status))return {state:'pending'};
  return transaction(pool,async db=>{
   const r=await orderLocked(db,i.order_id);
   const {rows:[locked]}=await q(db,`SELECT * FROM feexpay_order_intents WHERE id=$1 AND venue_id=$2 FOR UPDATE`,[i.id,scope.venueId]);
   if(!locked||locked.status!=='pending'||locked.provider_reference!==providerRef)return {state:locked?.status||'unknown'};
   const mark=async (status,paymentId=null)=>{await q(db,`UPDATE feexpay_order_intents SET status=$2,applied_payment_id=$3,touched_at=now() WHERE id=$1`,[i.id,status,paymentId]);return {state:status};};
   if(proof.status==='FAILED')return mark('failed');
   if(!r?.eligible||money(r.total_xof)!==money(i.amount_xof))return mark('review');
   const {rows:[p]}=await q(db,`INSERT INTO payments(venue_id,order_id,amount_xof,method,status,reference,confirmed_at) VALUES($1,$2,$3,'mobile_money','confirmed',$4,now()) ON CONFLICT (venue_id,method,reference) WHERE reference <> '' AND status='confirmed' DO NOTHING RETURNING id`,[scope.venueId,r.id,i.amount_xof,providerRef]);
   if(!p)return mark('review');
   await q(db,`UPDATE orders SET payment_status='paid',updated_at=now() WHERE id=$1 AND venue_id=$2`,[r.id,scope.venueId]);
   return mark('applied',p.id);
  });
 }
 return {reserve,bind,verify};
}
module.exports={createFeexpayOrders};
