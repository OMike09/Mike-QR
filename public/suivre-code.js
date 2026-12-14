'use strict';
const path=new URLSearchParams(location.search).get('retour')||'';
if(/^\/q\/[a-zA-Z0-9-]{3,60}\/?$/.test(path))document.querySelector('#retour').href=path+'?reprise=1';
document.querySelector('#suivi-code').addEventListener('submit',e=>{
 e.preventDefault();const input=document.querySelector('#code-prive'),code=input.value.trim();
 const hotel=/^RES-([a-zA-Z0-9_-]{32})$/.exec(code),commande=/^CMD-([a-zA-Z0-9_-]{43})$/.exec(code);
 if(hotel)location.assign('/hotel/#suivi='+encodeURIComponent(hotel[1]));
 else if(commande)location.assign('/suivi/'+encodeURIComponent(commande[1]));
 else{document.querySelector('#erreur').textContent='Collez le code privé complet, qui commence par CMD- ou RES-.';input.focus();}
});
