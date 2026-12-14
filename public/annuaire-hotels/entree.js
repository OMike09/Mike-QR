'use strict';
(()=>{
 const qr=location.pathname.match(/^\/q\/([A-Za-z0-9]{4,24})\/?$/)?.[1],b=document.querySelector('#hotel-directory-entry'),table=document.querySelector('#table'),status=document.querySelector('#hotel-directory-entry-status');if(!qr||!b||!table)return;
 let enabled=false,serial=0;
 function paint(){b.hidden=!enabled||table.hidden;}
 async function sync(){const own=++serial;try{const res=await fetch('/api/public/hotel-directory/status?'+new URLSearchParams({qr}),{cache:'no-store'});const d=await res.json();if(own===serial){enabled=res.ok&&d.data.enabled;paint();}}catch{if(own===serial){enabled=false;paint();}}}
 new MutationObserver(paint).observe(table,{attributes:true,attributeFilter:['hidden']});
 b.onclick=async()=>{if(!enabled||table.hidden)return;b.disabled=true;status.textContent='';try{const r=await fetch('/api/public/hotel-directory/pass',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({qr}),cache:'no-store'});const d=await r.json();if(!r.ok)throw Error(d.error||'Le service est indisponible.');location.assign('/annuaire-hotels/');}catch(e){status.textContent=e.message;void sync();}finally{b.disabled=false;}};
 window.addEventListener('pageshow',sync);window.addEventListener('focus',sync);const timer=setInterval(()=>{if(!document.hidden)void sync();},15000);window.addEventListener('pagehide',e=>{if(!e.persisted)clearInterval(timer);});void sync();
})();
