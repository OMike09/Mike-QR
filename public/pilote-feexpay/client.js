'use strict';
const $=id=>document.getElementById(id),pay=$('payer'),verify=$('verifier'),status=$('statut');let busy=false;
const choix=new URLSearchParams(location.search).get('scenario');
const variants=new Map([['refused',['TEST-95-R','Scénario : refus immédiat (solde insuffisant simulé).']],['pending',['TEST-95-A','Scénario : en attente, puis refus simulé.']],['automatic',['TEST-96','Confirmation automatique : après avoir lancé, fermez la page et revenez dans une minute.']]]);
const variant=variants.get(choix);const endpoint='/api/feexpay-sandbox-pilot/'+(variant?choix:'client');
if(variant){$('numero').textContent=variant[0];$('scenario').textContent=variant[1];$('scenario').hidden=false;}
const labels={READY:'Non payée — commande fictive',SENDING:'Envoi en cours ou résultat inconnu — ne relancez pas.',UNKNOWN:'Résultat non confirmé — vérifiez Collectes sans relancer.',PENDING:'Paiement en attente de confirmation',MISMATCH:'Paiement non confirmé : la réponse ne correspond pas à la commande.',FAILED:'Paiement refusé — commande fictive non payée',CONFIRMED:'Payée — paiement fictif confirmé par FeexPay'};
async function run(action=''){
 if(busy)return;busy=true;pay.disabled=verify.disabled=true;
 try{const r=await fetch(endpoint+action,{method:action?'POST':'GET',credentials:'same-origin',cache:'no-store'});
  if(!r.ok)throw Error(r.status===401?'Connectez-vous avec le compte marchand de MikeResto.':r.status===404||r.status===403?'Suivi de test indisponible pour ce compte.':'Demande non confirmée. Actualisez le suivi sans relancer un paiement.');
  const {data}=await r.json();status.dataset.state=data.status;status.textContent=labels[data.status]||labels.UNKNOWN;
  if(choix==='automatic'&&data.confirmedByWebhook)status.textContent='Payée — paiement fictif confirmé automatiquement par FeexPay';
  pay.hidden=data.status!=='READY';verify.hidden=choix==='automatic'||!['PENDING','UNKNOWN','MISMATCH','SENDING'].includes(data.status);$('collecte').hidden=!data.description;$('collecte').textContent=data.description?'Description dans Collectes : '+data.description:'';
 }catch(e){status.textContent=e.message;pay.hidden=true;}
 finally{busy=false;pay.disabled=verify.disabled=false;}
}
pay.onclick=()=>void run('/start');verify.onclick=()=>void run('/verify');void run();
