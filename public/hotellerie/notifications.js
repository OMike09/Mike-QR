'use strict';
window.HotelNotifications={async show(root,base){
 const e=UI.echapper;
 root.innerHTML='<h1>Notifications</h1><section class="hotel-panel"><p role="status"></p><div data-events></div></section>';
 const list=root.querySelector('[data-events]'),status=root.querySelector('[role=status]');
 let snapshot='',version=0;const blocked=()=>list.contains(document.activeElement)||list.querySelector('button:disabled');
 async function load(background=false){const n=++version,d=await API.get(base+'/notifications');if(n!==version||!list.isConnected||background&&blocked())return;const next=JSON.stringify(d);if(background&&snapshot===next)return;snapshot=next;list.innerHTML=d.map((r,i)=>`<article class="hotel-panel"><p><strong>${e(r.label)}</strong></p><p>${e(new Date(r.happened_at).toLocaleString('fr'))}</p>${r.read?'<span>Lu</span>':`<button type="button" class="bouton secondaire" data-read="${i}">Marquer comme lu</button>`}</article>`).join('')||'<p>Aucune notification pour le moment.</p>';for(const b of list.querySelectorAll('[data-read]'))b.onclick=async()=>{b.disabled=true;try{await API.post(base+'/notifications/read',{key:d[b.dataset.read].key});await load();}catch(err){status.textContent=err.message;}finally{b.disabled=false;}};}
 await load();HotelLive.watch(list,()=>load(true),blocked);
}};
