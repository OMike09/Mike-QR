'use strict';
(()=>{
 const pay=document.getElementById('pay');
 const amount=Number(new URLSearchParams(location.search).get('montant'));
 if(Number.isSafeInteger(amount)&&amount>=1&&amount<=1000000){
  const text=new Intl.NumberFormat('fr-CI').format(amount)+' F CFA';
  for(const el of document.querySelectorAll('[data-amount]'))el.textContent=text;
  pay.textContent='Payer '+text;document.getElementById('sample').textContent='MAQUETTE · TARIF SAISI · AUCUN PAIEMENT';
 }
 pay.onclick=()=>{document.getElementById('note').textContent='Aperçu uniquement : aucun paiement n’a été lancé.';};
})();
