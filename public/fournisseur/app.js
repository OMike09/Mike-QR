(() => {
  const statut=document.getElementById('statut'),rows=document.getElementById('livraisons'),form=document.getElementById('password');
  async function api(path,data){const r=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{cache:'no-store'});if(r.status===401){location.assign('/');throw Error('Session expirée.');}const b=await r.json();if(!r.ok)throw Error(b.error||'Action impossible.');return b.data;}
  window.API={get:path=>api(path),post:(path,data)=>api(path,data)};
  const messages=document.getElementById('messages'),messagerie=document.getElementById('messagerie');
  function route(){
    const open=!messages.hidden&&location.hash==='#/messages';
    messagerie.hidden=!open;
    rows.hidden=open;
    document.getElementById('offres').hidden=open;
    if(open&&!messagerie.firstChild)void MessagesInternes.vue(messagerie);
    NavigationRetour.rendered();
  }
  messages.onclick=()=>{if(location.hash!=='#/messages'){if(NavigationRetour.consent())location.hash='/messages';}else NavigationRetour.back();};
  const home=document.getElementById('supplier-home');
  home.onclick=()=>{if(NavigationRetour.consent())location.hash='';};
  NavigationRetour.mount(messagerie);
  window.addEventListener('hashchange',route);
  let source,timer,pret=false,revision=0;
  function fermer(){source?.close();source=null;clearTimeout(timer);}
  function reprendre(){if(document.hidden){fermer();return;}if(!pret||source||typeof EventSource!=='function')return;
    source=new EventSource('/api/supplier/events');source.addEventListener('menu',()=>{clearTimeout(timer);timer=setTimeout(()=>void load(true),150);});}
  document.addEventListener('visibilitychange',reprendre);window.addEventListener('pagehide',fermer);window.addEventListener('pageshow',reprendre);
  async function load(discret=false){const ticket=++revision;try{const me=discret?null:await api('/api/auth/me');if(me)form.hidden=!(me.mustChangePassword||me.user?.mustChangePassword);if(!form.hidden)return;const {profile,deliveries,sharedReserve}=await api('/api/supplier/dashboard');if(ticket!==revision)return;statut.textContent=profile.company;messages.hidden=false;home.hidden=false;if(!discret){route();MessagesInternes.badge();await SupplierOffers.mount(document.getElementById('offres'));pret=true;reprendre();}else void SupplierOffers.actualiser(document.getElementById('offres'));rows.replaceChildren();const h=document.createElement('h2');h.textContent='Livraisons Réceptionnées';rows.append(h);if(!deliveries.length)rows.append('Aucune réception confirmée.');for(const d of deliveries){const article=document.createElement('article');const title=document.createElement('h3');title.textContent=`${d.venue_name} · ${d.reference}`;article.append(title,new Date(d.received_at).toLocaleString('fr-FR'));const list=document.createElement('ul');for(const i of d.items){const li=document.createElement('li');li.textContent=`${i.name} : ${i.quantity}`;list.append(li);}article.append(list);rows.append(article);}if(sharedReserve.length){const title=document.createElement('h2');title.textContent='Réserves Partagées';rows.append(title);for(const r of sharedReserve){const p=document.createElement('p');p.textContent=`${r.venue_name} · ${r.name} : ${r.quantity}`;rows.append(p);}}}catch(e){statut.textContent=e.message;}}
  form.onsubmit=async e=>{e.preventDefault();try{await api('/api/auth/change-password',Object.fromEntries(new FormData(form)));form.reset();await load();}catch(e){statut.textContent=e.message;}};
  document.getElementById('logout').onclick=e=>NavigationRetour.logout(e.currentTarget);
  load();
})();
