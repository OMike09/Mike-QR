'use strict';
const {randomBytes}=require('node:crypto');
const HOST='https://sandbox-api.feexpay.me';
const REF=/^[a-z0-9-]{5,100}$/i;
const TAG=/^klean-[a-f0-9]{24}$/;
const statuses=new Set(['SUCCESSFUL','FAILED','PENDING']);
function createSandbox({apiKey,shop,fetchImpl=globalThis.fetch}){
 if(typeof apiKey!=='string'||!/^test_key_[A-Za-z0-9._-]+$/.test(apiKey))throw Error('Clé sandbox requise');
 if(typeof shop!=='string'||!REF.test(shop))throw Error('Identifiant Shop sandbox invalide');
 async function call(path,body){
  const r=await fetchImpl(HOST+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+apiKey,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  if(!r.ok)throw Error(`FeexPay sandbox : HTTP ${r.status}`);
  const j=await r.json();return typeof j?.status==='string'?j:j?.data||j;
 }
 async function startFixture({description,fixture='success'}){
  const phoneNumber=new Map([['success','2250500000000'],['refused','2250500000001'],['pending','2250500000006'],['webhook','2250500000005']]).get(fixture);
  if(!phoneNumber)throw Error('Scénario sandbox invalide');
  if(!TAG.test(description||''))throw Error('Description pilote invalide');
  const j=await call('/api/transactions/public/requesttopay/mtn_ci',{shop,amount:500,phoneNumber,description});
  if(!REF.test(j?.reference||''))throw Error('Référence FeexPay absente ou invalide');
  return {reference:j.reference,amount:500,description};
 }
 async function read(reference){
  if(typeof reference!=='string'||!REF.test(reference))throw Error('Référence invalide');
  const j=await call('/api/transactions/public/single/status/'+encodeURIComponent(reference));
  return {status:statuses.has(j?.status)?j.status:'UNKNOWN',reference:j?.reference,amount:j?.amount,currency:j?.currency,description:j?.description};
 }
 async function verify(expected){
  if(!expected||!TAG.test(expected.description||'')||expected.amount!==500)throw Error('Tentative pilote locale invalide');
  const r=await read(expected.reference);
  if(r.reference!==expected.reference||r.amount!==expected.amount||r.description!==expected.description||(r.currency!==undefined&&r.currency!=='XOF'))return {status:'MISMATCH',confirmed:false};
  return {status:r.status,confirmed:r.status==='SUCCESSFUL'};
 }
 return {startFixture,read,verify};
}
const newDescription=()=>`klean-${randomBytes(12).toString('hex')}`;
module.exports={createSandbox,newDescription};
