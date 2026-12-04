window.OrderPush=(()=>{
 const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
 async function mount(venue){
   const link=document.querySelector('#menu a[data-cle="commandes"]');if(!link||!venue||!('serviceWorker'in navigator)||!window.PushManager||!window.Notification)return;
   let config;try{config=await API.get('/api/order-push/config',{silencieux:true});}catch{return;}
   if(!config?.publicKey||!link.isConnected||document.querySelector('[data-order-push]'))return;
   const button=document.createElement('button');button.type='button';button.className='bouton discret petit';button.dataset.orderPush='';button.textContent='Activer les notifications système';if(config.venueId===venue){button.dataset.active='oui';button.textContent='Désactiver les notifications système';}link.after(button);
   const status=document.createElement('span');status.className='petit-texte';status.setAttribute('role','status');button.after(status);
   button.onclick=async()=>{
     button.disabled=true;
     try{
       if(Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('Permission de notification non accordée.');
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
