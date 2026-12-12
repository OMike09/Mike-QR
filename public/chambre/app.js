'use strict';
const marker=new URLSearchParams(location.search).get('r')||'',form=document.querySelector('form'),status=document.querySelector('[role=status]');let key;
if(!/^[A-Za-z0-9_-]{22}$/.test(marker)){form.hidden=true;status.textContent='Ce QR de chambre n’est pas valide.';}
form.addEventListener('input',()=>{key=null;const short=/^HT-[A-Z0-9]{6}$/i.test(form.elements.reference.value.trim());document.querySelector('#phone-proof').hidden=!short;form.elements.phone.required=short;});
form.onsubmit=async ev=>{ev.preventDefault();const button=form.querySelector('button');button.disabled=true;try{
 const bytes=atob(marker.replaceAll('-','+').replaceAll('_','/')+'==');
 const hex=Array.from(bytes,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
 const id=hex.replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');key??=crypto.randomUUID();const payload={...Object.fromEntries(new FormData(form)),key};
 const r=await fetch('/api/public/hotel-room/'+id+'/requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),out=await r.json();if(!r.ok)throw Error(out.error||'Impossible d’envoyer la demande.');
 form.reset();form.elements.phone.required=false;document.querySelector("#phone-proof").hidden=true;key=null;status.textContent='Demande envoyée à la réception.';
}catch(err){status.textContent=err.message;}finally{button.disabled=false;}};
