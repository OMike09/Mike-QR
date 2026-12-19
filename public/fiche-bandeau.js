'use strict';
window.FicheBandeau=({name,logo_url,cover_url}, {status='',subtitle='',detail=''}={})=>{
 const e=UI.echapper;
 const logo=/^\/api\/media\/[a-f0-9-]{36}$/i.test(logo_url||'')?logo_url+'?logo=transparent':logo_url;
 return `<div class="entete-page fiche-bandeau${cover_url?' fiche-bandeau--couverture':''}">
 ${cover_url?`<img class="fiche-bandeau__cover" src="${e(cover_url)}" alt="Couverture de ${e(name)}">`:''}
 <div class="fiche-bandeau__profil">${logo_url?`<img class="fiche-bandeau__logo" src="${e(logo)}" alt="Logo de ${e(name)}">`:''}
 <div class="fiche-bandeau__identite">${status}<h1>${e(name)}</h1><div class="fil">${e(subtitle)}</div></div></div>
 ${detail?`<div class="fiche-bandeau__actions"><p class="petit-texte">${e(detail)}</p></div>`:''}</div>`;
};
