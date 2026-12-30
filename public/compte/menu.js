'use strict';
(()=>{
 const selector='[data-account-menu]';let profile,pending;
 const loadMessages=()=>{if(!document.querySelector('script[src^="/messages.js"]')&&!window.MessagesInternes){const script=document.createElement('script');script.src='/messages.js?v=69';document.head.append(script);}};
 const fill=()=>{const zones=[...document.querySelectorAll(selector)].filter(z=>!z.dataset.ready);if(!zones.length)return;
  if(!profile){pending??=fetch('/api/auth/profile',{cache:'no-store'}).then(async r=>{if(r.ok)profile=(await r.json()).data;}).catch(()=>{}).finally(()=>{pending=null;if(profile)fill();});return;}
  document.documentElement.dataset.messageAccount=profile.username||'';
  for(const z of zones){z.dataset.ready='1';const role=document.createElement('strong');role.className='account-role';
   const type=String(profile.accountType||'').replace(/^compte\s+/i,'').trim();role.textContent='Rôle : '+(type||'Utilisateur');
   const link=document.createElement('a');link.href='/compte/';link.textContent='Mon compte';link.className='account-nav-item';window.KleanIconeLienMenu?.(link,'compte');
   if(!document.querySelector('a[data-cle="messages"],a[data-vue="messages"],a[href="#messages"],a[href="#/messages"]')){const chat=document.createElement('a');chat.href='/messagerie/';chat.className='account-nav-item';const label=document.createElement('span');label.textContent='Messages';const badge=document.createElement('span');badge.dataset.badgeMessages='';badge.hidden=true;chat.append(label,badge);window.KleanIconeLienMenu?.(chat,'messages');z.append(chat);loadMessages();}
   const settings=z.querySelector('[data-cle="parametres"]');z.insertBefore(link,settings);z.append(role);z.hidden=false;}
 };
 new MutationObserver(ms=>{if(ms.some(m=>[...m.addedNodes].some(n=>n.nodeType===1&&(n.matches(selector)||n.querySelector(selector)||n.closest('#etab-carte')))))fill();}).observe(document.body,{subtree:true,childList:true});fill();
})();
