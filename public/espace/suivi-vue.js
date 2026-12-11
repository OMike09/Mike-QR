'use strict';
window.SuiviVue={lancer({anchor,root,lire,initial,afficher,proteger=()=>false}){
 const route=location.hash,venue=window.APP?.etat?.etablissement?.id;
 let lecture=false,signature=JSON.stringify(initial);
 const courant=()=>anchor.isConnected&&location.hash===route&&window.APP?.etat?.etablissement?.id===venue;
 const bloque=()=>document.hidden||!navigator.onLine||proteger()||root.contains(document.activeElement)||document.querySelector('dialog[open]');
 const tick=async()=>{if(!courant()){clearInterval(timer);removeEventListener('online',tick);return;}if(lecture||bloque())return;lecture=true;
  try{const next=await lire(),cle=JSON.stringify(next);if(courant()&&!bloque()&&cle!==signature){signature=cle;await afficher(next);}}catch{}finally{lecture=false;}};
 const timer=setInterval(tick,3500);addEventListener('online',tick);
}};
