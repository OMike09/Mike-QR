'use strict';
// Le flux de secours lit l’état courant via les API métier. Il n’écrit jamais en base.
window.HotelLive={watch(anchor,refresh,blocked=()=>false){
 let reading=false;
 const tick=async()=>{if(!anchor.isConnected){clearInterval(timer);removeEventListener('online',tick);return;}if(reading||document.hidden||!navigator.onLine||blocked()||document.querySelector('dialog[open]'))return;reading=true;try{await refresh();}catch{}finally{reading=false;}};
 const timer=setInterval(tick,3500);addEventListener('online',tick);
}};
