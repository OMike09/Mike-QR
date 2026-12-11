'use strict';
(async()=>{
 const root=document.querySelector('#hotel-vue'),slug=new URLSearchParams(location.search).get('etablissement');
 const states={pending:'En attente de confirmation',confirmed:'Confirmée',refused:'Refusée',cancelled:'Annulée',completed:'Terminée'};
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
 const prix=x=>new Intl.NumberFormat('fr').format(x)+' FCFA';
 const api=async(path,data)=>{const r=await fetch(path,{cache:'no-store',...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});const j=await r.json();if(!r.ok)throw Error(j.error||'Demande impossible.');return j.data;};
 const token=new URLSearchParams(location.hash.slice(1)).get('suivi');
 if(token){try{const d=await api('/api/public/hotel/status',{token});root.innerHTML=`<section class="hotel-panel"><h2>Suivi de la réservation</h2><p><strong>${esc(d.reference)}</strong> · ${esc(states[d.state])}</p><p>${esc(d.venue_name)} · Chambre ${esc(d.room_name)}</p><p>${prix(d.amount_xof)}</p></section>`;}catch(e){root.textContent=e.message;}return;}
 if(!slug){root.textContent='Ouvrez le lien public de votre hôtel pour consulter ses chambres.';return;}
 const chemin='/api/public/hotel/'+encodeURIComponent(slug);
 try{
  const h=await api(chemin);document.querySelector('#nom').textContent=h.name;
  root.innerHTML=`<p>Choisissez une chambre et consultez le prix et la disponibilité avant d’envoyer votre demande.</p><div class="hotel-grid">${h.rooms.map((r,i)=>`<article class="hotel-panel"><h2>Chambre ${esc(r.name)}</h2><p>${esc(r.category||'')} · ${esc(r.capacity)} personne(s)</p><div class="hotel-grid">${[r.photo_1,r.photo_2].filter(Boolean).map(photo=>`<img loading="lazy" src="${esc(photo)}" alt="Photo de la chambre ${esc(r.name)}">`).join('')}</div><p>${esc(r.description)}</p><p>${esc(r.equipment)}</p><p><strong>${prix(r.nightly_xof)} / nuit</strong>${r.hourly_xof==null?'':` · ${prix(r.hourly_xof)} / heure`}</p><button type="button" class="bouton" data-choix="${i}">Réserver cette chambre</button></article>`).join('')||'<p>Aucune chambre proposée à la réservation pour le moment.</p>'}</div><div data-reserver></div>`;
  const zone=root.querySelector('[data-reserver]');
  for(const b of root.querySelectorAll('[data-choix]'))b.onclick=()=>{
   const r=h.rooms[Number(b.dataset.choix)];zone.innerHTML=`<section class="hotel-panel"><h2>Réserver la chambre ${esc(r.name)}</h2><p>Heures de l’hôtel : arrivée à ${esc(h.checkIn)}, départ à ${esc(h.checkOut)} (${esc(h.timezone)}).</p><form><label>Type de réservation<select name="kind"><option value="nightly">À la nuitée</option>${r.hourly_xof==null?'':'<option value="hourly">À l’heure</option>'}</select></label><div class="hotel-grid"><label>Arrivée<input name="starts" type="date" required></label><label>Départ<input name="ends" type="date" required></label></div><label>Votre nom<input name="guestName" maxlength="120" autocomplete="name" required></label><label>Téléphone<input name="guestPhone" maxlength="32" autocomplete="tel" type="tel" required></label><p role="status"></p><div class="hotel-actions"><button class="bouton secondaire" type="submit">Vérifier et voir le prix</button><button class="bouton" type="button" data-envoyer hidden>Envoyer la demande</button></div></form></section>`;
   const f=zone.querySelector('form'),status=f.querySelector('[role=status]'),send=f.querySelector('[data-envoyer]');let recu=null;
   const saisie=()=>{const e=f.elements,jour=e.kind.value==='nightly';return {roomId:r.id,kind:e.kind.value,startsAt:HotelDates.instant(e.starts.value+(jour?'T'+h.checkIn:''),h.timezone),endsAt:HotelDates.instant(e.ends.value+(jour?'T'+h.checkOut:''),h.timezone),guestName:e.guestName.value,guestPhone:e.guestPhone.value};};
   function effacer(){recu=null;send.hidden=true;status.textContent='';}
   f.oninput=effacer;f.elements.kind.onchange=()=>{for(const k of ['starts','ends']){f.elements[k].type=f.elements.kind.value==='nightly'?'date':'datetime-local';f.elements[k].value='';}effacer();};
   f.onsubmit=async e=>{e.preventDefault();effacer();const bouton=f.querySelector('[type=submit]');bouton.disabled=true;try{const d=saisie(),q=await api(chemin+'/quote',d);if(JSON.stringify(d)!==JSON.stringify(saisie()))return;recu=d;status.textContent=`${q.roomName} · ${q.unites} ${q.kind==='nightly'?'nuitée(s)':'heure(s)'} · ${prix(q.amountXof)}. Ce créneau sera bloqué uniquement après confirmation par l’hôtel.`;send.hidden=false;}catch(erreur){status.textContent=erreur.message;}finally{bouton.disabled=false;}};
   send.onclick=async()=>{if(!recu||!f.reportValidity())return;send.disabled=true;try{const d=await api(chemin+'/reservations',recu);const lien=location.origin+'/hotel/#suivi='+encodeURIComponent(d.token);zone.innerHTML=`<section class="hotel-panel"><h2>Demande envoyée</h2><p><strong>${esc(d.reference)}</strong> · En attente de confirmation.</p><p>Conservez ce lien privé pour suivre votre demande.</p><a class="bouton secondaire" href="${esc(lien)}">Suivre ma demande</a></section>`;zone.querySelector('a').onclick=()=>{location.hash='suivi='+encodeURIComponent(d.token);location.reload();return false;};}catch(e){status.textContent=e.message;send.disabled=false;}};
   f.elements.starts.focus();
  };
 }catch(e){root.textContent=e.message;}
})();
