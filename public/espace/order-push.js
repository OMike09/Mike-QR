window.OrderPush=(()=>{
 const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
 async function mount(venue, host){
   // Le contrôle appartient à l’écran Commandes, pas au menu reconstruit dynamiquement.
   if(!host||!venue||host.querySelector('[data-order-push]'))return;
   const button=document.createElement('button');button.type='button';button.className='bouton secondaire';button.dataset.orderPush='';button.textContent='Activer les notifications système';button.disabled=true;
   const status=document.createElement('p');status.className='petit-texte';status.setAttribute('role','status');host.append(button,status);
   if(!('serviceWorker'in navigator)||!window.PushManager||!window.Notification){
     status.textContent='Notifications indisponibles ici. Sur iPhone, ouvrez MikeDigital depuis l’écran d’accueil (iOS 16.4 ou plus récent).';return;
   }
   status.textContent='Vérification des notifications…';
   let config;try{config=await API.get('/api/order-push/config',{silencieux:true});}catch(e){status.textContent='Impossible de vérifier la configuration : '+e.message;return;}
   if(!host.isConnected)return;
   if(!config?.publicKey){status.textContent='Les notifications système ne sont pas configurées sur le serveur.';return;}
   if(config.venueId===venue){button.dataset.active='oui';button.textContent='Désactiver les notifications système';status.textContent='Abonnement enregistré pour cette session.';}else status.textContent='Recevez une alerte pour les nouvelles commandes lorsque l’application est en arrière-plan.';
   button.disabled=false;
   button.onclick=async()=>{
     button.disabled=true;
     try{
       if(button.dataset.active!=='oui'&&Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('Permission de notification non accordée.');
       const reg=await navigator.serviceWorker.getRegistration();if(!reg?.active)throw Error('Installez ou ouvrez l’application en ligne puis réessayez.');
       const existing=await reg.pushManager.getSubscription();
       if(button.dataset.active==='oui'){
         await API.del('/api/order-push');await existing?.unsubscribe();delete button.dataset.active;button.textContent='Activer les notifications système';status.textContent='Notifications système désactivées.';return;
       }
       const sub=existing||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decode(config.publicKey)});
       await API.post(`/api/venues/${encodeURIComponent(venue)}/order-push`,sub.toJSON());button.dataset.active='oui';button.textContent='Désactiver les notifications système';status.textContent='Notifications système activées.';
     }catch(e){status.textContent=e.message;}finally{button.disabled=false;}
   };
 }
 return {mount};
})();
