window.MessagesInternes=(()=>{
 const endpoint='/api/messages';
 let stream, audio, latestCount;
 function affiche(count){
   if(!Number.isInteger(count)||count<0)return;
   if(latestCount!==undefined&&count>latestCount&&audio?.state==='running'){
     const osc=audio.createOscillator(),gain=audio.createGain();osc.frequency.value=700;gain.gain.value=.07;osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+.13);
   }
   latestCount=count;
   for(const b of document.querySelectorAll('[data-badge-messages]')){
     b.textContent=String(count);b.hidden=count===0;
     Object.assign(b.style,{display:count?'inline-flex':'none',alignItems:'center',justifyContent:'center',backgroundColor:'#b91c1c',color:'#fff',borderRadius:'999px',minWidth:'1.5em',height:'1.5em',padding:'0 .35em',marginInlineStart:'auto',fontSize:'.8em',fontWeight:'700',lineHeight:'1',flexShrink:'0'});
     b.setAttribute('aria-label',`${count} message(s) non lu(s)`);
   }
 }
 function connect(){if(stream||!window.EventSource||!document.querySelector('[data-badge-messages]'))return;
   stream=new EventSource(`${endpoint}/events`);
   stream.addEventListener('change',event=>{try{affiche(JSON.parse(event.data).count);window.dispatchEvent(new Event('messages-change'));}catch{}});
 }
 async function badge(){const b=document.querySelector('[data-badge-messages]');if(!b||!window.API)return;connect();try{const {count}=await API.get(`${endpoint}/unread`,{silencieux:true});affiche(count);}catch{}}
 new MutationObserver(changes=>{
   if(changes.some(change=>Array.from(change.addedNodes).some(node=>node.nodeType===1&&(node.matches('[data-badge-messages]')||node.querySelector('[data-badge-messages]'))))) {
     if(latestCount!==undefined)affiche(latestCount);badge();
   }
 }).observe(document.documentElement,{childList:true,subtree:true});
 setInterval(badge,12000);window.addEventListener('focus',badge);window.addEventListener('hashchange',badge);setTimeout(badge,1000);
 window.addEventListener('pagehide',()=>{stream?.close();stream=null;});window.addEventListener('pageshow',badge);
 async function vue(host){
  host.innerHTML=`<section class="bloc carte"><h2>Messages</h2><button type="button" data-sound>Activer le son</button><form data-compose class="formulaire"><h3 data-compose-title>Nouveau Message</h3><label class="champ">Établissement<select name="venue" required></select></label><label class="champ">Destinataire<select name="recipient" required></select></label><label class="champ">Message<textarea name="body" maxlength="4000"></textarea></label><label class="champ">Image (100 ko maximum)<input type="file" name="image" accept="image/png,image/jpeg,image/webp"></label><button type="submit" class="bouton principal">Envoyer</button></form><p data-status role="status"></p></section><section class="bloc carte"><h3>Conversations</h3><label class="champ">Rechercher une Conversation<input data-thread-search type="search"></label><div data-threads></div><button type="button" data-thread-back hidden>Retour aux Conversations</button><h3 data-thread-title hidden></h3><form data-filter hidden><select aria-label="Boîte" name="box"><option value="">Toutes</option><option value="inbox">Réception</option><option value="sent">Envoyés</option></select> <input name="q" type="search" aria-label="Rechercher" placeholder="Rechercher"> <select name="peer" aria-label="Interlocuteur"><option value="">Tous les interlocuteurs</option></select> <button>Filtrer</button></form><div data-list></div></section>`;
  const form=host.querySelector('[data-compose]'),filter=host.querySelector('[data-filter]'),list=host.querySelector('[data-list]'),status=host.querySelector('[data-status]');let key,seq=0,previous='', replying=0, active=null, older=0, threadSeq=0;
  const sound=host.querySelector('[data-sound]');sound.textContent=audio?.state==='running'?'Désactiver le son':'Activer le son';
  sound.onclick=async()=>{try{if(audio?.state==='running'){await audio.suspend();sound.textContent='Activer le son';}else{const Context=window.AudioContext||window.webkitAudioContext;if(!Context)throw Error('Son non pris en charge.');audio ||= new Context();await audio.resume();sound.textContent='Désactiver le son';}}catch(e){status.textContent=e.message;}};
  async function contacts(){const v=form.elements.venue.value;const data=await API.get(`${endpoint}/contacts${v?'?venue='+encodeURIComponent(v):''}`);form.elements.recipient.replaceChildren(new Option('Choisir…',''),...data.contacts.map(x=>new Option(x.display_name,x.id)));const old=filter.elements.peer.value;filter.elements.peer.replaceChildren(new Option('Tous les interlocuteurs',''),...data.contacts.map(x=>new Option(x.display_name,x.id)));if(data.contacts.some(x=>x.id===old))filter.elements.peer.value=old;return data.venues;}
  const threads=host.querySelector('[data-threads]'), search=host.querySelector('[data-thread-search]'), back=host.querySelector('[data-thread-back]'), header=host.querySelector('[data-thread-title]');
  const more=document.createElement('button');more.type='button';more.textContent='Afficher les Messages Précédents';more.hidden=true;list.before(more);
  function leave(){active=null;seq++;previous='';list.replaceChildren();list.hidden=true;more.hidden=true;back.hidden=true;header.hidden=true;threads.hidden=false;search.parentElement.hidden=false;form.querySelector('[data-compose-title]').textContent='Nouveau Message';}
  async function summaries(){
    const n=++threadSeq;
    try{
      const rows=await API.get(`${endpoint}/conversations?q=${encodeURIComponent(search.value.trim())}`,{silencieux:true});if(n!==threadSeq)return;
      threads.replaceChildren();if(!rows.length)threads.textContent='Aucune conversation.';
      for(const row of rows){
        const b=document.createElement('button');b.type='button';b.className='bouton secondaire';b.style.cssText='display:flex;align-items:center;gap:.65rem;text-align:left;width:100%;margin:.35rem 0;white-space:normal';
        const text=document.createElement('span'),name=document.createElement('strong'),preview=document.createElement('small');
        name.textContent=`${row.peer_name} · ${row.venue_name}`;preview.textContent=`${new Date(row.created_at).toLocaleString('fr-FR')} · ${row.preview.slice(0,100)}`;preview.style.display='block';text.append(name,preview);b.append(text);
        if(row.unread){const badge=document.createElement('span');badge.textContent=row.unread;badge.style.cssText='margin-left:auto;background:#b91c1c;color:white;border-radius:999px;padding:.2em .5em';b.append(badge);}
        b.onclick=async()=>{
          active=row;previous='';older=0;list.hidden=false;threads.hidden=true;search.parentElement.hidden=true;back.hidden=false;header.hidden=false;header.textContent=`${row.peer_name} · ${row.venue_name}`;key=null;
          const send=form.querySelector('[type=submit]');send.disabled=true;form.elements.venue.value=row.venue_id;
          try{await contacts();if(active!==row)return;form.elements.recipient.value=row.peer_id;form.querySelector('[data-compose-title]').textContent=`Répondre à ${row.peer_name}`;}catch(e){status.textContent=e.message;}finally{if(active===row)send.disabled=false;}
          await refresh();
        };threads.append(b);
      }
    }catch(e){status.textContent=e.message;}
  }
  back.onclick=()=>{leave();form.querySelector('[type=submit]').disabled=false;summaries();};search.oninput=summaries;
  more.onclick=()=>{older+=50;previous='';refresh();};
  form.elements.body.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!form.querySelector('[type=submit]').disabled){e.preventDefault();form.requestSubmit(form.querySelector('[type=submit]'));}});
  leave();
  async function refresh(){void summaries();if(!active)return;const selected=active,n=++seq;try{const p=new URLSearchParams({peer:selected.peer_id,venue:selected.venue_id,limit:String(50+older)});const rows=await API.get(`${endpoint}?${p}`,{silencieux:true});if(n!==seq||!list.isConnected)return;more.hidden=rows.length<50+older||older>=450;const signature=JSON.stringify(rows);if(previous===signature)return;previous=signature;list.replaceChildren();if(!rows.length)list.textContent='Aucun message.';
   for(const row of [...rows].reverse()){const el=document.createElement('article'),title=document.createElement('strong'),body=document.createElement('p'),date=document.createElement('small');el.className='carte';el.style.cssText=`width:fit-content;max-width:90%;overflow-wrap:anywhere;margin:${row.recu?'0 auto .5rem 0':'0 0 .5rem auto'}`;title.textContent=`${row.sender_name} → ${row.recipient_name} · ${row.venue_name}`;body.textContent=row.body;body.style.whiteSpace='pre-wrap';date.textContent=`${new Date(row.created_at).toLocaleString('fr-FR')} · ${row.read_at?'Lu':'Non lu'}`;el.append(title,body,date);
   if(row.has_image){const image=document.createElement('img');image.src=`${endpoint}/${row.id}/image`;image.alt='Image jointe au message';image.loading='lazy';image.style.maxWidth='min(100%, 320px)';el.append(image);}
   const read=document.createElement('button');read.type='button';read.textContent='Marquer comme lu';read.hidden=!!row.read_at||!row.recu;read.onclick=async()=>{try{await API.post(`${endpoint}/${row.id}/read`,{});await refresh();badge();}catch(e){status.textContent=e.message;}};
   const reply=document.createElement('button');reply.type='button';reply.textContent='Répondre';
   const feedback=document.createElement('p');feedback.setAttribute('role','status');
   reply.onclick=async()=>{
     const attempt=++replying,peer=row.recu?row.sender_id:row.recipient_id, name=row.recu?row.sender_name:row.recipient_name;
     if(!Array.from(form.elements.venue.options).some(o=>o.value===row.venue_id)){feedback.textContent='Cet établissement n’est pas disponible pour une réponse.';return;}
     key=null;form.elements.venue.value=row.venue_id;
     form.querySelector('[data-compose-title]').textContent=`Répondre à ${name}`;
     form.scrollIntoView({block:'start'});form.elements.body.focus({preventScroll:true});
     const send=form.querySelector('[type="submit"]');send.disabled=true;status.textContent='Chargement du destinataire…';
     try{
       await contacts();if(attempt!==replying)return;
       if(!Array.from(form.elements.recipient.options).some(o=>o.value===peer))throw Error('Ce correspondant ne peut plus recevoir de réponse dans cet établissement.');
       form.elements.recipient.value=peer;status.textContent=`Réponse à ${name}.`;feedback.textContent='';
     }catch(e){if(attempt===replying){status.textContent=e.message;feedback.textContent=e.message;}}
     finally{if(attempt===replying)send.disabled=false;}
   };el.append(read,reply,feedback);list.append(el);}
   if(!older)list.lastElementChild?.scrollIntoView({block:'nearest'});
   if(rows.some(r=>r.recu&&!r.read_at)){await API.post(`${endpoint}/conversations/read`,{peerId:selected.peer_id,venueId:selected.venue_id});badge();summaries();}

  }catch(e){status.textContent=e.message;}}
  form.elements.venue.onchange=()=>{if(active)leave();replying++;form.querySelector('[type=submit]').disabled=false;form.querySelector('[data-compose-title]').textContent='Nouveau Message';contacts().catch(e=>status.textContent=e.message);};form.oninput=()=>{key=null;};filter.onsubmit=e=>{e.preventDefault();refresh();};form.onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const file=form.elements.image.files[0];if(file?.size>100000)throw Error('Image trop grande (100 ko maximum).');
    const image=file?await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Image illisible.'));reader.readAsDataURL(file);}):undefined;
    key ||= crypto.randomUUID();await API.post(endpoint,{key,image,venueId:form.elements.venue.value,recipientId:form.elements.recipient.value,body:form.elements.body.value});form.elements.body.value='';form.elements.image.value='';key=null;status.textContent='Message envoyé.';await refresh();}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};
  try{const v=await contacts();form.elements.venue.replaceChildren(new Option('Choisir…',''),...v.map(x=>new Option(x.name,x.id)));if(v.length===1){form.elements.venue.value=v[0].id;await contacts();}await refresh();badge();}catch(e){status.textContent=e.message;}
  window.addEventListener('messages-change',refresh);
  const timer=setInterval(()=>{if(list.isConnected) refresh();else {clearInterval(timer);window.removeEventListener('messages-change',refresh);}},12000);
 }
 return {vue,badge};
})();
