window.MessagesInternes=(()=>{
 const endpoint='/api/messages';
 let stream, audio, latestCount, stopped=false, revision=0,toastTimer;
 const preference=()=>document.documentElement.dataset.messageAccount?'klean.messages.sound.'+document.documentElement.dataset.messageAccount:null;
 function enabled(){try{const k=preference();return k&&localStorage.getItem(k)==='1';}catch{return false;}}
 function remember(on){try{const k=preference();if(k)localStorage.setItem(k,on?'1':'0');}catch{}}
 async function openAudio(){const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error('Son non pris en charge.');audio ||=new C();await audio.resume();}
 document.addEventListener('pointerdown',()=>{if(enabled()&&audio?.state!=='running')openAudio().catch(()=>{});},true);
 function notify(text){let el=document.querySelector('[data-message-toast]');if(!el){el=document.createElement('div');el.dataset.messageToast='';el.setAttribute('role','status');Object.assign(el.style,{position:'fixed',inset:'auto 1rem 1rem auto',zIndex:'5000',background:'#123b34',color:'#fff',padding:'.8rem 1rem',borderRadius:'.65rem',maxWidth:'calc(100vw - 2rem)'});document.body.append(el);}el.textContent=text||'Nouveau message reçu';el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{el.hidden=true;},5000);}

 function signal(text){notify(text);if(enabled()&&audio?.state==='running'){
   try{const osc=audio.createOscillator(),gain=audio.createGain();osc.frequency.value=700;gain.gain.value=.07;osc.connect(gain).connect(audio.destination);osc.start();osc.stop(audio.currentTime+.13);}catch{}
 }}
 function bindSound(button,onError){
   const label=()=>button.textContent=enabled()?'Désactiver le son':'Activer le son';label();
   button.onclick=async()=>{try{if(enabled()){remember(false);if(audio?.state==='running')await audio.suspend();}else{await openAudio();remember(true);}label();}catch(e){onError(e);}};
 }
 function affiche(count){
   if(!Number.isInteger(count)||count<0)return;
   if(latestCount!==undefined&&count>latestCount)signal();
   latestCount=count;
   for(const b of document.querySelectorAll('[data-badge-messages]')){
     b.textContent=String(count);b.hidden=count===0;
     Object.assign(b.style,{display:count?'inline-flex':'none',alignItems:'center',justifyContent:'center',backgroundColor:'#b91c1c',color:'#fff',borderRadius:'999px',minWidth:'1.5em',height:'1.5em',padding:'0 .35em',marginInlineStart:'auto',fontSize:'.8em',fontWeight:'700',lineHeight:'1',flexShrink:'0'});
     b.setAttribute('aria-label',`${count} message(s) non lu(s)`);
   }
 }
 function connect(){if(stopped||stream||!window.EventSource||!document.querySelector('[data-badge-messages]'))return;
   stream=new EventSource(`${endpoint}/events`);
   stream.addEventListener('change',event=>{try{revision++;affiche(JSON.parse(event.data).count);window.dispatchEvent(new Event('messages-change'));}catch{}});
 }
 async function badge(){const b=document.querySelector('[data-badge-messages]');if(stopped||!b)return;connect();const request=++revision;try{const r=await fetch(`${endpoint}/unread`,{cache:'no-store'});if(!r.ok)return;const {data:{count}}=await r.json();if(!stopped&&request===revision)affiche(count);}catch{}}

 new MutationObserver(changes=>{
   if(changes.some(change=>Array.from(change.addedNodes).some(node=>node.nodeType===1&&(node.matches('[data-badge-messages]')||node.querySelector('[data-badge-messages]'))))) {
     if(latestCount!==undefined)affiche(latestCount);badge();
   }
 }).observe(document.documentElement,{childList:true,subtree:true});
 setInterval(badge,12000);window.addEventListener('focus',badge);window.addEventListener('hashchange',badge);setTimeout(badge,1000);
 window.addEventListener('pagehide',()=>{stream?.close();stream=null;});window.addEventListener('pageshow',badge);
 async function vue(host){
  host.innerHTML=`<div class="md-chat" data-chat-mode="list">
   <aside class="md-chat-sidebar" aria-label="Conversations"><div class="md-chat-bar"><h2>Conversations</h2><button type="button" data-new>Nouveau</button><button type="button" data-sound>Activer le son</button></div>
   <label class="md-chat-search"><span>Rechercher</span><input data-thread-search type="search" placeholder="Rechercher un interlocuteur"></label><p data-thread-status role="status"></p><div data-threads aria-live="polite"></div></aside>
   <section class="md-chat-main" aria-label="Discussion"><div class="md-chat-bar"><button type="button" data-thread-back hidden aria-label="Retour aux Conversations">←</button><span class="md-chat-avatar" data-chat-avatar hidden></span><h3 data-thread-title>Messages</h3></div>
   <div class="md-chat-history"><p data-chat-empty>Choisissez une conversation ou commencez un nouveau message.</p><div data-list hidden></div></div>
   <form data-compose hidden><div class="md-chat-target"><h3 data-compose-title>Nouveau Message</h3><label>Établissement<select name="venue" required></select></label><label>Destinataire<select name="recipient" required></select></label></div>
   <div class="md-chat-input"><textarea name="body" aria-label="Votre message" placeholder="Écrivez votre message…" maxlength="4000" rows="2"></textarea><label class="md-chat-attach" title="Joindre une image">Joindre<input type="file" name="image" accept="image/png,image/jpeg,image/webp" aria-label="Joindre une image (100 ko maximum)"></label><button type="submit" aria-label="Envoyer">➤</button></div></form><p data-status role="status"></p></section></div>`;
  const chat=host.querySelector('.md-chat'),form=host.querySelector('[data-compose]'),list=host.querySelector('[data-list]'),status=host.querySelector('[data-status]');let key,seq=0,previous='',active=null,older=0,threadSeq=0,contactSeq=0;
  const empty=host.querySelector('[data-chat-empty]'),avatar=host.querySelector('[data-chat-avatar]'),history=host.querySelector('.md-chat-history'),target=host.querySelector('.md-chat-target');
  const initials=name=>String(name).trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase();
  bindSound(host.querySelector('[data-sound]'),e=>status.textContent=e.message);
  async function contacts(){const n=++contactSeq,v=form.elements.venue.value;const data=await API.get(`${endpoint}/contacts${v?'?venue='+encodeURIComponent(v):''}`);if(n===contactSeq)form.elements.recipient.replaceChildren(new Option('Choisir…',''),...data.contacts.map(x=>new Option(x.display_name,x.id)));return data.venues;}
  const threads=host.querySelector('[data-threads]'), search=host.querySelector('[data-thread-search]'), back=host.querySelector('[data-thread-back]'), header=host.querySelector('[data-thread-title]');
  const more=document.createElement('button');more.type='button';more.textContent='Afficher les Messages Précédents';more.hidden=true;list.before(more);
  function leave(){active=null;seq++;contactSeq++;previous='';list.replaceChildren();list.hidden=true;more.hidden=true;back.hidden=true;avatar.hidden=true;header.textContent='Messages';chat.dataset.chatMode='list';form.hidden=true;empty.hidden=false;}
  async function open(row){
    if(!canLeave())return;
    active=row;previous='';older=0;list.replaceChildren();list.hidden=false;more.hidden=true;empty.hidden=true;chat.dataset.chatMode='thread';back.hidden=false;header.textContent=row.peer_name+' · '+row.venue_name;avatar.textContent=initials(row.peer_name);avatar.hidden=false;target.hidden=true;form.hidden=false;key=null;form.elements.body.value='';form.elements.image.value='';status.textContent='';
    const send=form.querySelector('[type=submit]');send.disabled=true;form.elements.venue.value=row.venue_id;
    try{await contacts();if(active!==row)return;form.elements.recipient.value=row.peer_id;if(!form.elements.recipient.value)throw Error('Ce correspondant ne peut plus recevoir de message dans cet établissement.');send.disabled=false;}catch(e){if(active===row)status.textContent=e.message;}
    if(active===row)await refresh();
  }
  function canLeave(){if(form.dataset.sending)return false;return form.hidden||(!form.elements.body.value.trim()&&!form.elements.image.files.length)||confirm('Abandonner le message non envoyé ?');}
  host.querySelector('[data-new]').onclick=()=>{if(!canLeave())return;leave();key=null;form.elements.body.value='';form.elements.image.value='';chat.dataset.chatMode='compose';form.hidden=false;target.hidden=false;empty.hidden=true;header.textContent='Nouveau Message';back.hidden=false;form.querySelector('[type=submit]').disabled=false;status.textContent='';contacts().catch(e=>status.textContent=e.message);};
  async function summaries(){
    const n=++threadSeq;
    try{
      const rows=await API.get(`${endpoint}/conversations?q=${encodeURIComponent(search.value.trim())}`,{silencieux:true});if(n!==threadSeq)return;
      threads.replaceChildren();if(!rows.length)threads.textContent='Aucune conversation.';
      for(const row of rows){
        const b=document.createElement('button');b.type='button';b.className='md-chat-row';b.setAttribute('aria-pressed',String(active?.peer_id===row.peer_id&&active?.venue_id===row.venue_id));
        const icon=document.createElement('span'),text=document.createElement('span'),name=document.createElement('strong'),preview=document.createElement('small'),meta=document.createElement('span'),date=document.createElement('small');
        icon.className='md-chat-avatar';icon.textContent=initials(row.peer_name);icon.setAttribute('aria-hidden','true');text.className='md-chat-summary';meta.className='md-chat-meta';
        name.textContent=`${row.peer_name} · ${row.venue_name}`;preview.textContent=row.preview.slice(0,100);date.textContent=new Date(row.created_at).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});text.append(name,preview);meta.append(date);
        if(row.unread){const badge=document.createElement('span');badge.className='md-chat-unread';badge.textContent=row.unread;badge.setAttribute('aria-label',`${row.unread} non lus`);meta.append(badge);}
        b.append(icon,text,meta);b.onclick=()=>{if(active?.peer_id!==row.peer_id||active?.venue_id!==row.venue_id)void open(row);};threads.append(b);
      }
    }catch(e){host.querySelector('[data-thread-status]').textContent=e.message;}
  }
  back.onclick=()=>{if(canLeave()){leave();summaries();}};search.oninput=summaries;
  more.onclick=()=>{older+=50;previous='';refresh();};
  form.elements.body.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!form.querySelector('[type=submit]').disabled){e.preventDefault();form.requestSubmit(form.querySelector('[type=submit]'));}});
  leave();
  async function refresh(){void summaries();if(!active)return;const selected=active,n=++seq;try{const p=new URLSearchParams({peer:selected.peer_id,venue:selected.venue_id,limit:String(50+older)});const rows=await API.get(`${endpoint}?${p}`,{silencieux:true});if(n!==seq||!list.isConnected)return;more.hidden=rows.length<50+older||older>=450;const signature=JSON.stringify(rows);if(previous===signature)return;previous=signature;list.replaceChildren();if(!rows.length)list.textContent='Aucun message.';
   for(const row of [...rows].reverse()){
     const el=document.createElement('article'),body=document.createElement('p'),date=document.createElement('small');el.className=row.recu?'md-chat-bubble':'md-chat-bubble md-chat-out';body.textContent=row.body;
     date.textContent=new Date(row.created_at).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
     if(!row.recu){const check=document.createElement('span');check.className=row.read_at?'md-chat-read':'';check.textContent=row.read_at?' ✓✓':' ✓';check.setAttribute('aria-label',row.read_at?'Lu':'Envoyé');date.append(check);}
     el.append(body);
     if(row.has_image){const img=document.createElement('img');img.src=`${endpoint}/${row.id}/image`;img.alt='Image jointe';el.append(img);}
     el.append(date);list.append(el);
   }
   if(!older)history.scrollTop=history.scrollHeight;
   if(rows.some(r=>r.recu&&!r.read_at)){await API.post(`${endpoint}/conversations/read`,{peerId:selected.peer_id,venueId:selected.venue_id});badge();summaries();}

  }catch(e){status.textContent=e.message;}}
  form.elements.venue.onchange=()=>contacts().catch(e=>status.textContent=e.message);form.oninput=()=>{key=null;};form.onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;form.dataset.sending='yes';try{const file=form.elements.image.files[0];if(file?.size>100000)throw Error('Image trop grande (100 ko maximum).');
    const image=file?await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Image illisible.'));reader.readAsDataURL(file);}):undefined;
    const venueId=form.elements.venue.value,recipientId=form.elements.recipient.value,peerName=form.elements.recipient.selectedOptions[0]?.textContent,venueName=form.elements.venue.selectedOptions[0]?.textContent;key ||= crypto.randomUUID();await API.post(endpoint,{key,image,venueId,recipientId,body:form.elements.body.value});form.elements.body.value='';form.elements.image.value='';key=null;status.textContent='Message envoyé.';delete form.dataset.sending;if(active)await refresh();else await open({peer_id:recipientId,venue_id:venueId,peer_name:peerName,venue_name:venueName});}catch(e){status.textContent=e.message;}finally{delete form.dataset.sending;b.disabled=false;}};
  try{const v=await contacts();form.elements.venue.replaceChildren(new Option('Choisir…',''),...v.map(x=>new Option(x.name,x.id)));if(v.length===1){form.elements.venue.value=v[0].id;await contacts();}await refresh();badge();}catch(e){status.textContent=e.message;}
  window.addEventListener('messages-change',refresh);
  const timer=setInterval(()=>{if(list.isConnected) refresh();else {clearInterval(timer);window.removeEventListener('messages-change',refresh);}},12000);
 }
 return {vue,badge,signal,bindSound,arreter(){stopped=true;revision++;stream?.close();stream=null;}};
})();
