'use strict';
(()=>{
 const selector='[data-account-menu]';let profile,pending;
 const portrait=()=>{const box=document.querySelector('#etab-carte');if(!box||!profile)return;const first=box.firstElementChild;if(!first||first.matches('[data-personal-avatar]'))return;
  const node=document.createElement(profile.photoUrl?'img':'span');node.dataset.personalAvatar='';node.className='account-sidebar-avatar';if(profile.photoUrl){node.src=profile.photoUrl;node.alt='';node.width=40;node.height=40;}else{node.classList.add('vignette-vide');node.textContent=(profile.displayName||'?').trim().slice(0,1).toUpperCase();}first.replaceWith(node);
 };
 const loadMessages=()=>{if(!document.querySelector('script[src^="/messages.js"]')&&!window.MessagesInternes){const script=document.createElement('script');script.src='/messages.js?v=68';document.head.append(script);}};
 const fill=()=>{portrait();const zones=[...document.querySelectorAll(selector)].filter(z=>!z.dataset.ready);if(!zones.length)return;
  if(!profile){pending??=fetch('/api/auth/profile',{cache:'no-store'}).then(async r=>{if(r.ok)profile=(await r.json()).data;}).catch(()=>{}).finally(()=>{pending=null;if(profile)fill();});return;}
  document.documentElement.dataset.messageAccount=profile.username||'';
  for(const z of zones){z.dataset.ready='1';const label=document.createElement('strong');label.textContent=profile.accountType;const user=document.createElement('small');user.textContent=profile.displayName+(profile.username?' · '+profile.username:'');
   const link=document.createElement('a');link.href='/compte/';link.textContent='Mon Compte';link.className='account-nav-item';
   if(profile.photoUrl){const photo=document.createElement('img');photo.src=profile.photoUrl;photo.alt='';photo.width=32;photo.height=32;z.append(photo);}
   if(!document.querySelector('a[data-cle="messages"],a[data-vue="messages"],a[href="#messages"],a[href="#/messages"]')){const chat=document.createElement('a');chat.href='/messagerie/';chat.className='account-nav-item';const label=document.createElement('span');label.textContent='Messages';const badge=document.createElement('span');badge.dataset.badgeMessages='';badge.hidden=true;chat.append(label,badge);z.append(chat);loadMessages();}
   z.append(label,user,link);z.hidden=false;}
 };
 new MutationObserver(ms=>{if(ms.some(m=>[...m.addedNodes].some(n=>n.nodeType===1&&(n.matches(selector)||n.querySelector(selector)||n.closest('#etab-carte')))))fill();}).observe(document.body,{subtree:true,childList:true});fill();
})();
