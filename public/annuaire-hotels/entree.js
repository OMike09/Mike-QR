'use strict';
(()=>{
 const qr=location.pathname.match(/^\/q\/([A-Za-z0-9]{4,24})\/?$/)?.[1],b=document.querySelector('#hotel-directory-entry'),status=document.querySelector('#hotel-directory-entry-status');if(!qr||!b||!status)return;
 let enabled=false,serial=0;
 function paint(){const ready=document.documentElement.dataset.qrMenuReady==='1';b.hidden=!enabled||!ready;const pub=document.querySelector('#qr-public-badge'),table=document.querySelector('#table');if(pub)pub.hidden=b.hidden||!table?.hidden;}
 document.addEventListener('qr-menu-state',paint);
 async function sync(){const own=++serial;try{const res=await fetch('/api/public/hotel-directory/status?'+new URLSearchParams({qr}),{cache:'no-store'});const d=await res.json();if(own===serial){enabled=res.ok&&d.data.enabled;paint();}}catch{if(own===serial){enabled=false;paint();}}}
 b.onclick=async()=>{if(!enabled||b.hidden)return;b.disabled=true;status.textContent='';try{const r=await fetch('/api/public/hotel-directory/pass',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({qr}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Le service est indisponible.');try{sessionStorage.setItem('klean.directory.source',location.pathname);}catch{}location.assign('/annuaire-hotels/');}catch(e){status.textContent=e.message;void sync();}finally{b.disabled=false;}};
 window.addEventListener('pageshow',sync);window.addEventListener('focus',sync);const timer=setInterval(()=>{if(!document.hidden)void sync();},15000);window.addEventListener('pagehide',e=>{if(!e.persisted)clearInterval(timer);});void sync();
})();
