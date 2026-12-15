'use strict';
(()=>{
 const page=location.pathname.split('/')[1];if(!['admin','espace','equipe','hotellerie'].includes(page))return;
 const draw=()=>{const nav=document.querySelector(page==='admin'?'#nav':'#menu');if(!nav||nav.querySelector('[data-reservation-codes-link]'))return;
  const a=document.createElement('a');a.dataset.reservationCodesLink='';a.href='/codes-reservation.html?'+new URLSearchParams({retour:page});a.textContent='Codes de Réservation';nav.append(a);};
 draw();const observer=new MutationObserver(draw);observer.observe(document.body,{childList:true,subtree:true});
})();
