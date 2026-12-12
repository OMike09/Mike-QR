'use strict';
window.FicheBandeau=({name,logo_url,cover_url}, {status='',subtitle='',href='',detail=''}={})=>{
 const e=UI.echapper;
 return `<div class="entete-page fiche-bandeau${cover_url?' fiche-bandeau--couverture':''}">
 ${cover_url?`<img class="fiche-bandeau__cover" src="${e(cover_url)}" alt="">`:''}
 <div class="fiche-bandeau__profil">${logo_url?`<img class="fiche-bandeau__logo" src="${e(logo_url)}" alt="">`:''}
 <div class="fiche-bandeau__identite">${status}<h1>${e(name)}</h1><div class="fil">${e(subtitle)}</div></div></div>
 ${href||detail?`<div class="fiche-bandeau__actions">${href?`<a class="bouton secondaire" href="${e(href)}">Modifier ma fiche</a>`:''}${detail?`<p class="petit-texte">${e(detail)}</p>`:''}</div>`:''}</div>`;
};
