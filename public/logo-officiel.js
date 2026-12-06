'use strict';
(()=>{
 const fallback='/icons/qria-192.png?v=77';let current='',busy=false;
 function render(src){if(src===current)return;current=src;for(const img of document.querySelectorAll('[data-logo-officiel]')){img.onerror=()=>{if(img.getAttribute('src')!==fallback)img.src=fallback;};img.src=src;}
  let icon=document.querySelector('link[data-logo-officiel-icon]');if(!icon){icon=document.createElement('link');icon.rel='icon';icon.dataset.logoOfficielIcon='';document.head.append(icon);}icon.href=src;
 }
 async function update(){if(busy||document.hidden)return;busy=true;try{const r=await fetch('/api/public/settings',{cache:'no-store'});if(!r.ok)return;const {data}=await r.json();const u=new URL(data.logoUrl||fallback,location.origin);if(u.protocol!=='https:'&&u.origin!==location.origin)return;if(u.pathname==='/icons/icone.svg'&&u.origin===location.origin){render(fallback);return;}u.searchParams.set('charte',String(data.charteVersion||1));render(u.href);}catch{}finally{busy=false;}}
 void update();setInterval(update,30000);document.addEventListener('visibilitychange',update);window.addEventListener('pageshow',update);
})();
