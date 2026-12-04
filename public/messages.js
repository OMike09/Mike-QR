window.MessagesInternes=(()=>{
 const endpoint='/api/messages';
 let stream, audio, latestCount;
 function affiche(count){
   const b=document.querySelector('[data-badge-messages]:not(#messages[hidden] *)');if(!b)return;
   if(latestCount!==undefined&&count>latestCount&&audio?.state==='running'){
     const osc=audio.createOscillator(),gain=audio.createGain();osc.frequency.value=700;gain.gain.value=.07;osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+.13);
   }
   latestCount=count;b.textContent=count;b.hidden=!count;b.setAttribute('aria-label',`${count} message(s) non lu(s)`);
 }
 function connect(){if(stream||!window.EventSource||!document.querySelector('[data-badge-messages]:not(#messages[hidden] *)'))return;
   stream=new EventSource(`${endpoint}/events`);
   stream.addEventListener('change',event=>{try{affiche(JSON.parse(event.data).count);window.dispatchEvent(new Event('messages-change'));}catch{}});
 }
 async function badge(){const b=document.querySelector('[data-badge-messages]:not(#messages[hidden] *)');if(!b||!window.API)return;connect();try{const {count}=await API.get(`${endpoint}/unread`,{silencieux:true});affiche(count);}catch{}}
 setInterval(badge,12000);window.addEventListener('focus',badge);window.addEventListener('hashchange',badge);setTimeout(badge,1000);
 window.addEventListener('pagehide',()=>{stream?.close();stream=null;});window.addEventListener('pageshow',badge);
 async function vue(host){
  host.innerHTML=`<section class="bloc carte"><h2>Messages</h2><button type="button" data-sound>Activer le son</button><form data-compose class="formulaire"><h3>Nouveau Message</h3><label class="champ">Établissement<select name="venue" required></select></label><label class="champ">Destinataire<select name="recipient" required></select></label><label class="champ">Message<textarea name="body" maxlength="4000"></textarea></label><label class="champ">Image (100 ko maximum)<input type="file" name="image" accept="image/png,image/jpeg,image/webp"></label><button type="submit" class="bouton principal">Envoyer</button></form><p data-status role="status"></p></section><section class="bloc carte"><h3>Conversations</h3><form data-filter><select aria-label="Boîte" name="box"><option value="">Toutes</option><option value="inbox">Réception</option><option value="sent">Envoyés</option></select> <input name="q" type="search" aria-label="Rechercher" placeholder="Rechercher"> <select name="peer" aria-label="Interlocuteur"><option value="">Tous les interlocuteurs</option></select> <button>Filtrer</button></form><div data-list></div></section>`;
  const form=host.querySelector('[data-compose]'),filter=host.querySelector('[data-filter]'),list=host.querySelector('[data-list]'),status=host.querySelector('[data-status]');let key,seq=0,previous='';
  const sound=host.querySelector('[data-sound]');sound.textContent=audio?.state==='running'?'Désactiver le son':'Activer le son';
  sound.onclick=async()=>{try{if(audio?.state==='running'){await audio.suspend();sound.textContent='Activer le son';}else{const Context=window.AudioContext||window.webkitAudioContext;if(!Context)throw Error('Son non pris en charge.');audio ||= new Context();await audio.resume();sound.textContent='Désactiver le son';}}catch(e){status.textContent=e.message;}};
  async function contacts(){const v=form.elements.venue.value;const data=await API.get(`${endpoint}/contacts${v?'?venue='+encodeURIComponent(v):''}`);form.elements.recipient.replaceChildren(new Option('Choisir…',''),...data.contacts.map(x=>new Option(x.display_name,x.id)));const old=filter.elements.peer.value;filter.elements.peer.replaceChildren(new Option('Tous les interlocuteurs',''),...data.contacts.map(x=>new Option(x.display_name,x.id)));if(data.contacts.some(x=>x.id===old))filter.elements.peer.value=old;return data.venues;}
  async function refresh(){const n=++seq;try{const p=new URLSearchParams(new FormData(filter));const rows=await API.get(`${endpoint}?${p}`,{silencieux:true});if(n!==seq||!list.isConnected)return;const signature=JSON.stringify(rows);if(previous===signature)return;previous=signature;list.replaceChildren();if(!rows.length)list.textContent='Aucun message.';
   for(const row of rows){const el=document.createElement('article'),title=document.createElement('strong'),body=document.createElement('p'),date=document.createElement('small');el.className='carte';title.textContent=`${row.sender_name} → ${row.recipient_name} · ${row.venue_name}`;body.textContent=row.body;body.style.whiteSpace='pre-wrap';date.textContent=`${new Date(row.created_at).toLocaleString('fr-FR')} · ${row.read_at?'Lu':'Non lu'}`;el.append(title,body,date);
   if(row.has_image){const image=document.createElement('img');image.src=`${endpoint}/${row.id}/image`;image.alt='Image jointe au message';image.loading='lazy';image.style.maxWidth='min(100%, 320px)';el.append(image);}
   const read=document.createElement('button');read.type='button';read.textContent='Marquer comme lu';read.hidden=!!row.read_at||!row.recu;read.onclick=async()=>{try{await API.post(`${endpoint}/${row.id}/read`,{});await refresh();badge();}catch(e){status.textContent=e.message;}};
   const reply=document.createElement('button');reply.type='button';reply.textContent='Répondre';reply.hidden=!row.recu;reply.onclick=async()=>{try{form.elements.venue.value=row.venue_id;await contacts();form.elements.recipient.value=row.sender_id;form.elements.body.focus();}catch(e){status.textContent=e.message;}};el.append(read,reply);list.append(el);}
  }catch(e){status.textContent=e.message;}}
  form.elements.venue.onchange=()=>contacts().catch(e=>status.textContent=e.message);form.oninput=()=>{key=null;};filter.onsubmit=e=>{e.preventDefault();refresh();};form.onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const file=form.elements.image.files[0];if(file?.size>100000)throw Error('Image trop grande (100 ko maximum).');
    const image=file?await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Image illisible.'));reader.readAsDataURL(file);}):undefined;
    key ||= crypto.randomUUID();await API.post(endpoint,{key,image,venueId:form.elements.venue.value,recipientId:form.elements.recipient.value,body:form.elements.body.value});form.elements.body.value='';form.elements.image.value='';key=null;status.textContent='Message envoyé.';await refresh();}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};
  try{const v=await contacts();form.elements.venue.replaceChildren(new Option('Choisir…',''),...v.map(x=>new Option(x.name,x.id)));if(v.length===1){form.elements.venue.value=v[0].id;await contacts();}await refresh();badge();}catch(e){status.textContent=e.message;}
  window.addEventListener('messages-change',refresh);
  const timer=setInterval(()=>{if(list.isConnected) refresh();else {clearInterval(timer);window.removeEventListener('messages-change',refresh);}},12000);
 }
 return {vue,badge};
})();
