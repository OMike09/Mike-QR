'use strict';
(()=>{
 const panel=document.getElementById('ogevent-initial'),form=document.getElementById('ogevent-initial-form');if(!panel||!form)return;
 if(new URLSearchParams(location.search).get('ogevent')==='initial')panel.open=true;
 const show=document.getElementById('ogevent-show-code');show.onclick=()=>{const f=form.elements.code;f.type=f.type==='password'?'text':'password';show.textContent=f.type==='password'?'Afficher':'Masquer';};
 form.onsubmit=async e=>{e.preventDefault();const status=form.querySelector('[role=status]'),button=form.querySelector('[type=submit]');button.disabled=true;status.textContent='';try{
  const payload=Object.fromEntries(new FormData(form));const r=await fetch('/api/auth/ogevent/initial',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const d=await r.json();if(!r.ok)throw Error(d.error||'Connexion impossible.');location.replace(d.data.redirectTo);
 }catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
})();
