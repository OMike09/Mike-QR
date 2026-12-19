'use strict';
(()=>{const $=id=>document.getElementById(id),sel=$('venue'),notice=$('notice'),form=$('campaign-form'),control=$('control-form'),check=$('verify-form');let current=null,verified=null,epoch=0,galleryEntry=null,gallerySeq=0,historyPage=1,historySeq=0;
 const back=new URLSearchParams(location.search).get('retour');if(['admin','espace','equipe','hotellerie'].includes(back))$('back').href='/'+back+'/';
 const root='/api/gifts',opt=(name,id)=>new Option(name,id),element=(name,text)=>{const e=document.createElement(name);if(text)e.textContent=text;return e;};
 async function api(path,body,method){const r=await fetch(root+path,{credentials:'same-origin',cache:'no-store',method:method||(body?'POST':'GET'),headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>null);if(!r.ok)throw Error(r.status===401?'Reconnectez-vous.':typeof j?.error==='string'?j.error:'Action indisponible.');return j.data;}
 function note(s,error=false){notice.textContent=s;notice.classList.toggle('err',error);}
 const run=f=>Promise.resolve().then(f).catch(e=>note(e.message,true));const endpoint=id=>'/venues/'+encodeURIComponent(id);function bind(f,fn){f.onsubmit=e=>{e.preventDefault();const b=f.querySelector('button[type=submit]')||f.querySelector('button:not([type])');if(!b||b.disabled)return;b.disabled=true;void run(async()=>{try{await fn();}finally{b.disabled=false;}});};}
 const prizeBox=$('gift-prizes'),rankBox=$('gift-rank-list');
 const readPrizes=()=>[...prizeBox.children].map(row=>({name:row.querySelector('[data-name]').value.trim(),units:Number(row.querySelector('[data-units]').value)}));
 const readRanks=()=>[...rankBox.children].map(row=>({rank:Number(row.querySelector('[data-rank]').value),prize:Number(row.querySelector('select').value),units:Number(row.querySelector('[data-units]').value)}));
 const stock=()=>readPrizes().reduce((n,x)=>n+x.units,0);
 function deckSize(){const f=form.elements;$('deck-size').textContent=`${stock()} unité(s) au total, uniquement pour les cadeaux. ${Number(f.emptyCards.value)} carte(s) vide(s).`;}
 function prizeRow(){if(prizeBox.children.length>=12)return;rankBox.replaceChildren();const row=element('div');row.className='gift-item-row';row.innerHTML='<label>Nom du cadeau<input data-name required minlength="2" maxlength="115" placeholder="Ex. Budweiser"></label><label>Stock réservé<input data-units required type="number" min="1" max="1000" value="1"></label><button type="button" aria-label="Retirer ce cadeau">−</button>';row.querySelector('button').onclick=()=>{if(prizeBox.children.length>1){row.remove();rankBox.replaceChildren();deckSize();}};prizeBox.append(row);deckSize();}
 function rankRow(){if(rankBox.children.length>=1000)return;const row=element('div');row.className='gift-item-row rank-row';row.innerHTML='<label>Rang<input data-rank type="number" required min="1" value="1"></label><label>Cadeau<select required></select></label><label>Quantité<input data-units type="number" required min="1" value="1"></label><button type="button" aria-label="Retirer cette affectation">−</button>';row.querySelector('select').replaceChildren(...readPrizes().map((x,i)=>opt(x.name,String(i))));row.querySelector('button').onclick=()=>row.remove();rankBox.append(row);}
 prizeBox.addEventListener('input',()=>{rankBox.replaceChildren();deckSize();});form.elements.emptyCards.addEventListener('input',deckSize);
 $('add-prize').onclick=prizeRow;$('add-rank-prize').onclick=rankRow;
 function options(){deckSize();const f=form.elements,rank=f.strategy.value==='rank';$('ranks-field').hidden=!rank;if(rank&&!rankBox.children.length)rankRow();$('winners-mode-field').hidden=rank;$('winners-field').hidden=rank||f.winnersMode.value!=='fixed';$('tables').hidden=f.target.value!=='tables';}
 form.elements.winnersMode.onchange=options;
 let volet=null,etape=1,modeAssistant='ferme';
 const onglets=[...document.querySelectorAll('[data-gift-tab]')];
 function afficherVolet(priorite=volet){
   const dispos=onglets.filter(b=>!$(b.dataset.giftTab).hidden);
   const prefere=dispos.find(b=>b.dataset.giftTab===priorite)||dispos.find(b=>b.dataset.giftTab===(back==='equipe'?'staff':back==='admin'?'control':'merchant'))||dispos[0];
   if(prefere)volet=prefere.dataset.giftTab;
   $('gift-tabs').hidden=!dispos.length;
   onglets.forEach(b=>{const nom=b.dataset.giftTab;b.hidden=!dispos.includes(b);b.setAttribute('aria-pressed',String(nom===volet&&!!prefere));$(nom).toggleAttribute('data-gift-pane-off',nom!==volet);});
   const liens=[...document.querySelectorAll('[data-gift-quick]')];liens.forEach(b=>{b.hidden=$(b.dataset.giftQuick).hidden;});$('gift-quick').hidden=liens.every(b=>b.hidden);
 }
 onglets.forEach(b=>{b.onclick=()=>afficherVolet(b.dataset.giftTab);});document.querySelectorAll('[data-gift-quick]').forEach(b=>{b.onclick=()=>afficherVolet(b.dataset.giftQuick);});
 const directions=[...form.querySelectorAll('[data-gift-step]')];
 const dateFR=d=>d?d.split('-').reverse().join('/') : '';
 function revoir(){
   const f=form.elements, liste=$('gift-review');
   const tables=[...$('tables').querySelectorAll('input:checked')].map(x=>x.closest('label').textContent.trim());
   const distribution=f.strategy.value==='rank'?readRanks().map(x=>`Rang ${x.rank} : ${x.units} ${readPrizes()[x.prize]?.name||''}`).join(' · '):f.winnersMode.value==='fixed'?`Au hasard · ${f.winners.value} gagnant(s)`:'Au hasard · le système fixe le nombre de gagnants';
   const lignes=[['Stock réservé aux cadeaux',readPrizes().map(x=>x.units+' '+x.name).join(' + ')],['Cartes vides',f.emptyCards.value],['Participants',f.target.value==='tables'?tables.join(', '):(f.target.selectedOptions[0]?.textContent||'')],['Distribution',distribution],['Image sur la carte','Bouteille neutre']];
   lignes.splice(2,0,['Période',dateFR(f.periodStart.value)+' au '+dateFR(f.periodEnd.value)+' inclus']);
   if(!$('date-field').hidden&&f.fixedDay.value)lignes.push(['Date de séjour',f.fixedDay.value]);
   liste.replaceChildren(...lignes.flatMap(([a,b])=>[element('dt',a),element('dd',b)]));
 }
 function afficherEtape(){
   form.hidden=modeAssistant==='ferme';const image=modeAssistant==='image';
   $('wizard-title').textContent=image?'Modifier l’image de la campagne en cours':'Préparer une campagne';
   $('gift-steps').hidden=image;$('gift-new-fields').hidden=image;$('gift-wizard-foot').hidden=image;
   directions.forEach((e,i)=>{e.hidden=i+1!==(image?1:etape);});
   form.querySelectorAll('[data-step-label]').forEach(e=>{if(Number(e.dataset.stepLabel)===etape)e.setAttribute('aria-current','step');else e.removeAttribute('aria-current');});
   $('gift-prev').hidden=image||etape<2;$('gift-next').hidden=image||etape===3;$('gift-publish').hidden=image||etape!==3;
   $('gift-replace-note').hidden=!current?.campaign;$('gallery-save').hidden=!image||!current?.campaign;
   if(!image&&etape===3)revoir();
 }
 function assistant(mode){
   if(mode!=='ferme'&&!current?.manage)return;
   modeAssistant=mode;etape=1;form.reset();prizeBox.replaceChildren();rankBox.replaceChildren();prizeRow();
   $('gallery').open=false;$('gallery-results').replaceChildren();$('gallery-note').textContent='';gallerySeq++;
   galleryEntry=mode==='image'?current?.campaign?.gift_gallery_id||null:null;
   showPicked(galleryEntry);options();afficherEtape();
   if(mode==='image')$('gallery').open=true;
   if(mode!=='ferme'){afficherVolet('merchant');$('close-wizard').focus();}
 }
 function verifierEtape(n){
   const champs=[...directions[n-1].querySelectorAll('input,select')].filter(x=>!x.disabled&&!x.closest('label[hidden],fieldset[hidden],details'));
   const invalide=champs.find(x=>!x.checkValidity());
   const f=form.elements;
   if(invalide){etape=n;afficherEtape();invalide.reportValidity();return false;}
   if(n===1){const prizes=readPrizes();if(stock()>1000||prizes.some(x=>x.name.length<2)||new Set(prizes.map(x=>x.name.toLowerCase())).size!==prizes.length){etape=1;afficherEtape();note('Indiquez des cadeaux distincts, pour 1 000 unités au maximum.',true);return false;}}
   if(n===2&&f.periodEnd.value<f.periodStart.value){etape=2;afficherEtape();note('La fin ne peut pas précéder le début.',true);f.periodEnd.focus();return false;}
   if(n===2&&f.strategy.value==='rank'){const pairs=readRanks(),left=readPrizes().map(x=>x.units),total=new Set(pairs.map(x=>x.rank)).size+Number(f.emptyCards.value);for(const x of pairs)left[x.prize]-=x.units;if(!pairs.length||pairs.some(x=>!Number.isInteger(x.rank)||x.rank<1||x.rank>total||!Number.isInteger(x.units)||x.units<1)||new Set(pairs.map(x=>x.rank+':'+x.prize)).size!==pairs.length||left.some(n=>n!==0)){etape=2;afficherEtape();note('Répartissez tout le stock de chaque cadeau et placez les rangs dans le lot.',true);return false;}}
   if(n===2&&f.strategy.value==='random'&&f.winnersMode.value==='fixed'&&Number(f.winners.value)>stock()){etape=2;afficherEtape();note('Prévoyez au moins une unité par gagnant.',true);return false;}
   if(n===2&&f.target.value==='tables'&&!$('tables').querySelector('input:checked')){etape=2;afficherEtape();note('Choisissez au moins une table.',true);return false;}
   return true;
 }
 $('prepare-campaign').onclick=()=>assistant('nouvelle');$('edit-gift-image').onclick=()=>assistant('image');$('close-wizard').onclick=()=>assistant('ferme');
 $('gift-prev').onclick=()=>{if(etape>1){etape--;note('');afficherEtape();}};
 $('gift-next').onclick=()=>{if(modeAssistant==='nouvelle'&&etape<3&&verifierEtape(etape)){etape++;note('');afficherEtape();}};
 form.noValidate=true;
 function bilanCampagne(c){
   $('campaign').textContent=c?c.title:'Aucune campagne en cours.';
   $('campaign-status').textContent=c?({scheduled:'Programmée',ended:'Terminée',running:'● En cours'}[c.phase]||'● En cours'):'Pas de campagne active';$('campaign-status').dataset.active=String(!!c&&(!c.phase||c.phase==='running'));
   $('campaign-period').hidden=!c;$('campaign-period').textContent=c?.period_start?'Du '+dateFR(c.period_start)+' au '+dateFR(c.period_end)+' inclus':'Sans date de fin (ancienne campagne).';
   const deck=$('campaign-deck');deck.hidden=c?.empty_cards==null;if(!deck.hidden){const total=Number(c.quantity)+Number(c.empty_cards), remaining=total-Number(c.paid_rank);deck.textContent=`${c.paid_rank} / ${total} cartes distribuées · ${remaining} restante(s) · ${Number(c.paid_rank)-Number(c.awarded)} carte(s) vide(s) distribuée(s)`;if(!remaining){$('campaign-status').textContent='Lot épuisé';$('campaign-status').dataset.active='false';}}
   const stock=$('campaign-prize-stock');stock.hidden=c?.prize_stock==null;if(!stock.hidden)stock.textContent=`Stock cadeaux : ${c.prize_used} / ${c.prize_stock} unité(s) attribuée(s)`;
   $('campaign-stats').hidden=!c;if(c){$('gift-awarded').textContent=`${c.awarded} / ${c.quantity}`;$('gift-left').textContent=Math.max(0,Number(c.quantity)-Number(c.awarded));$('gift-paid').textContent=c.paid_rank;}
   $('stop').hidden=!c;$('edit-gift-image').hidden=true;
 }
 async function load(){if(!sel.value)return;const n=++epoch,id=sel.value;current=null;verified=null;for(const pane of ['control','merchant','staff','verified','appearance','history'])$(pane).hidden=true;afficherVolet();const d=await api(endpoint(id));if(n!==epoch)return;current={...d,id};if(d.galleryAdmin&&$('gift-catalog').hidden)void run(openCatalog);$('control').hidden=!d.control;$('merchant').hidden=!d.manage;$('staff').hidden=!d.verify;$('appearance').hidden=!d.style;if(d.style){const f=$('appearance-form').elements;f.model.value=d.appearance.model;f.color.value=d.appearance.color;$('appearance-venue').textContent=sel.selectedOptions[0]?.textContent||'';paint();}control.elements.mode.value=d.mode;const c=d.campaign;$('history').hidden=!d.control&&!d.verify;historyPage=1;if(!$('history').hidden)void loadHistory().catch(e=>{$('history-note').textContent=e.message;});bilanCampagne(c);
 const f=form.elements;f.target.replaceChildren(...(d.kind==='hotel'?[opt('Toutes les réservations en ligne payées','all'),opt('Seulement depuis un QR de l’annuaire','directory')]:[opt('Tous les QR du restaurant','all'),opt('Tables choisies','tables'),opt('QR public de l’établissement uniquement','public')]));$('date-field').hidden=d.kind!=='hotel';f.fixedDay.value='';$('tables').replaceChildren(element('legend','Tables participantes'));for(const t of d.tables){const l=element('label'),b=element('input');b.type='checkbox';b.value=t.id;l.append(b,' '+(t.label||'Table '+t.number));$('tables').append(l);}assistant('ferme');afficherVolet();}
 form.elements.strategy.onchange=options;form.elements.target.onchange=options;sel.onchange=()=>void run(async()=>{note('');await load();});
 async function loadHistory(){const id=current?.id;if(!id)return;const serial=++historySeq,filter=$('history-filter').value,box=$('history-rows');$('history-note').textContent='Chargement…';const x=await api(endpoint(id)+'/history?'+new URLSearchParams({state:filter,page:historyPage}));if(serial!==historySeq||current?.id!==id)return;box.replaceChildren();$('history-note').textContent=x.rows.length?'':'Aucun cadeau attribué pour ce filtre.';$('history-page').textContent='Page '+historyPage;$('history-prev').disabled=historyPage<=1;$('history-next').disabled=!x.next;for(const r of x.rows){const line=element('article'),date=t=>new Date(t).toLocaleString('fr-FR'),status=r.redeemed_at?'Validé':r.revealed_at?'À remettre':'Non gratté';line.append(element('strong',r.title),element('p',`Rang gagnant : ${r.paid_rank} · ${r.kind==='hotel'?'Réservation':'Commande'} ${r.reference} · ${status}`),element('p','Attribué le '+date(r.created_at)+(r.revealed_at?' · Gratté le '+date(r.revealed_at):'')+(r.redeemed_at?' · Validé le '+date(r.redeemed_at):'')));if(r.code)line.append(element('code',r.code));if(r.fixed_day||r.scheduled_day)line.append(element('p','Séjour : '+(r.scheduled_day||r.fixed_day)));box.append(line);}}
 function historyAction(){void loadHistory().catch(e=>{$('history-note').textContent=e.message;});}
 $('history-filter').onchange=()=>{historyPage=1;historyAction();};$('history-prev').onclick=()=>{if(historyPage>1){historyPage--;historyAction();}};$('history-next').onclick=()=>{historyPage++;historyAction();};
 function showPicked(entry,name){const box=$('gallery-picked');box.replaceChildren();if(!entry)return;const img=element('img');img.alt=name||'Image du cadeau';img.src=root+endpoint(current.id)+'/gallery/'+encodeURIComponent(entry);box.append(element('strong',name||'Image sélectionnée'),img);}
 async function gallery(){const venue=current?.id;if(!venue)return;const serial=++gallerySeq,box=$('gallery-results');$('gallery-note').textContent='Recherche…';const rows=await api(endpoint(venue)+'/gallery?'+new URLSearchParams({q:$('gallery-query').value}));if(serial!==gallerySeq||current?.id!==venue)return;box.replaceChildren();$('gallery-note').textContent=rows.length?'Choisissez une image.':'Aucune image publiée trouvée.';for(const r of rows){const b=element('button'),img=element('img');b.type='button';b.setAttribute('aria-pressed',String(r.id===galleryEntry));img.alt='';img.src=r.imageUrl;b.append(img,element('span',r.name));b.onclick=()=>{galleryEntry=r.id;showPicked(r.id,r.name);[...box.children].forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('gallery-note').textContent=modeAssistant==='image'?'Image sélectionnée. Confirmez-la pour la campagne en cours.':'Image sélectionnée pour la nouvelle campagne.';};box.append(b);}}
 $('gallery-search').onclick=()=>void run(gallery);$('gallery-query').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void run(gallery);}};$('gallery').ontoggle=()=>{if($('gallery').open&&current?.manage)void run(gallery);};
 $('gallery-remove').onclick=()=>{galleryEntry=null;showPicked(null);$('gallery-results').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed','false'));$('gallery-note').textContent='Aucune image sélectionnée.';};
 $('gallery-save').onclick=async()=>{const id=current?.id;if(!id||modeAssistant!=='image')return;const b=$('gallery-save'),entryId=galleryEntry,campagne=current.campaign;b.disabled=true;try{await api(endpoint(id)+'/campaign/image',{entryId},'PUT');if(current?.id===id&&current.campaign===campagne){campagne.gift_gallery_id=entryId;if(modeAssistant==='image')$('gallery-note').textContent='Image confirmée pour la campagne en cours.';}}catch(e){$('gallery-note').textContent=e.message;}finally{b.disabled=false;}};
 const appearanceForm=$('appearance-form');function paint(){const f=appearanceForm.elements,card=$('appearance-preview');card.dataset.model=f.model.value;card.dataset.color=f.color.value;$('preview-result').textContent='';$('preview-scratch').disabled=false;}
 appearanceForm.elements.model.onchange=paint;appearanceForm.elements.color.onchange=paint;
 $('preview-scratch').onclick=()=>{$('preview-result').textContent='Exemple : une bouteille de Coca offerte !';$('preview-scratch').disabled=true;};
 bind(appearanceForm,async()=>{const id=current?.id;if(!id)return;const f=appearanceForm.elements;await api(endpoint(id)+'/appearance',{model:f.model.value,color:f.color.value},'PUT');if(current?.id===id)note('Apparence enregistrée pour cet établissement.');});
 bind(control,async()=>{const id=current?.id,mode=control.elements.mode.value;if(!id||mode==='disabled'&&!confirm('Retirer le module et arrêter la campagne en cours ?'))return;await api(endpoint(id)+'/control',{mode},'PUT');await load();note('État enregistré.');});
 bind(form,async()=>{const id=current?.id;if(!id||modeAssistant!=='nouvelle')return;if(etape!==3){$('gift-next').click();return;}if(!verifierEtape(1)||!verifierEtape(2))return;if(current.campaign&&!confirm('Remplacer immédiatement la campagne, même si la nouvelle démarre plus tard ? Les cadeaux déjà attribués sont conservés.'))return;const f=form.elements;await api(endpoint(id)+'/campaign',{prizes:readPrizes(),target:f.target.value,strategy:f.strategy.value,rankPrizes:f.strategy.value==='rank'?readRanks():[],winnersMode:f.winnersMode.value,winners:Number(f.winners.value),emptyCards:Number(f.emptyCards.value),tables:[...$('tables').querySelectorAll('input:checked')].map(b=>b.value),periodStart:f.periodStart.value,periodEnd:f.periodEnd.value,fixedDay:f.fixedDay.value||null,entryId:galleryEntry});if(current?.id!==id)return;await load();note('Campagne publiée.');});
 $('stop').onclick=()=>void run(async()=>{const id=current?.id;if(!id||!confirm('Arrêter les nouveaux tirages ?'))return;await api(endpoint(id)+'/campaign/stop',{});await load();note('Campagne arrêtée.');});
 bind(check,async()=>{const id=current?.id,token=check.elements.code.value.trim();if(!id)return;verified=null;$('verified').hidden=true;const d=await api(endpoint(id)+'/verify',{code:token});if(current?.id!==id)return;verified={id,token};$('verified').hidden=false;$('verification').textContent=(d.state==='redeemed'?'Déjà validé : ':'Code authentique : ')+d.title+' · '+d.reference+(d.fixedDay?' · Date imposée : '+d.fixedDay:'')+(d.scheduledDay?' · Date convenue : '+d.scheduledDay:'');$('schedule-field').hidden=d.kind!=='hotel'||!!d.fixedDay||d.state==='redeemed';$('schedule').value='';$('redeem').hidden=d.state==='redeemed';note('');});
 $('redeem').onclick=()=>{if(!verified||!confirm('Valider définitivement ce cadeau ?'))return;const {id,token}=verified,b=$('redeem');b.disabled=true;void run(async()=>{try{const d=await api(endpoint(id)+'/redeem',{code:token,scheduledDay:$('schedule').value});if(current?.id===id){$('verification').textContent='Cadeau validé : '+d.title+' · '+d.reference+(d.scheduledDay?' · '+d.scheduledDay:'');b.hidden=true;$('schedule-field').hidden=true;historyAction();}}finally{b.disabled=false;}});};
 let catalogSeq=0;
 async function catalog(){const seq=++catalogSeq,q=$('gift-catalog-query').value,box=$('gift-catalog-results'),msg=$('gift-catalog-note');const rows=await api('/gallery-admin?'+new URLSearchParams({q}));if(seq!==catalogSeq)return;box.replaceChildren();msg.textContent=rows.length?'':'Aucune image trouvée.';for(const row of rows){const card=element('article'),img=element('img'),b=element('button',row.published?'Retirer':'Republier');img.src=row.imageUrl;img.alt='';img.loading='lazy';b.type='button';b.onclick=()=>void run(async()=>{if(row.published&&!confirm('Retirer cette image des choix proposés aux marchands ?'))return;b.disabled=true;try{await api('/gallery-admin/'+row.id,{published:!row.published},'PUT');await catalog();}finally{b.disabled=false;}});card.append(img,element('strong',row.name),element('p',row.published?'Publiée':'Retirée'),b);box.append(card);}}
 async function openCatalog(){await catalog();$('gift-catalog').hidden=false;afficherVolet();}
 $('gift-catalog-search').onclick=()=>void run(catalog);$('gift-catalog-query').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void run(catalog);}};
 const cf=$('gift-catalog-form');bind(cf,async()=>{const file=cf.elements.photo.files[0];if(!file||file.size>2097152)throw Error('Choisissez une image de 2 Mo maximum.');const image=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Lecture de l’image impossible.'));r.readAsDataURL(file);});await api('/gallery-admin',{name:cf.elements.name.value,image});cf.reset();$('gift-catalog-query').value='';await catalog();note('Image publiée dans Cadeau Galerie.');});
 void run(async()=>{const rows=await api('/venues');if(!rows.length){if(back==='admin'){try{await openCatalog();note('');return;}catch{}}note('Aucun établissement avec accès aux cadeaux.');return;}sel.replaceChildren(...rows.map(v=>opt(v.name+(v.city?' · '+v.city:''),v.id)));$('venue-field').hidden=false;note('');await load();});
})();
