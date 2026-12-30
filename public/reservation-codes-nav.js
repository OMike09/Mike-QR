'use strict';
(()=>{
 const page=location.pathname.split('/')[1];if(!['admin','espace','equipe','hotellerie'].includes(page))return;
 const normalize=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 let count=0,previous=null,ac=null,sounded=null;const arm=()=>{try{ac??=new AudioContext();void ac.resume().then(()=>{if(count>0&&sounded!==count)beep();}).catch(()=>{});}catch{}};document.addEventListener('pointerdown',arm,{once:true});document.addEventListener('keydown',arm,{once:true});
 function beep(){if(!ac||ac.state!=='running')return;const t=ac.currentTime;for(const [i,f] of [660,880].entries()){const o=ac.createOscillator(),g=ac.createGain(),at=t+i*.16;o.frequency.value=f;g.gain.setValueAtTime(.16,at);g.gain.exponentialRampToValueAtTime(.001,at+.15);o.connect(g).connect(ac.destination);o.start(at);o.stop(at+.16);}sounded=count;}
 function badge(a,n){let b=a.querySelector('[data-codes-count]');if(!n){b?.remove();return;}if(!b){b=document.createElement('span');b.dataset.codesCount='';b.style.cssText='margin-inline-start:.5em;background:#b91c1c;color:white;border-radius:999px;padding:.1em .45em;font-weight:700';a.append(b);}const label=n>99?'99+':String(n);if(b.textContent!==label)b.textContent=label;b.setAttribute('aria-label',n+' nouveaux codes');}
 async function poll(){try{const r=await fetch('/api/reservation-codes/unread',{cache:'no-store',credentials:'same-origin'});if(!r.ok)return;count=Number((await r.json()).data.count)||0;const a=document.querySelector('[data-reservation-codes-link]');if(a)badge(a,count);if(count>0&&(previous===null||count>previous))beep();if(!count)sounded=null;previous=count;}catch{}}
 const draw=()=>{const nav=document.querySelector(page==='admin'?'#nav':'#menu');if(!nav)return;
  const links=[...nav.querySelectorAll('a:not([data-reservation-codes-link])')];if(!links.length)return;
  const find=re=>links.find(a=>!a.hidden&&re.test(normalize([a.dataset.vue,a.getAttribute('href'),a.textContent].join(' '))));
  let anchor=find(page==='hotellerie'?/\breservations\b/:/hotels?\s+et\s+residences|\bhotellerie\b/)||find(/\breservations\b/);
  let after=Boolean(anchor);if(!anchor)anchor=find(/\bmessages\b|\bmon compte\b|\bparametres\b/)||links[0];
  while(anchor.parentElement!==nav&&anchor.parentElement.querySelectorAll('a').length===1)anchor=anchor.parentElement;
  let a=nav.querySelector('[data-reservation-codes-link]');if(!a){a=document.createElement('a');a.dataset.reservationCodesLink='';a.href='/codes-reservation.html?'+new URLSearchParams({retour:page});a.textContent='Codes de Réservation';window.KleanIconeLienMenu?.(a,'reservations');if(count)badge(a,count);}
  if(after){if(anchor.nextElementSibling!==a)anchor.after(a);}else if(anchor.previousElementSibling!==a)anchor.before(a);
 };
 draw();void poll();setInterval(poll,12000);window.addEventListener('focus',poll);new MutationObserver(draw).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
})();
