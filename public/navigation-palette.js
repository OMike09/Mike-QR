/* Contrat partagé par le navigateur et le serveur. */
(function () {
  'use strict';
  const defaults = Object.freeze({ fond:'#0e766d', boutons:'#ffffff', texte:'#183c38', icones:'#0a6259', actif:'#c9ece5', survol:'#e6f5f1', bord:'#55736e' });
  const labels = Object.freeze({fond:'Fond du menu latéral',boutons:'Fond des boutons',texte:'Textes',icones:'Icônes',actif:'Boutons actifs ou sélectionnés',survol:'Effets au survol',bord:'Séparateurs et bordures'});
  const hex = /^#[0-9a-f]{6}$/i;
  function luminance(c){return [1,3,5].reduce((l,i,j)=>{const n=parseInt(c.slice(i,i+2),16)/255;return l+[.2126,.7152,.0722][j]*(n<=.04045?n/12.92:((n+.055)/1.055)**2.4);},0);}
  function contraste(a,b){const l=luminance(a),r=luminance(b);return (Math.max(l,r)+.05)/(Math.min(l,r)+.05);}
  function verifier(p){
    if(!p || typeof p!=='object' || Array.isArray(p) || Object.keys(defaults).some(k=>!Object.hasOwn(p,k)||typeof p[k]!=='string'||!hex.test(p[k])) || Object.keys(p).length!==7)return 'Choisissez une couleur hexadécimale pour chacun des sept réglages.';
    for(const [k,nom] of [['boutons','normal'],['actif','actif'],['survol','au survol']]){
      if(contraste(p.texte,p[k])<4.5)return `Contraste du texte insuffisant à l’état ${nom} (minimum 4,5:1).`;
      if(contraste(p.icones,p[k])<3)return `Contraste des icônes insuffisant à l’état ${nom} (minimum 3:1).`;
      if(Math.max(contraste(p[k],p.fond),Math.min(contraste(p.bord,p.fond),contraste(p.bord,p[k])))<3)return `Le bouton à l’état ${nom} se distingue mal du menu : modifiez son fond ou sa bordure.`;
    }
    return '';
  }
  function appliquer(p,element){
    for(const k of Object.keys(defaults))element.style.setProperty('--nav-mike-'+k,p[k]);
    element.style.setProperty('--nav-mike-entete',contraste(p.fond,'#ffffff')>=4.5?'#ffffff':'#000000');
  }
  const definition={defaults,labels,contraste,verifier};
  if(typeof module==='object'&&module.exports){module.exports=definition;return;}
  let revision=0;
  const canal=typeof BroadcastChannel==='function'?new BroadcastChannel('mike-navigation-couleurs'):null;
  function actualiser(p){if(verifier(p))return false;revision++;appliquer(p,document.documentElement);return true;}
  async function charger(){
    const depart=revision;
    const r=await fetch('/api/public/navigation-palette',{cache:'no-store'});
    if(!r.ok)throw new Error('Couleurs des espaces indisponibles.');
    const {data:p}=await r.json();
    if(depart===revision)actualiser(p);
    return p;
  }
  const reprendre=()=>{if(!document.hidden)void charger().catch(()=>{});};
  if(canal)canal.onmessage=()=>{void charger().catch(()=>{});};
  window.addEventListener('pageshow',reprendre);window.addEventListener('focus',reprendre);
  document.addEventListener('visibilitychange',reprendre);setInterval(reprendre,60000);reprendre();
  window.NavigationPalette={...definition,appliquer,charger,publier(p){actualiser(p);canal?.postMessage('actualiser');}};
})();
