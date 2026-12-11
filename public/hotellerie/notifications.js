'use strict';
window.HotelNotifications={async show(root,base){
 const e=UI.echapper;
 root.innerHTML='<h1>Notifications</h1><section class="hotel-panel"><p role="status"></p><div data-events></div></section>';
 const list=root.querySelector('[data-events]'),status=root.querySelector('[role=status]');
 async function load(){const d=await API.get(base+'/notifications');list.innerHTML=d.map((r,i)=>`<article class="hotel-panel"><p><strong>${e(r.label)}</strong></p><p>${e(new Date(r.happened_at).toLocaleString('fr'))}</p>${r.read?'<span>Lu</span>':`<button type="button" class="bouton secondaire" data-read="${i}">Marquer comme lu</button>`}</article>`).join('')||'<p>Aucune notification pour le moment.</p>';for(const b of list.querySelectorAll('[data-read]'))b.onclick=async()=>{b.disabled=true;try{await API.post(base+'/notifications/read',{key:d[b.dataset.read].key});await load();}catch(err){status.textContent=err.message;}finally{b.disabled=false;}};}
 await load();
}};
