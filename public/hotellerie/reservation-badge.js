'use strict';
window.HotelReservationBadge={watch(base,targets){
 let active=true,busy=false,previous;
 const refresh=async()=>{
  if(!active||busy||document.hidden||!navigator.onLine)return;
  busy=true;
  try{
   const {pending}=await API.get(base+'/reservations/pending-count',{silencieux:true});
   if(!active||!Number.isInteger(pending)||pending<0)return;
   if(previous!==undefined&&pending>previous)window.HotelReservationSound?.play();
   previous=pending;
   for(const badge of targets()){
    const visible=pending>0||badge.hasAttribute('data-show-zero');
    const text=visible?String(pending):'';
    if(badge.textContent!==text)badge.textContent=text;
    badge.hidden=!visible;
    badge.setAttribute('aria-label',`${pending} réservation(s) en attente`);
   }
  }catch{}finally{busy=false;}
 };
 const timer=setInterval(refresh,2500);
 window.addEventListener('online',refresh);document.addEventListener('visibilitychange',refresh);
 void refresh();
 return ()=>{active=false;clearInterval(timer);window.removeEventListener('online',refresh);document.removeEventListener('visibilitychange',refresh);};
}};
