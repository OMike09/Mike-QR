'use strict';
window.HotelReservationPush={async mount(base,host){
 if(host.querySelector('[data-hotel-push]'))return;
 const box=document.createElement('section');box.className='hotel-panel';box.dataset.hotelPush='';
 const b=document.createElement('button'),note=document.createElement('p');b.type='button';b.className='bouton secondaire';b.disabled=true;note.setAttribute('role','status');box.append(b,note);host.prepend(box);
 let enabled=false;const label=()=>{b.textContent=enabled?'Désactiver les alertes de réservation':'Activer les alertes de réservation';};label();
 if(!navigator.serviceWorker||!window.PushManager||!window.Notification){note.textContent='Notifications indisponibles ici. Sur iPhone, ouvrez Klean Services depuis son icône ajoutée à l’écran d’accueil.';return;}
 const url=base+'/reservation-push';let config;
 try{config=await API.get(url);enabled=config.enabled;label();if(!config.publicKey){note.textContent='Notifications système non configurées sur le serveur.';return;}}catch(e){note.textContent=e.message;return;}
 b.disabled=false;note.textContent='Recevez les nouvelles demandes de l’hôtel sur cet appareil, même écran verrouillé.';
 b.onclick=async()=>{b.disabled=true;try{
  if(enabled){await API.del(url);enabled=false;note.textContent='Alertes de réservation désactivées.';}
  else{if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('Autorisez les notifications dans les réglages de cet appareil.');
   await navigator.serviceWorker.register('/sw.js');const reg=await navigator.serviceWorker.ready;const sub=(await reg.pushManager.getSubscription())||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:Uint8Array.from(atob(config.publicKey.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(config.publicKey.length/4)*4,'=')),c=>c.charCodeAt(0))});
   await API.post(url,sub.toJSON());enabled=true;note.textContent='Alertes de réservation activées pour cette session.';}
  label();
 }catch(e){note.textContent=e.message;}finally{b.disabled=false;}};
}};
