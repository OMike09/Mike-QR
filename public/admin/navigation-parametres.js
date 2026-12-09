(() => {
  'use strict';
  async function monter(zone){
    const app=window.NavigationPalette, formulaire=zone.querySelector('#formulaire-navigation');
    if(!formulaire||!app)return;
    const status=formulaire.querySelector('[role=status]'), diagnostic=formulaire.querySelector('[data-contraste]');
    const preview=formulaire.querySelector('.nav-palette-apercu'), sauver=formulaire.querySelector('[type=submit]');
    const annuler=formulaire.querySelector('[data-annuler]'), restaurer=formulaire.querySelector('[data-restaurer]');
    const champs=Object.keys(app.labels), lire=()=>Object.fromEntries(champs.map(k=>[k,formulaire.elements[k].value]));
    const outils=[annuler,restaurer];
    let origine,occupe=false;
    function maj(){const p=lire(),err=app.verifier(p);app.appliquer(p,preview);diagnostic.textContent=err||'Contraste validé pour les textes, les icônes et les boutons.';sauver.disabled=Boolean(err||occupe||!origine);return err;}
    function remplir(p){for(const k of champs)formulaire.elements[k].value=p[k];maj();}
    formulaire.querySelector('.champs-navigation').innerHTML=champs.map(k=>`<label class="champ"><span>${app.labels[k]}</span><input type="color" name="${k}" value="${app.defaults[k]}"></label>`).join('');
    outils.push(...champs.map(k=>formulaire.elements[k]));
    outils.forEach(e=>e.disabled=true);sauver.disabled=true;
    try{origine=await app.charger();if(app.verifier(origine))throw new Error('Impossible de lire la palette enregistrée.');}
    catch(e){UI.message(status,e.message);return;}
    remplir(origine);outils.forEach(e=>e.disabled=false);
    formulaire.addEventListener('input',()=>{UI.effacerMessage(status);maj();});
    annuler.onclick=()=>{remplir(origine);UI.message(status,'Modifications non enregistrées annulées.','info');};
    restaurer.onclick=()=>{remplir(app.defaults);UI.message(status,'Couleurs par défaut prévisualisées. Enregistrez pour les appliquer.','info');};
    formulaire.onsubmit=async e=>{
      e.preventDefault();if(occupe||maj())return;
      const couleurs=lire();occupe=true;outils.forEach(e=>e.disabled=true);maj();
      try{origine=await API.put('/api/admin/navigation-palette',{couleurs});app.publier(origine);remplir(origine);UI.message(status,'Couleurs enregistrées pour tous les espaces.','succes');}
      catch(e){UI.message(status,e.message);}
      finally{occupe=false;outils.forEach(e=>e.disabled=false);maj();}
    };
  }
  window.NavigationParametres={monter};
})();
