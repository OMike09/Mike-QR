'use strict';
(()=>{
 const page=location.pathname.split('/')[1];if(!['admin','espace','equipe','hotellerie'].includes(page))return;
 const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const draw=()=>{const nav=document.querySelector(page==='admin'?'#nav':'#menu');if(!nav)return;
  const links=[...nav.querySelectorAll('a:not([data-reservation-codes-link])')];if(!links.length)return;
  const find=re=>links.find(a=>!a.hidden&&re.test(normalize([a.dataset.vue,a.getAttribute('href'),a.textContent].join(' '))));
  let anchor=find(page==='hotellerie'?/\breservations\b/:/hotels?\s+et\s+residences|\bhotellerie\b/)||find(/\breservations\b/);
  let after=Boolean(anchor);if(!anchor)anchor=find(/\bmessages\b|\bmon compte\b|\bparametres\b/)||links[0];
  while(anchor.parentElement!==nav&&anchor.parentElement.querySelectorAll('a').length===1)anchor=anchor.parentElement;
  let a=nav.querySelector('[data-reservation-codes-link]');if(!a){a=document.createElement('a');a.dataset.reservationCodesLink='';a.href='/codes-reservation.html?'+new URLSearchParams({retour:page});a.textContent='Codes de Réservation';}
  if(after){if(anchor.nextElementSibling!==a)anchor.after(a);}else if(anchor.previousElementSibling!==a)anchor.before(a);
 };
 draw();new MutationObserver(draw).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
})();
