/* QR PUBLIC DE L'ÉTABLISSEMENT (phase 6.5, point 3).
   Le marchand génère, imprime, télécharge et partage l'affiche de son établissement. Le PDG et les
   gestionnaires n'ont plus la génération : ils consultent, contrôlent et révoquent (vue admin).
   Ne pas confondre avec :
     • le QR d'ACTIVATION, remis par l'administration (obligatoire avant tout accès) ;
     • les QR de TABLE, qui désignent une table précise (rubrique « Mes tables »). */

window.QR_PUBLIC = (() => {
  'use strict';

  const { echapper, message, chargement, modale, demanderMotif, copier } = UI;

  /** Distance de lecture sans risque : le QR fait 220 px, l'affiche A5 l'agrandit proprement. */
  const TAILLE_AFFICHE = 220;

  function etatCarte(donnees, { peutGenerer, nomEtablissement, commun }) {
    const actif = donnees && donnees.actif;
    if(actif?.blocked)return `<div class="carte"><h2>QR public bloqué</h2><p>Le lien est temporairement indisponible.</p>${peutGenerer?'<button type="button" data-cycle="rotate">Régénérer</button> <button type="button" data-cycle="unblock">Débloquer</button> <button type="button" data-cycle="delete">Supprimer</button>':''}</div>`;
    if (!actif || !actif.isActive) {
      const dejaRevoque = actif && !actif.isActive;
      return `<div class="carte">
        <h2>QR code public de l’établissement</h2>
        <p class="petit-texte" style="margin-top:6px">Ce QR ouvre ${commun?'la fiche':'le menu'} de ${echapper(nomEtablissement || 'votre établissement')}
          à vos clients, sans qu’ils aient besoin d’installer quoi que ce soit. Il ne contient aucune donnée privée :
          ni votre nom, ni votre téléphone — seulement l’adresse publique de la page.</p>
        ${dejaRevoque ? '<div class="message avertissement" style="margin-top:12px">Le précédent QR a été révoqué : '
          + `il ne fonctionne plus depuis le ${echapper(UI.dateCourte(actif.revoqueLe))}. Générez-en un nouveau pour vos clients.</div>` : ''}
        ${peutGenerer
          ? '<div style="margin-top:14px"><button class="bouton" type="button" id="generer-qr">Générer mon QR code public</button></div>'
          : '<div class="message info" style="margin-top:12px">Seul le marchand propriétaire de l’établissement peut générer ce QR code.</div>'}
      </div>`;
    }
    return `<div class="carte">
      <div style="display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start">
        <div id="qr-affiche" style="background:#f1f7f4;padding:16px;border-radius:14px;text-align:center;max-width:100%;min-width:0"></div>
        <div style="flex:1;min-width:min(100%,220px)">
          <h2 style="margin-top:0">Votre QR code public est actif</h2>
          <p class="petit-texte">Imprimez-le, posez-le sur le comptoir ou sur les tables : vos clients ouvrent ${commun?'la fiche':'le menu'}
            en le scannant.</p>
          <div class="champ" style="margin-top:10px">
            <label for="qr-url">Adresse publique</label>
            <input id="qr-url" type="text" readonly value="${echapper(actif.url)}">
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
            <button class="bouton" type="button" id="telecharger-qr">Télécharger l’affiche</button>
            <button class="bouton secondaire" type="button" id="imprimer-qr">Imprimer</button>
            <button class="bouton secondaire" type="button" id="copier-lien">Copier le lien</button>
            ${navigator.share ? '<button class="bouton secondaire" type="button" id="partager-qr">Partager</button>' : ''}
          </div>
          <div class="petit-texte" style="margin-top:12px">
            ${Number(actif.scans) || 0} scan(s) enregistré(s) · ${Number(actif.sessionsUniques) || 0} visiteur(s) unique(s)
            ${actif.creeLe ? ` · créé le ${echapper(UI.dateCourte(actif.creeLe))}` : ''}
          </div>
          <div style="margin-top:12px">
            ${peutGenerer?'<button class="bouton secondaire" type="button" data-cycle="rotate">Régénérer</button> <button class="bouton secondaire" type="button" data-cycle="block">Bloquer</button> <button class="bouton danger" type="button" data-cycle="delete">Supprimer</button>':''}
          </div>
        </div>
      </div>
    </div>`;
  }

  async function vue(conteneur, etat) {
    const id = etat.etablissement && etat.etablissement.id;
    if (!id) {
      conteneur.innerHTML = `<div class="carte">${UI.vide({ titre: 'Aucun établissement', texte: 'Aucun établissement n’est rattaché à ce compte.' })}</div>`;
      return;
    }
    conteneur.innerHTML = chargement('Vérification du QR code…');
    let donnees;
    try {
      donnees = await API.get(`/api/venues/${id}/qr-public`);
    } catch (erreur) {
      conteneur.innerHTML = `<div class="carte"><div class="message erreur">${echapper(erreur.message)}</div></div>`;
      return;
    }
    const peutGenerer = Boolean(etat.compte && etat.compte.peut && etat.compte.peut.qrPublic);
    const nom = (etat.etablissement && etat.etablissement.name) || '';

    const commun=etat.etablissement?.typeProfile==='common'&&etat.etablissement?.typeEnabled;
    const invitation=commun?'Scannez pour voir la fiche de l’établissement':'Scannez pour voir le menu et commander';
    function dessiner() {
      conteneur.innerHTML = etatCarte(donnees, { peutGenerer, nomEtablissement: nom, commun })
        + (commun?'':`<div class="carte" style="margin-top:16px">
             <h2 style="margin-top:0">À ne pas confondre</h2>
             <ul class="petit-texte" style="margin:8px 0 0 18px;line-height:1.7">
               <li><strong>QR public</strong> (celui ci-dessus) : l’affiche de votre établissement, pour vos clients.</li>
               <li><strong>QR de table</strong> : facultatif, il indique au personnel la table du client. Rubrique « Mes tables ».</li>
             </ul>
           </div>`);

      if(window.QrCollection){ const barre=document.createElement('div');barre.className='qr-collection-entry';barre.append(QrCollection.bouton(id));conteneur.prepend(barre); }
      const cible = conteneur.querySelector('#qr-affiche');
      if (cible && donnees.actif) {
        // Le QR est réellement dessiné (module QR) : ce n'est pas une image décorative.
        const image = `/api/venues/${id}/qr-public/image`;
        cible.innerHTML = `<img width="${TAILLE_AFFICHE}" style="display:block;margin:auto;max-width:100%;height:auto;background:white;border-radius:10px" alt="QR public de la boutique">
          <p role="status" class="petit-texte" data-qr-status>Chargement du QR…</p>
          <details hidden><summary style="cursor:pointer">Version de secours sans logo</summary>
          <img width="144" loading="lazy" style="display:block;margin:10px auto 0;max-width:100%;height:auto" src="${image}?mode=simple" alt="QR public sans logo"></details>`;
        const principal = cible.querySelector('img');
        const indication = cible.querySelector('[data-qr-status]');
        fetch(image, {cache:'no-store'}).then(async reponse => {
          if (!reponse.ok) throw new Error();
          const svg = await reponse.text();
          principal.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
          const avecLogo = reponse.headers.get('X-QR-Logo') === 'applied';
          const raison = reponse.headers.get('X-QR-Logo-Reason');
          cible.querySelector('details').hidden = !avecLogo;
          if (avecLogo) indication.textContent = 'QR avec le logo de votre établissement.';
          else if (raison === 'disabled' || raison === 'missing-logo') {
            indication.textContent = raison === 'disabled' ? 'Logo désactivé. ' : 'Aucun logo enregistré pour le QR. ';
            const lien = document.createElement('a'); lien.href = '#/etablissement'; lien.textContent = 'Vérifier le logo dans Ma fiche'; indication.append(lien);
          } else indication.textContent = raison === 'unreadable' ? 'Le QR avec ce logo n’a pas passé le contrôle de lecture. Le QR simple reste utilisable.' : 'QR simple affiché. Le logo n’a pas pu être appliqué.';
        }).catch(() => { indication.textContent = 'Impossible de charger l’aperçu du QR. Actualisez la page.'; });
      }
      conteneur.querySelector('#generer-qr')?.addEventListener('click', async (evenement) => {
        const bouton = evenement.currentTarget;
        bouton.disabled = true; bouton.textContent = 'Génération…';
        try {
          await API.post(`/api/venues/${id}/qr-public`, {});
          message('Votre QR code public est prêt.', 'succes');
          await vue(conteneur, etat);
        } catch (erreur) {
          message(erreur.message, 'erreur');
          bouton.disabled = false; bouton.textContent = 'Générer mon QR code public';
        }
      });

      conteneur.querySelector('#telecharger-qr')?.addEventListener('click', async () => {
        // L'affiche téléchargée contient le QR + le nom de l'établissement : elle est prête à poser.
        const response=await fetch(`/api/venues/${id}/qr-public/image?format=png`);
        if(!response.ok){message('Impossible de télécharger le QR.','erreur');return;}
        const octets=new Uint8Array(await response.arrayBuffer());
        let binaire=''; for (const octet of octets) binaire+=String.fromCharCode(octet);
        const qrPng=btoa(binaire);
        const html = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="980" viewBox="0 0 760 980">
  <rect width="760" height="980" fill="#ffffff"/>
  <text x="380" y="70" font-family="system-ui, Arial, sans-serif" font-size="34" font-weight="700"
        text-anchor="middle" fill="#111827">${echapper(nom)}</text>
  <text x="380" y="112" font-family="system-ui, Arial, sans-serif" font-size="20"
        text-anchor="middle" fill="#4b5563">${echapper(invitation)}</text>
  <image x="20" y="170" width="720" height="720" href="data:image/png;base64,${qrPng}"/>
  <text x="380" y="960" font-family="system-ui, Arial, sans-serif" font-size="14"
        text-anchor="middle" fill="#6b7280">${echapper(donnees.actif.url)}</text>
</svg>`;
        const blob = new Blob([html], { type: 'image/svg+xml' });
        const lien = document.createElement('a');
        lien.href = URL.createObjectURL(blob);
        lien.download = `qr-${(nom || 'etablissement').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`;
        document.body.appendChild(lien); lien.click(); lien.remove();
        setTimeout(() => URL.revokeObjectURL(lien.href), 4000);
        message('Affiche téléchargée. Vous pouvez l’imprimer chez un imprimeur ou sur une imprimante domestique.', 'succes');
      });

      conteneur.querySelector('#imprimer-qr')?.addEventListener('click', () => {
        // Impression directe : une fenêtre neuve, sans le reste de l'application.
        const fenetre = window.open('', '_blank');
        if (!fenetre) { message('Autorisez les fenêtres surgissantes pour imprimer.', 'avertissement'); return; }
        fenetre.document.write(`<!doctype html><title>QR — ${echapper(nom)}</title>
          <style>body{font-family:system-ui,Arial,sans-serif;text-align:center;padding:40px}
          h1{font-size:26px;margin:0 0 6px}p{color:#4b5563;margin:0 0 18px}svg{max-width:80vw;height:auto}
          code{font-size:12px;color:#6b7280;word-break:break-all}</style>
          <h1>${echapper(nom)}</h1><p>${echapper(invitation)}</p>
          <img style="max-width:80vw" src="/api/venues/${id}/qr-public/image" alt="QR public"><p><code>${echapper(donnees.actif.url)}</code></p>`);
        fenetre.document.close();
        fenetre.focus();
        const qrImprime = fenetre.document.querySelector('img');
        qrImprime.decode().then(() => fenetre.print()).catch(() => {
          fenetre.close(); message('Impossible de charger le QR pour l’impression. Réessayez.', 'erreur');
        });
      });

      conteneur.querySelector('#copier-lien')?.addEventListener('click', async () => {
        try { await copier(donnees.actif.url); message('Lien copié.', 'succes'); }
        catch (_) { message('Copie impossible sur cet appareil : sélectionnez l’adresse affichée.', 'avertissement'); }
      });

      conteneur.querySelector('#partager-qr')?.addEventListener('click', async () => {
        try {
          await navigator.share({ title: nom, text: `${commun?'Fiche':'Menu'} de ${nom}`, url: donnees.actif.url });
        } catch (_) { /* partage annulé : rien à signaler */ }
      });

      for(const b of conteneur.querySelectorAll('[data-cycle]'))b.onclick=async()=>{
        const action=b.dataset.cycle;if(!confirm(b.textContent+' ce QR public ?'))return;b.disabled=true;
        try{const u=`/api/venues/${id}/qr-public`;if(action==='rotate')await API.post(u,{rotate:true});else await API.patch(u,{action,qrId:donnees.actif.id});await vue(conteneur,etat);}catch(e){message(e.message,'erreur');b.disabled=false;}
      };
    }

    dessiner();
  }

  return { vue };
})();
