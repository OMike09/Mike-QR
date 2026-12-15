/* Petits utilitaires d'interface : échappement, formatage, messages, modales, images.
   Tout est écrit à la main : aucune bibliothèque externe, rien à charger sur le réseau. */

window.UI = (() => {
  'use strict';

  const echapper = (valeur) => String(valeur ?? '').replace(/[&<>"']/g, (caractere) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[caractere]));

  /** Montant en francs CFA : séparateur d'espace, jamais de décimales (le FCFA n'en a pas). */
  const fcfa = (montant) => `${new Intl.NumberFormat('fr-FR').format(Number(montant) || 0).replace(/\u202f|\u00a0/g, ' ')} FCFA`;

  const dateHeure = (valeur) => {
    if (!valeur) return '—';
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const dateCourte = (valeur) => {
    if (!valeur) return '—';
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  const STATUTS = {
    pending: { libelle: 'En attente de validation', classe: 'avertissement' },
    active: { libelle: 'Actif', classe: 'succes' },
    suspended: { libelle: 'Suspendu', classe: 'erreur' },
    refused: { libelle: 'Refusé', classe: 'erreur' },
    closed: { libelle: 'Fermé', classe: 'info' },
  };

  const TYPES_ETABLISSEMENT = { bar: 'Bar', maquis: 'Maquis', restaurant: 'Restaurant', hotel: 'Hôtellerie' };

  /** Message en haut de la zone de contenu. `type` : succes | erreur | info | avertissement. */
  function message(texte, type = 'info', { conteneur = null, duree = 0 } = {}) {
    const cible = conteneur || document.getElementById('messages');
    if (!cible) return null;
    const boite = document.createElement('div');
    boite.className = `message ${type}`;
    boite.setAttribute('role', type === 'erreur' ? 'alert' : 'status');
    boite.textContent = texte;
    cible.prepend(boite);
    if (duree) setTimeout(() => boite.remove(), duree);
    if (!duree) setTimeout(() => { boite.style.transition = 'opacity .4s'; boite.style.opacity = '0'; setTimeout(() => boite.remove(), 400); }, 6000);
    return boite;
  }

  function viderMessages() { const cible = document.getElementById('messages'); if (cible) cible.innerHTML = ''; }

  function chargement(texte = 'Chargement…') {
    return `<div class="chargement" role="status" aria-live="polite">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <circle cx="12" cy="12" r="9" opacity=".25"/><path d="M21 12a9 9 0 0 0-9-9"/></svg>${echapper(texte)}</div>`;
  }

  function vide({ titre, texte, action = '' }) {
    return `<div class="vide"><div class="illustration" aria-hidden="true">◻</div>
      <h3>${echapper(titre)}</h3><p>${echapper(texte)}</p>${action}</div>`;
  }

  /** Modale construite sur <dialog> : fermeture au clavier (Échap) et focus rendu à l'appelant. */
  function modale({ titre, corps, actions = [], taille = null, largeurMax = null, classe = '', auFermer = null, parent = null }) {
    // Par défaut, remplacer la modale précédente. Un sélecteur peut garder son formulaire parent ouvert.
    document.querySelectorAll('dialog[data-modale]').forEach((ancienne) => { if(ancienne!==parent)ancienne.close(); });
    const dialogue = document.createElement('dialog');
    dialogue.dataset.modale = 'oui';
    if (classe) dialogue.classList.add(classe);
    if (taille) dialogue.style.width = taille;
    if (largeurMax) dialogue.style.maxWidth = largeurMax;
    dialogue.setAttribute('aria-label', titre);
    dialogue.innerHTML = `
      <div class="entete"><h2>${echapper(titre)}</h2>
        <button class="fermer" type="button" data-fermer aria-label="Fermer">✕</button></div>
      <div class="corps">${corps}</div>
      <div class="pied">${actions.map((a) => `<button type="button" class="bouton ${a.classe || ''}" data-action="${echapper(a.cle)}">${echapper(a.libelle)}</button>`).join('')}</div>`;
    document.body.appendChild(dialogue);
    // Nettoyage garanti : quelle que soit la façon de fermer (bouton, Échap, code appelant),
    // la boîte est retirée du document. Une modale laissée en place finirait par masquer les
    // champs des boîtes suivantes et fausserait les identifiants de formulaire.
    let clos = false;
    const terminer = () => { if (clos) return; clos = true; if (dialogue.open) dialogue.close(); dialogue.remove(); if (auFermer) auFermer(); };
    const fermer = () => { dialogue.close(); terminer(); };
    dialogue.querySelector('[data-fermer]').addEventListener('click', fermer);
    dialogue.addEventListener('cancel', (evenement) => { evenement.preventDefault(); fermer(); });
    dialogue.addEventListener('close', terminer);
    actions.forEach((action) => {
      const bouton = dialogue.querySelector(`[data-action="${action.cle}"]`);
      if (bouton) bouton.addEventListener('click', async () => {
        if (!action.attendre) return action.auClic({ dialogue, fermer });
        if (bouton.disabled) return;
        bouton.disabled = true;
        bouton.setAttribute('aria-busy', 'true');
        const libelle = bouton.textContent;
        bouton.textContent = 'Enregistrement…';
        try { await action.auClic({ dialogue, fermer }); }
        finally { bouton.disabled = false; bouton.removeAttribute('aria-busy'); bouton.textContent = libelle; }
      });
    });
    dialogue.showModal();
    const premier = dialogue.querySelector('input, textarea, select, button.bouton');
    if (premier) premier.focus();
    return { dialogue, fermer };
  }

  /** Confirmation de déconnexion commune aux espaces Marchand et Équipe. */
  function confirmer({ titre, texte, libelle = 'Confirmer', danger = false }) {
    return new Promise((resoudre) => {
      let decision = null;
      modale({
        titre,
        classe: 'modale-confirmation',
        corps: `<p>${echapper(texte)}</p>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => {
            decision = false; fermer();
          } },
          { cle: 'confirmer', libelle, classe: danger ? 'danger' : '', auClic: ({ fermer }) => {
            decision = true; fermer();
          } },
        ],
        // Escape, la croix ou un clic sur Annuler : ne jamais déconnecter implicitement.
        auFermer: () => resoudre(decision === true),
      });
    });
  }

  /** Demande un motif (refus, archivage) : jamais de confirm() natif, toujours explicite. */
  function demanderMotif({ titre, texte, libelleConfirmation = 'Confirmer', obligatoire = true, danger = true }) {
    return new Promise((resoudre) => {
      let termine = false;
      const { fermer } = modale({
        titre,
        corps: `<p>${echapper(texte)}</p>
          <div class="champ"><label for="motif-saisi">Motif ${obligatoire ? '(obligatoire)' : '(facultatif)'}</label>
            <textarea id="motif-saisi" maxlength="300" placeholder="Ex. : demande du gérant, changement d’activité…"></textarea>
            <span class="erreur-champ" id="motif-erreur" hidden>Indiquez un motif d’au moins 4 caractères.</span></div>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer: f }) => { termine = true; f(); resoudre(null); } },
          { cle: 'valider', libelle: libelleConfirmation, classe: danger ? 'danger' : '', auClic: ({ dialogue, fermer: f }) => {
            const valeur = dialogue.querySelector('#motif-saisi').value.trim();
            if (obligatoire && valeur.length < 4) { dialogue.querySelector('#motif-erreur').hidden = false; return; }
            termine = true; f(); resoudre(valeur);
          } },
        ],
        auFermer: () => { if (!termine) resoudre(null); },
      });
      return fermer;
    });
  }

  /** Choix d'une image avec aperçu immédiat, compression et possibilité de la retirer. */
  function selecteurImage({ conteneur, urlActuelle = '', forme = 'carre', libelle = 'Choisir une photo', auChangement = () => {} }) {
    const identifiant = `img-${Math.random().toString(36).slice(2, 9)}`;
    conteneur.innerHTML = `
      <div class="zone-image">
        <div class="apercu-image ${forme === 'large' ? 'cover' : ''}" data-apercu>
          ${urlActuelle ? `<img src="${echapper(urlActuelle)}" alt="Image actuelle">` : '<span>Aucune image</span>'}
        </div>
        <div>
          <input type="file" id="${identifiant}" accept="image/png,image/jpeg,image/webp" hidden>
          <button type="button" class="bouton secondaire petit" data-choisir>${echapper(libelle)}</button>
          <button type="button" class="bouton discret petit" data-retirer ${urlActuelle ? '' : 'hidden'}>Retirer</button>
          <div class="petit-texte" style="margin-top:6px">PNG, JPEG ou WebP — 2 Mo maximum après réduction automatique.</div>
        </div>
      </div>`;
    const entree = conteneur.querySelector(`#${identifiant}`);
    const apercu = conteneur.querySelector('[data-apercu]');
    const boutonRetirer = conteneur.querySelector('[data-retirer]');
    const etat = { fichier: null, retirer: false };
    conteneur.querySelector('[data-choisir]').addEventListener('click', () => entree.click());
    entree.addEventListener('change', async () => {
      const fichier = entree.files && entree.files[0];
      if (!fichier || etat.chargement) return;
      etat.chargement = true;
      try {
        const dataUrl = /logo/i.test(libelle)&&window.VenueBranding ? await VenueBranding.image(fichier,'logo') : await API.compresser(fichier);
        etat.fichier = dataUrl; etat.retirer = false;
        apercu.innerHTML = `<img src="${dataUrl}" alt="Aperçu de la nouvelle image">`;
        boutonRetirer.hidden = false;
        auChangement(etat);
      } catch (erreur) {
        message(erreur.message, 'erreur');
      } finally { entree.value = ''; etat.chargement = false; }
    });
    boutonRetirer.addEventListener('click', () => {
      etat.fichier = null; etat.retirer = true;
      apercu.innerHTML = '<span>Aucune image</span>';
      boutonRetirer.hidden = true;
      auChangement(etat);
    });
    return etat;
  }

  function copier(texte) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(texte);
    return Promise.reject(new Error('Presse-papiers indisponible'));
  }

  return {
    echapper, fcfa, dateHeure, dateCourte, message, viderMessages, chargement, vide, modale, confirmer,
    demanderMotif, selecteurImage, copier, STATUTS, TYPES_ETABLISSEMENT,
  };
})();
