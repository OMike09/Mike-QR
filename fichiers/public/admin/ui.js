/* Briques d'interface réutilisables : échappement, tableaux, états, confirmations, formulaires.
   Tout élément produit à partir d'une donnée serveur passe par `echapper()` : aucune donnée
   n'est interprétée comme du HTML (protection XSS). */

window.UI = (() => {
  'use strict';

  const echapper = (valeur) => String(valeur ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const argent = (montant) => `${Number(montant || 0).toLocaleString('fr-FR')} F CFA`;
  const dateHeure = (valeur) => (valeur ? new Date(valeur).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const dateJour = (valeur) => (valeur ? new Date(valeur).toLocaleDateString('fr-FR') : '—');

  const ETATS = {
    active: ['Actif', 'actif'], pending: ['En attente', 'attente'], refused: ['Refusé', 'refuse'],
    suspended: ['Suspendu', 'suspendu'], archived: ['Archivé', 'archive'], blocked: ['Bloqué', 'refuse'],
    // « activated » = validé par l'administration ET QR d'activation utilisé par le marchand.
    activated: ['Activé', 'actif'], used: ['Utilisé', 'actif'], revoked: ['Révoqué', 'refuse'],
    pending_activation: ['En attente d’activation', 'attente'],
    published: ['Publiée', 'actif'], draft: ['Brouillon', 'attente'], expired: ['Expirée', 'refuse'],
    open: ['Ouverte', 'attente'], paid: ['Payée', 'actif'], unpaid: ['Non payée', 'suspendu'],
    partial: ['Partielle', 'info'], confirmed: ['Confirmée', 'actif'], cancelled: ['Annulée', 'refuse'],
  };
  const etat = (code, libelleForce) => {
    const [texte, classe] = ETATS[code] || [code || '—', 'info'];
    return `<span class="etat ${classe}">${echapper(libelleForce || texte)}</span>`;
  };

  const vide = (texte) => `<p class="vide">${echapper(texte)}</p>`;

  /** Tableau : colonnes = [{ titre, cle, rendu?, classe? }]. `rendu(ligne)` renvoie du HTML déjà échappé. */
  function tableau(colonnes, lignes, { messageVide = 'Aucun élément.', cliquable = null } = {}) {
    if (!lignes || !lignes.length) return vide(messageVide);
    const entetes = colonnes.map((c) => `<th class="${c.classe || ''}">${echapper(c.titre)}</th>`).join('');
    const corps = lignes.map((ligne, index) => {
      const cellules = colonnes.map((c) => {
        const valeur = c.rendu ? c.rendu(ligne) : echapper(ligne[c.cle]);
        return `<td class="${c.classe || ''}">${valeur}</td>`;
      }).join('');
      const attr = cliquable ? ` class="ligne-cliquable" data-index="${index}"` : '';
      return `<tr${attr}>${cellules}</tr>`;
    }).join('');
    return `<div class="tableau-enveloppe"><table class="tableau"><thead><tr>${entetes}</tr></thead><tbody>${corps}</tbody></table></div>`;
  }

  /** Après affichage d'un tableau cliquable, branche les clics sur la ligne entière. */
  function lignesCliquables(conteneur, lignes, action) {
    conteneur.querySelectorAll('tr.ligne-cliquable').forEach((tr) => {
      tr.addEventListener('click', (evenement) => {
        if (evenement.target.closest('button, a, input, select')) return;   // les boutons gardent leur rôle
        action(lignes[Number(tr.dataset.index)]);
      });
    });
  }

  const message = (zone, texte, type = 'erreur') => {
    if (!zone) return;
    zone.textContent = texte;
    zone.className = `message visible ${type}`;
  };
  const effacerMessage = (zone) => { if (zone) { zone.textContent = ''; zone.className = 'message'; } };

  /**
   * Confirmation d'action sensible : texte explicite, motif obligatoire si demandé.
   * La promesse ne se résout qu'après une décision de l'utilisateur.
   */
  function confirmer({ titre, texte, libelle = 'Confirmer', motif = false, danger = true }) {
    const boite = document.getElementById('modale-confirmation');
    document.getElementById('titre-confirmation').textContent = titre;
    document.getElementById('texte-confirmation').textContent = texte;
    const champMotif = document.getElementById('champ-motif');
    const zoneMotif = document.getElementById('motif');
    const zoneMessage = document.getElementById('message-confirmation');
    const boutonValider = document.getElementById('valider-confirmation');
    const boutonAnnuler = document.getElementById('annuler-confirmation');
    champMotif.hidden = !motif;
    zoneMotif.value = '';
    effacerMessage(zoneMessage);
    boutonValider.textContent = libelle;
    boutonValider.className = danger ? 'danger' : 'principal';
    document.body.classList.add('modale-ouverte');
    boite.showModal();
    setTimeout(() => (motif ? zoneMotif : boutonValider).focus(), 50);

    return new Promise((resolve) => {
      const terminer = (resultat) => {
        boite.close();
        document.body.classList.remove('modale-ouverte');
        boutonValider.onclick = null; boutonAnnuler.onclick = null;
        resolve(resultat);
      };
      boutonAnnuler.onclick = () => terminer(null);
      boutonValider.onclick = () => {
        if (motif && zoneMotif.value.trim().length < 4) {
          message(zoneMessage, 'Un motif est obligatoire (4 caractères minimum).');
          zoneMotif.focus();
          return;
        }
        terminer({ motif: zoneMotif.value.trim() });
      };
      boite.addEventListener('close', () => { document.body.classList.remove('modale-ouverte'); resolve(null); }, { once: true });
    });
  }

  /** Champ mot de passe avec bouton Afficher / Masquer (même comportement que la connexion). */
  function champMotDePasse({ id, label, aide = '', autocomplete = 'new-password' }) {
    return `
      <label class="champ">
        <span>${echapper(label)}</span>
        <div class="champ-mdp">
          <input id="${id}" type="password" autocomplete="${autocomplete}" ${aide ? `aria-describedby="${id}-aide"` : ''}>
          <button type="button" class="bouton-oeil" data-cible="${id}" aria-pressed="false">Afficher</button>
        </div>
        ${aide ? `<small id="${id}-aide">${echapper(aide)}</small>` : ''}
      </label>`;
  }

  function brancherOeils(racine = document) {
    racine.querySelectorAll('.bouton-oeil:not([data-branche])').forEach((bouton) => {
      bouton.dataset.branche = '1';
      bouton.addEventListener('click', () => {
        const champ = document.getElementById(bouton.dataset.cible);
        if (!champ) return;
        const visible = champ.type === 'text';
        champ.type = visible ? 'password' : 'text';
        bouton.textContent = visible ? 'Afficher' : 'Masquer';
        bouton.setAttribute('aria-pressed', String(!visible));
        champ.focus();
      });
    });
  }

  /** Mini histogramme en barres, sans bibliothèque : deux séries maximum. */
  function graphique(serie, clePrimaire, cleSecondaire) {
    const maximum = Math.max(1, ...serie.map((point) => Math.max(point[clePrimaire] || 0, point[cleSecondaire] || 0)));
    return `<div class="mini-graphique">${serie.map((point) => `
      <div class="colonne" title="${echapper(dateJour(point.jour))} — ${point[clePrimaire] || 0} commande(s), ${point[cleSecondaire] || 0} scan(s) du jour">
        <div class="barre ${point[clePrimaire] ? '' : 'vide'}" style="height:${Math.round(((point[clePrimaire] || 0) / maximum) * 82)}px"></div>
        ${cleSecondaire ? `<div class="barre bleu ${point[cleSecondaire] ? '' : 'vide'}" style="height:${Math.round(((point[cleSecondaire] || 0) / maximum) * 82)}px"></div>` : ''}
        <span>${echapper(dateJour(point.jour).slice(0, 5))}</span>
      </div>`).join('')}</div>`;
  }

  return { echapper, argent, dateHeure, dateJour, etat, tableau, lignesCliquables, message, effacerMessage,
    confirmer, champMotDePasse, brancherOeils, graphique, vide };
})();
