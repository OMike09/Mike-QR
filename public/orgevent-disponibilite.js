'use strict';
(()=>{
 const html=document.documentElement;
 function protectAdmin(){if(!html.classList.contains('orgevent-actif')&&location.pathname.startsWith('/admin')&&/^#\/(?:ogevent|messages-ogevent)(?:[/?]|$)/i.test(location.hash))location.replace('#/');}
 function apply(enabled){html.classList.toggle('orgevent-actif',enabled);protectAdmin();const mode=document.querySelector('#mode-connexion');if(!enabled&&mode?.value==='initial'){mode.value='password';if(mode.value!=='password')mode.selectedIndex=0;mode.dispatchEvent(new Event('change'));}if(enabled&&mode&&new URLSearchParams(location.search).get('ogevent')==='initial'&&!mode.dataset.orgInitial){mode.dataset.orgInitial='1';mode.value='initial';mode.dispatchEvent(new Event('change'));}}
 async function refresh(){try{const r=await fetch('/api/public/module-state/ogevent',{cache:'no-store'});apply(r.ok&&(await r.json()).data.enabled===true);}catch{apply(false);}}
 window.OrgEventDisponibilite={refresh};void refresh();window.addEventListener('focus',refresh);window.addEventListener('hashchange',protectAdmin);setInterval(refresh,15000);
})();
