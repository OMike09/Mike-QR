'use strict';
const $=id=>document.getElementById(id), start=$('start'), verify=$('verify');
const labels={READY:'Prêt à lancer le paiement fictif.',SENDING:'Demande en cours ou résultat inconnu. Ne relancez pas : vérifiez Collectes dans FeexPay.',UNKNOWN:'Résultat non confirmé. Vérifiez Collectes ; ne créez pas un autre paiement.',PENDING:'Paiement fictif en attente de vérification.',MISMATCH:'La réponse ne correspond pas à cet essai. Rien n’a été confirmé.',FAILED:'Paiement fictif refusé.',CONFIRMED:'Paiement fictif confirmé. Aucune vraie commande modifiée.'};
let busy=false;
async function run(action=''){
 if(busy)return;busy=true;start.disabled=verify.disabled=true;
 try{
  const r=await fetch('/api/feexpay-sandbox-pilot'+action,{method:action?'POST':'GET',credentials:'same-origin',cache:'no-store'});
  if(!r.ok)throw Error(r.status===401?'Connectez-vous au compte marchand MikeResto.':r.status===403||r.status===404?'Pilote indisponible pour ce compte ou désactivé.':'Le pilote ne peut pas traiter cette demande.');
  const {data}=await r.json();$('etat').textContent=labels[data.status]||labels.UNKNOWN;$('description').hidden=!data.description;$('description').textContent=data.description?'Description dans Collectes : '+data.description:'';
  start.hidden=data.status!=='READY';verify.hidden=!['PENDING','MISMATCH','UNKNOWN','SENDING'].includes(data.status);
 }catch(e){$('etat').textContent=e.message;start.hidden=true;}
 finally{start.disabled=verify.disabled=false;busy=false;}
}
start.onclick=()=>void run('/start');verify.onclick=()=>void run('/verify');void run();
