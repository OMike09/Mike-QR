'use strict';
(async()=>{
 const root=document.querySelector('#hotel-main'),nav=document.querySelector('#menu'),select=document.querySelector('#hotel-select');
 const shell=document.querySelector('#coquille'),loading=document.querySelector('#demarrage'),bar=document.querySelector('#barre'),toggle=document.querySelector('#ouvrir-menu'),veil=document.querySelector('#voile');
 const open=on=>{bar.classList.toggle('ouverte',on);veil.hidden=!on;toggle.setAttribute('aria-expanded',String(on));};
 toggle.onclick=()=>open(toggle.getAttribute('aria-expanded')!=='true');veil.onclick=()=>{open(false);toggle.focus();};nav.onclick=ev=>{if(ev.target.closest('a'))open(false);};document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&!veil.hidden){open(false);toggle.focus();}});
 const e=UI.echapper, money=n=>new Intl.NumberFormat('fr',{style:'currency',currency:'XOF'}).format(n||0);
 document.querySelector('[data-logout]').onclick=async()=>{try{await API.post('/api/auth/logout',{});location.replace('/');}catch(err){root.textContent=err.message;}};
 try{
 void API.get('/api/auth/profile').then(p=>{document.documentElement.dataset.messageAccount=p.username||'';window.MessagesInternes?.badge();}).catch(()=>{});
 const hotels=await API.get('/api/hotel/workspaces');if(!hotels.length){loading.textContent='Aucun espace hôtelier autorisé pour ce compte.';return;}
 for(const h of hotels)select.add(new Option(h.name,h.id));select.hidden=hotels.length<2;document.querySelector('#hotel-choice').hidden=hotels.length<2;
 const wanted=new URLSearchParams(location.search).get('hotel');if(hotels.some(h=>h.id===wanted))select.value=wanted;
 const paths={accueil:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',chambres:'M3 18V7m18 11v-5H3m3 0V9h12v4',reservations:'M6 3h12v18H6zM9 8h6m-6 4h6m-6 4h4',calendrier:'M3 6h18v15H3zM3 10h18M7 3v5m10-5v5',reception:'M4 12h16m-4-4 4 4-4 4',clients:'M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM5 21v-2a7 7 0 0 1 14 0v2',services:'M4 16h16M6 16a6 6 0 0 1 12 0m-6-9V5m-7 14h14',personnel:'M13 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM3 21v-3a7 7 0 0 1 14 0v3m3-12v6m-3-3h6',tarifs:'M3 4h9l9 9-8 8-10-10zM7 8h.01',paiements:'M3 6h18v12H3zM3 10h18m-14 5h4',depenses:'M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8m-8 5h8',rapports:'M4 4v16h16M8 16v-4m5 4V8m5 8V5',notifications:'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5zM10 20h4',parametres:'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-7 0v6'};
 const icon=key=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]||paths.chambres}"/></svg>`;
 const badge='<span class="hotel-reservation-badge" data-reservation-badge role="status" hidden></span>';
 function gateSettings(root,base){
  const box=document.createElement('section');box.className='hotel-panel';box.innerHTML='<h2>Codes d’entrée des réservations</h2><p>Le code est désactivé quand la chambre du séjour passe à Occupée. Réactivez-le uniquement si un nouveau contrôle est nécessaire. Un séjour expiré ou annulé ne peut pas être réactivé.</p><form><label>Code à réactiver<input name="code" required placeholder="HT-…" maxlength="24" autocomplete="off" autocapitalize="characters"></label><button type="submit" class="bouton secondaire">Réactiver le code</button></form><p role="status"></p>';
  root.append(box);const form=box.querySelector('form'),button=form.querySelector('button'),note=box.querySelector('[role=status]');
  form.onsubmit=async ev=>{ev.preventDefault();if(!confirm('Réactiver ce code pour les contrôles du vigile ?'))return;button.disabled=true;note.textContent='';
   try{const data=await API.put(base+'/settings/gate-code',{code:form.elements.code.value},{silencieux:true});note.textContent=data.changed?'Code réactivé.':'Ce code est déjà valide.';}
   catch(err){note.textContent=err.message;}finally{button.disabled=false;}
  };
 }
 let stopBadge;
 async function render(){
 stopBadge?.();
 const h=hotels.find(x=>x.id===select.value),base='/api/venues/'+encodeURIComponent(h.id)+'/hotel';document.querySelector('#etab-carte').innerHTML=`<div style="min-width:0"><div id="hotel-name" class="nom">${e(h.name)}</div><div class="type">${e(['Hôtellerie',h.city||h.ville].filter(Boolean).join(' · '))}</div></div>`;document.querySelector('#nom-etab-mobile').textContent=h.name;document.title=h.name+' — Klean Services';
 const qrCollection=document.querySelector('#hotel-qr-collection');
 if(qrCollection){qrCollection.replaceChildren();qrCollection.hidden=!h.rooms;if(h.rooms&&window.QrCollection)qrCollection.append(QrCollection.bouton(h.id));}
 const flags=await VenueFeatures.load(h.id);
 const role=h.owner?'Marchand propriétaire':h.staff_title||(h.reservations?'Réceptionniste':h.gate?'Vigile':h.cleaning?'Entretien':'Personnel hôtelier');
 document.querySelector('#hotel-account-role').textContent='Rôle : '+role;
 const settingsLink=document.querySelector('#hotel-settings-link');settingsLink.hidden=!h.owner;settingsLink.onclick=()=>open(false);
 const items=[['accueil','Tableau de bord',true],['chambres','Mes chambres',h.rooms],['reservations','Réservations',h.reservations],['calendrier','Calendrier des disponibilités',h.reservations],['clients','Clients',h.reservations],['services','Services de l’hôtel',h.owner],['restauration','Restauration',h.restaurant&&!h.suspended_at],['personnel','Personnel',h.owner],['entree','Contrôle à l’entrée',h.gate],['demandes-chambres','Demandes des chambres',h.reservations],['entretien',h.cleaning?'Entretien':'Chambres affectées',h.cleaning||(!h.owner&&h.reservations)],['tarifs','Tarifs et promotions',h.owner],['paiements','Paiements et recettes',h.finance],['depenses','Dépenses',h.finance],['rapports','Rapports et statistiques',h.finance],['notifications','Notifications',h.reservations],['mon-hotel','Mon Hôtel',h.owner],['parametres','Paramètres',h.owner]].filter(x=>x[2]);
 if(h.reservations&&location.hash==='#reception')history.replaceState(null,'','#reservations');
 const current=items.some(x=>x[0]===location.hash.slice(1))?location.hash.slice(1):'accueil';
 settingsLink.setAttribute('aria-current',current==='parametres'?'page':'false');
 nav.innerHTML=items.filter(([key])=>{if(key==='parametres')return false;const f=VenueFeatures.state(flags,key);return h.owner||!f.staff_hidden||f.admin_disabled;}).map(([key,label])=>`<a href="#${key}" data-cle="${key}"${key===current?' aria-current="page"':''}>${icon(key)}<span>${label}</span>${key==='reservations'?badge:''}</a>`).join('')+(h.owner&&h.venue_type!=='hotel'?'<a href="/activites/">Changer d’activité</a>':'');
 if(h.reservations)stopBadge=HotelReservationBadge.watch(base,()=>document.querySelectorAll('[data-reservation-badge]'));
 root.innerHTML='<p>Chargement…</p>';
 try{
 const feature=VenueFeatures.state(flags,current);if(feature.admin_disabled||!h.owner&&feature.staff_hidden){root.innerHTML='<p role="alert"></p>';root.firstElementChild.textContent=feature.admin_disabled?VenueFeatures.message:'Cette fonctionnalité n’est pas accessible depuis votre compte personnel.';return;}
 if(current==='restauration'){
  const links=[['commandes','Commandes'],['historique','Historique des commandes'],['tables','Mes tables'],['consignations','Consignations et crédit'],['produits','Mes produits'],['parametres','Réglages de restauration']].filter(([key])=>h.owner||['commandes','historique','tables','parametres'].includes(key));
  root.innerHTML=`<section class="hotel-panel"><h1>Restauration</h1><p>Gérez les commandes, les tables et la carte de l’hôtel.</p><nav class="hotel-actions" aria-label="Restauration">${links.map(([key,label])=>`<a class="bouton secondaire" href="/${h.owner?'espace':'equipe'}/?restauration=${encodeURIComponent(h.id)}#/${key}">${label}</a>`).join('')}</nav></section>`;return;
 }
 if(current==='demandes-chambres'){
  const target=document.createElement('section');target.className='carte';target.innerHTML='<h1>Demandes des chambres</h1><p role="status"></p><div data-requests></div>';root.replaceChildren(target);
  const list=target.querySelector('[data-requests]'),status=target.querySelector('[role=status]'),labels={towels:'Serviettes',cleaning:'Entretien',assistance:'Assistance',other:'Autre demande',extension:'Prolonger le séjour'};let busy=false,seq=0,sig='';
  const load=async()=>{const n=++seq,rows=await API.get(base+'/room-requests',{silencieux:true});if(!target.isConnected||n!==seq||sig===JSON.stringify(rows))return;
   sig=JSON.stringify(rows);list.innerHTML=rows.map(r=>`<article class="hotel-panel"><h2>${e(r.room_name)} · ${e(labels[r.kind])}</h2><p>${e(r.message)}${r.kind==='extension'?` · Départ demandé : ${e(r.departure_date)} · Supplément annoncé : ${e(r.quoted_extra_xof)} FCFA`:''}</p><p>${r.done_at?(r.extension_decision==='accepted'?'Acceptée':r.extension_decision==='declined'?'Refusée':'Traitée'):'À traiter'}</p>${r.done_at?'':r.kind==='extension'?`<button class="bouton" data-done="${e(r.id)}" data-decision="accepted">Accepter la prolongation</button> <button class="bouton secondaire" data-done="${e(r.id)}" data-decision="declined">Refuser</button>`:`<button class="bouton secondaire" data-done="${e(r.id)}">Marquer comme traitée</button>`}</article>`).join('')||'<p>Aucune demande de chambre.</p>';
  };list.onclick=async ev=>{const b=ev.target.closest('[data-done]');if(!b||busy)return;busy=true;b.disabled=true;try{await API.post(base+'/room-requests/'+encodeURIComponent(b.dataset.done)+(b.dataset.decision?'/extension-decision':'/done'),b.dataset.decision?{decision:b.dataset.decision}:{});await load();}catch(err){status.textContent=err.message;}finally{busy=false;b.disabled=false;}};
  await load();HotelLive.watch(target,load,()=>busy);return;
 }
 const accueilMetier=current==='accueil'&&!h.owner&&!h.rooms&&!h.reservations&&!h.finance;
 if(current==='entree'||(accueilMetier&&h.gate&&!h.cleaning)){
  root.innerHTML='<section class="carte"><h1>Contrôle à l’entrée</h1><p>Un code de réservation confirmée peut être valide avant l’heure d’arrivée. Cette vérification ne confirme pas une demande, n’enregistre pas l’arrivée et n’autorise pas à occuper la chambre.</p><form><label class="champ">Référence de réservation<span class="hotel-code-input"><span aria-hidden="true">HT-</span><input name="code" required maxlength="19" placeholder="……" autocomplete="off" autocapitalize="characters" aria-label="Suite du code après HT-"></span></label><button class="bouton">Vérifier</button></form><p role="status" aria-atomic="true" data-gate-result hidden></p></section>';
  const form=root.querySelector('form'),status=root.querySelector('[data-gate-result]'),input=form.elements.code;let version=0;
  function verdict(kind,title,detail){const label=document.createElement('strong');label.textContent=title;status.replaceChildren(label,document.createTextNode(detail?' — '+detail:''));status.dataset.gateResult=kind;status.hidden=false;}
  input.oninput=()=>{version++;status.hidden=true;};
  form.onsubmit=async ev=>{ev.preventDefault();const btn=form.querySelector('button'),turn=++version;btn.disabled=true;verdict('pending','Vérification…');
   try{const r=await API.post(base+'/gate/verify',{code:input.value});if(turn!==version)return;
    if(r.valid===true){verdict('valid','✓ Code validé',r.stay?`${r.stay.room_name} · Du ${HotelDates.court(r.stay.starts_at,r.stay.timezone)} au ${HotelDates.court(r.stay.ends_at,r.stay.timezone)}. L’arrivée se fait à la réception.`:'Réservation confirmée.');}
    else verdict('invalid','✕ Code non valide','Vérifiez la référence ou demandez à la réception de vérifier la réservation.');
   }catch(err){if(turn===version)verdict('error','Vérification impossible',err.message);}
   finally{btn.disabled=false;}
  };return;
 }
 if(['personnel','entretien'].includes(current)||(accueilMetier&&h.cleaning)){const target=document.createElement('div');root.replaceChildren(target);await HotelTeam.show(target,base,accueilMetier?'entretien':current);return;}
 if(current==='notifications'){const target=document.createElement('div');root.replaceChildren(target);await HotelNotifications.show(target,base);return;}
 if(current==='rapports'){const target=document.createElement('div');root.replaceChildren(target);await HotelReports.show(target,base);return;}
 if(['services','tarifs'].includes(current)){const target=document.createElement('div');root.replaceChildren(target);await HotelOffers.show(target,base,current);return;}
 if(['paiements','depenses'].includes(current)){const target=document.createElement('div');root.replaceChildren(target);await HotelFinance.show(target,base,current);return;}
 if(['reception','clients'].includes(current)){const target=document.createElement('div');root.replaceChildren(target);await HotelReception.show(target,base,current);return;}
 if(current==='mon-hotel'){root.replaceChildren();await HotelProfile.show(root,base,h);return;}
 if(current!=='accueil'){const target=document.createElement('div');root.replaceChildren(target);await HotelMerchant.afficher(target,{etablissement:h},current);if(current==='parametres'){if(h.owner)gateSettings(target,base);if(h.owner)void window.JekoSetup?.mount(target,h.id,'hotel-panel');if(h.reservations)HotelReservationSound.settings(target);await HotelProfile.qr(target,base);if(h.owner){VenueFeatures.panel(target,h.id,'staff').catch(()=>{});const box=document.createElement('section');box.className='hotel-panel';box.innerHTML='<h2>Commandes publiques par QR</h2><p>Ce réglage ne modifie pas les commandes déjà reçues. Le menu reste consultable.</p><label><input type="checkbox" data-public-order> Autoriser les nouvelles commandes publiques</label><p role="status"></p>';target.append(box);const toggle=box.querySelector('input'),note=box.querySelector('[role=status]');toggle.disabled=true;try{toggle.checked=(await API.get(base+'/public-ordering')).enabled;toggle.disabled=false;}catch(e){note.textContent=e.message;}toggle.onchange=async()=>{const next=toggle.checked;toggle.disabled=true;try{await API.put(base+'/public-ordering',{enabled:next});note.textContent='Réglage enregistré.';}catch(e){toggle.checked=!next;note.textContent=e.message;}finally{toggle.disabled=false;}};}}return;}
 const target=document.createElement('div');root.replaceChildren(target);const d=h.reservations?await API.get(base+'/dashboard'):null;
 target.className='dashboard-emeraude';
 const indicateur=(value,label,key,url,monetaire=false)=>`<a class="indicatif" href="#${url}" data-indicateur="${key}"><span class="fleche" aria-hidden="true">→</span><div class="valeur"><span${monetaire?' class="hotel-price"':''}>${e(value)}</span></div><div class="libelle">${label}</div></a>`;
 target.innerHTML=`${FicheBandeau(h,{status:h.suspended_at?'<span class="etiquette inactif">Suspendue</span>':'<span class="etiquette actif">Actif</span>',subtitle:['Hôtellerie',h.city].filter(Boolean).join(' · ')})}${d?`<div class="indicatifs">${[['rooms','Chambres','chambres'],['available','Disponibles','calendrier'],['reserved','Réservées','calendrier'],['occupied','Occupées','reservations'],['cleaning','En nettoyage','calendrier'],['unavailable','Indisponibles','calendrier'],['pending','Demandes en attente','reservations'],['confirmed','Séjours confirmés','reservations'],['arrivals','Arrivées du jour','reservations'],['departures','Départs du jour','reservations'],['staying','Clients hébergés','reservations']].map(([key,label,url])=>indicateur(d[key],label,key,h.rooms||url!=='chambres'?url:'calendrier')).join('')}${d.paid_xof!=null?[['received_today','Recettes du jour','paiements','encaisse-jour'],['received_month','Recettes du mois','paiements'],['spent_today','Dépenses du jour','depenses'],['spent_month','Dépenses du mois','depenses']].map(([key,label,url,style])=>indicateur(money(d[key]),label,style||key,url,true)).join(''):''}</div>`:''}<div data-occupied-rooms></div><section class="carte"><div class="entete-carte"><h2>Raccourcis</h2></div><div class="hotel-actions">${items.filter(([key])=>['chambres','reservations','reception'].includes(key)).map(([key,label])=>`<a class="bouton secondaire" href="#${key}">${label}${key==='reservations'?badge:''}</a>`).join('')}<a class="bouton secondaire" href="/hotel/?etablissement=${encodeURIComponent(h.slug)}">Voir la page publique</a></div></section>`;

 if(d){const zone=target.querySelector('[data-occupied-rooms]');
  const update=next=>{if(!target.isConnected)return;for(const k of ['rooms','available','reserved','occupied','cleaning','unavailable']){const value=target.querySelector(`[data-indicateur="${k}"] .valeur`);if(value)value.textContent=next[k];}
   const names=(next.roomsList||[]).filter(r=>r.state==='occupied').map(r=>r.name);const html=names.length?`<section class="carte"><h2>Chambres encore occupées</h2><ul class="hotel-occupied-list">${names.map(n=>`<li>${e(n)} — Occupée</li>`).join('')}</ul></section>`:'';if(zone.innerHTML!==html)zone.innerHTML=html;};
  update(d);HotelLive.watch(target,async()=>update(await API.get(base+'/dashboard',{silencieux:true})));
 }

 }catch(err){root.textContent=err.message;}
 }
 loading.hidden=true;shell.hidden=false;window.CHARTE?.charger();addEventListener('hashchange',()=>{open(false);void render();});select.onchange=()=>void render();await render();
 }catch(err){loading.textContent=err.message;}
})();
