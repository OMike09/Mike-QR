'use strict';
window.HotelProfile={async show(root,base,h){
 const e=UI.echapper,d=await API.get(base+'/profile'),url='/hotel/?e='+encodeURIComponent(h.slug)+'&a=1';
 root.innerHTML=`<div class="entete-page"><div><div class="fil">Mon Hôtel</div><h1>Fiche de l’établissement</h1><p class="petit-texte">Ces informations apparaissent sur la page publique ouverte par le QR général.</p></div></div>
 <div class="carte"><form>
 <div class="grille-deux"><div class="champ"><label for="hotel-public-name">Nom de l’établissement</label><input id="hotel-public-name" name="name" maxlength="120" value="${e(d.public_name||h.name)}"></div>
 <div class="champ"><label for="hotel-public-type">Type</label><input id="hotel-public-type" value="Hôtel" readonly></div>
 <div class="champ"><label for="hotel-public-phone">Téléphone</label><input id="hotel-public-phone" name="phone" type="tel" value="${e(d.public_phone)}"></div></div>
 <div class="champ"><label for="hotel-public-address">Adresse</label><input id="hotel-public-address" name="address" maxlength="300" value="${e(d.public_address)}"></div>
 <div class="champ"><label for="hotel-presentation">Présentation</label><textarea id="hotel-presentation" name="presentation" maxlength="3000">${e(d.presentation)}</textarea></div>
 <div class="grille-deux"><div class="champ"><label>Logo</label><div data-logo></div>${h.venue_type!=='hotel'?'<p class="petit-texte">Logo partagé avec les autres activités de cet établissement.</p>':''}</div><div class="champ"><label>Photo de couverture</label><div data-cover></div></div></div>
 <details><summary>Photo complémentaire et géolocalisation</summary><div class="champ"><div data-extra></div></div><div class="grille-deux"><label class="champ">Latitude<input name="latitude" type="number" min="-90" max="90" step="any" value="${e(d.latitude??'')}"></label><label class="champ">Longitude<input name="longitude" type="number" min="-180" max="180" step="any" value="${e(d.longitude??'')}"></label></div></details>
 <div class="separation"></div><dl class="ligne-info"><dt>Adresse de votre page publique</dt><dd><a href="${e(url)}" target="_blank" rel="noopener">Voir la page publique</a></dd></dl><div class="separation"></div>
 <div class="hotel-actions"><button class="bouton" type="submit">Enregistrer les modifications</button><a class="bouton secondaire" href="#accueil">Annuler</a></div><p role="status"></p>
 </form></div>`;
 const image=(zone,urlActuelle,forme,libelle)=>UI.selecteurImage({conteneur:root.querySelector(`[data-${zone}]`),urlActuelle,forme,libelle});
 const logo=image('logo',d.logoUrl,'carre','Choisir un logo'),cover=image('cover',d.photos[0],'large','Choisir une couverture'),extra=image('extra',d.photos[1],'large','Choisir une photo complémentaire');
 const f=root.querySelector('form'),status=f.querySelector('[role=status]'),button=f.querySelector('[type=submit]');
 f.onsubmit=async ev=>{ev.preventDefault();if([logo,cover,extra].some(x=>x.chargement)){status.textContent='Attendez la fin du chargement des images.';return;}button.disabled=true;
 try{const payload=Object.fromEntries(new FormData(f));payload.photos=[cover,extra].map(x=>x.fichier||(x.retirer?null:'conserver'));if(logo.fichier||logo.retirer)payload.logo=logo.fichier;await API.put(base+'/profile',payload);if(!f.isConnected)return;await HotelProfile.show(root,base,h);root.querySelector('[role=status]').textContent='Votre fiche est enregistrée.';}catch(err){status.textContent=err.message;}finally{button.disabled=false;}};
}};
