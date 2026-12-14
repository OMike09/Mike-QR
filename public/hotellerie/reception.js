'use strict';
window.HotelReception={async show(root,base,section){
 const e=UI.echapper;
 const watch=(anchor,refresh,blocked)=>{let reading=false;const tick=async()=>{if(!anchor.isConnected){clearInterval(timer);window.removeEventListener('online',tick);return;}if(reading||blocked()||document.hidden||!navigator.onLine)return;reading=true;try{await refresh();}catch{}finally{reading=false;}};const timer=setInterval(tick,3500);window.addEventListener('online',tick);};
 if(section==='reception'){
  root.innerHTML='<h1>Arrivées et départs</h1><section class="hotel-panel hotel-reception"><form class="hotel-reception-filter"><label>Date de réception<input type="date" name="day" required></label><label>Filtrer par référence<input name="reference" type="search" maxlength="24" autocomplete="off" placeholder="HT-A1ST2D"></label><button class="bouton secondaire">Afficher</button></form><p role="status"></p><div data-stays></div></section>';
  const form=root.querySelector('form'),status=root.querySelector('[role=status]'),list=root.querySelector('[data-stays]');
  let version=0,snapshot='',selected='';
  const blocked=()=>list.contains(document.activeElement)||list.querySelector('details[open],button:disabled')||document.querySelector('dialog[open]');
  async function load(background=false){const day=form.elements.day.value;if(background&&(selected!==day||blocked()))return;const n=++version;
   const d=await API.get(base+'/reception'+(day?'?day='+encodeURIComponent(day):''));const services=(await API.get(base+'/services')).filter(s=>s.active);
   if(n!==version||!list.isConnected||background&&(blocked()||day!==form.elements.day.value))return;
   const key=JSON.stringify([d,services]);if(background&&key===snapshot)return;snapshot=key;form.elements.day.value=d.day;selected=d.day;
   const rows=d.stays.map((r,i)=>({r,i}));
   const card=({r,i})=>`<article class="hotel-panel hotel-stay" data-reference="${e(r.reference)}"><div class="hotel-stay-heading"><h3>${e(r.guest_name)} · ${e(r.room_name)}</h3><span class="hotel-state-chip">${r.state==='completed'?'Terminé':r.checked_in_at?'Sur place':'Attendu'}</span></div><p><strong class="hotel-reference">${e(r.reference)}</strong> · ${e(r.guest_phone)} · ${e(r.guests_count)} ${Number(r.guests_count)===1?'personne':'personnes'}</p><p>${e(HotelDates.court(r.starts_at,d.timezone))} → ${e(HotelDates.court(r.ends_at,d.timezone))}</p><p>${e(r.guest_requests)}</p>${r.state==='completed'?'<p>Séjour terminé</p>':r.checked_in_at?`<button class="bouton secondaire" data-action="departure" data-i="${i}" aria-describedby="reception-hint-${i}">Enregistrer le départ</button>`:`<button class="bouton" data-action="arrival" data-i="${i}" aria-describedby="reception-hint-${i}">Enregistrer l’arrivée</button>`}<p id="reception-hint-${i}" data-reception-hint>${e(r.reception_hint||'')}</p>${r.state==='confirmed'&&r.checked_in_at?`<form data-extend="${i}"><label>Nouveau départ<input name="endsAt" type="datetime-local" required value="${e(HotelDates.cle(r.ends_at,d.timezone))}"></label><label>Supplément en FCFA<input class="hotel-price" name="extraXof" type="number" min="0" value="0" required></label><button class="bouton secondaire">Prolonger le séjour</button></form>`:''}<p data-reception-feedback role="alert" hidden></p>${r.state==='confirmed'&&services.length?`<form data-extra="${i}"><label>Service<select class="hotel-price" name="serviceId">${services.map(s=>`<option value="${e(s.id)}">${e(s.name)} · ${e(s.amount_xof)} FCFA</option>`).join('')}</select></label><label>Quantité<input name="quantity" type="number" min="1" max="100" value="1" required></label><button class="bouton secondaire">Ajouter au séjour</button></form>`:''}</article>`;
   const group=(label,items)=>`<section class="hotel-stay-group"><h2>${label}</h2>${items.map(card).join('')}<p data-empty>Aucun séjour correspondant.</p></section>`;
   list.innerHTML=group('Arrivées',rows.filter(({r})=>!r.checked_in_at&&r.state!=='completed'))+group('Départs',rows.filter(({r})=>r.checked_in_at&&r.state!=='completed'))+group('Séjours terminés',rows.filter(({r})=>r.state==='completed'));filter();
   const saveForm=(f,request,success)=>{
    const note=document.createElement('p');note.setAttribute('role','alert');note.hidden=true;f.append(note);
    f.onsubmit=async ev=>{ev.preventDefault();const button=f.querySelector('button');button.disabled=true;note.hidden=true;status.textContent='';
     try{await request();}catch(err){note.textContent=err.message;note.hidden=false;button.disabled=false;return;}
     status.textContent=success;try{await load();}catch{status.textContent+=' Actualisez la liste avant une nouvelle action.';}
    };
   };
   for(const f of list.querySelectorAll('[data-extend]'))saveForm(f,()=>API.post(base+'/reservations/'+d.stays[f.dataset.extend].id+'/extend',{endsAt:HotelDates.instant(f.elements.endsAt.value,d.timezone),extraXof:f.elements.extraXof.value}),'Prolongation enregistrée.');
   for(const f of list.querySelectorAll('[data-extra]'))saveForm(f,()=>{f.dataset.op||=crypto.randomUUID();return API.post(base+'/reservations/'+d.stays[f.dataset.extra].id+'/services',{...Object.fromEntries(new FormData(f)),operationId:f.dataset.op});},'Service ajouté au séjour.');
   for(const b of list.querySelectorAll('[data-action]'))b.onclick=async()=>{
    const notice=b.closest('[data-reference]').querySelector('[data-reception-feedback]');
    const action=b.dataset.action;b.disabled=true;notice.hidden=true;status.textContent='';
    try{await API.post(base+'/reception/'+d.stays[b.dataset.i].id+'/'+action,{});}
    catch(err){notice.textContent=err.message;notice.hidden=false;b.disabled=false;return;}
    status.textContent=action==='arrival'?'Arrivée enregistrée.':'Départ enregistré.';
    try{await load();}catch{status.textContent+=' Actualisez la liste avant une nouvelle action.';}
   };
  }
  function filter(){const q=form.elements.reference.value.trim().toUpperCase();for(const group of list.querySelectorAll('.hotel-stay-group')){let visible=0;for(const card of group.querySelectorAll('[data-reference]')){card.hidden=!card.dataset.reference.toUpperCase().includes(q);if(!card.hidden)visible++;}group.querySelector('[data-empty]').hidden=Boolean(visible);}}
  form.elements.reference.oninput=filter;
  form.onsubmit=ev=>{ev.preventDefault();load().catch(err=>status.textContent=err.message);};await load();watch(list,()=>load(true),blocked);return;
 }
 root.innerHTML='<h1>Clients</h1><section class="hotel-panel"><form><label>Rechercher par nom ou téléphone<input name="q" type="search" maxlength="120"></label><button class="bouton secondaire">Rechercher</button></form><p role="status"></p><div data-guests></div><div data-profile></div></section>';
 const form=root.querySelector('form'),status=root.querySelector('[role=status]'),list=root.querySelector('[data-guests]'),profile=root.querySelector('[data-profile]');
 async function open(id){const g=await API.get(base+'/guests/'+id);profile.innerHTML=`<section class="hotel-panel"><h2>Fiche client</h2><p>${e(g.phone)}</p><form><label>Nom et prénom<input name="name" value="${e(g.name)}" required maxlength="120"></label><label>E-mail<input name="email" type="email" value="${e(g.email)}" maxlength="254"></label><label>Préférences et observations<textarea name="notes" maxlength="2000">${e(g.notes)}</textarea></label><button class="bouton">Enregistrer la fiche</button></form><h3>Historique et prochaines réservations</h3>${g.stays.map(r=>`<p><span class="hotel-reference">${e(r.reference)}</span> · ${e(r.room_name)} · ${e(new Intl.DateTimeFormat('fr',{dateStyle:'medium'}).format(new Date(r.starts_at)))}</p>`).join('')||'<p>Aucun séjour.</p>'}</section>`;
  const f=profile.querySelector('form');f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('button');b.disabled=true;try{await API.put(base+'/guests/'+id,Object.fromEntries(new FormData(f)));await load();status.textContent='Fiche enregistrée.';}catch(err){status.textContent=err.message;}finally{b.disabled=false;}};
 }
 let version=0,snapshot='',selected='';
 const blocked=()=>list.contains(document.activeElement)||profile.contains(document.activeElement)||document.querySelector('dialog[open]');
 async function load(background=false){const q=form.elements.q.value;if(background&&(selected!==q||blocked()))return;const n=++version,d=await API.get(base+'/guests?q='+encodeURIComponent(q));if(n!==version||!list.isConnected||background&&(blocked()||q!==form.elements.q.value))return;const key=JSON.stringify(d);if(background&&key===snapshot)return;snapshot=key;selected=q;list.innerHTML=d.map((g,i)=>`<p><button class="bouton secondaire" data-i="${i}">${e(g.name)} · ${e(g.phone)}</button></p>`).join('')||'<p>Aucun client trouvé.</p>';for(const b of list.querySelectorAll('[data-i]'))b.onclick=()=>open(d[b.dataset.i].id).catch(err=>status.textContent=err.message);}
 form.onsubmit=ev=>{ev.preventDefault();load().catch(err=>status.textContent=err.message);};await load();watch(list,()=>load(true),blocked);
}};
