/* Commandes et équipe — code partagé par l'espace marchand (/espace/) et l'espace du personnel
   (/equipe/). Aucune donnée n'est inventée : tout vient des routes /api/venues/:id/...
   Les actions affichées sont filtrées par les permissions réellement accordées (renvoyées par
   le serveur), et le serveur les revérifie de toute façon. */

window.COMMANDES = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure } = UI;

  const CLASSES_STATUT = {
    pending: 'nouvelle', confirmed: 'acceptee', preparing: 'preparation',
    ready: 'prete', served: 'servie', completed: 'terminee', refused: 'refusee', cancelled: 'annulee',
  };
  const LIBELLES_PAIEMENT = {
    unpaid: 'Non encaissée', partial: 'Partiellement payée', paid: 'Payé(es)', refunded: 'Remboursée',
  };
  const LIBELLES_MOYEN = {
    cash: 'Espèces', mobile_money: 'Paiement mobile', card: 'Carte', transfer: 'Virement', other: 'Autre',
  };

  const heure = (valeur) => {
    if (!valeur) return '—';
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return '—';
    const aujourdhui = new Date();
    const memeJour = date.toDateString() === aujourdhui.toDateString();
    const h = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return memeJour ? h : `${date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} ${h}`;
  };

  const pastille = (commande) => `<span class="statut-commande ${CLASSES_STATUT[commande.status] || ''}">
    <span class="point" aria-hidden="true"></span>${echapper(commande.statut_libelle || commande.status)}</span>`;

  const pastillePaiement = (commande) => {
    const paye = commande.payment_status === 'paid';
    const partiel = commande.payment_status === 'partial';
    return `<span class="statut-paiement ${paye ? 'paye' : partiel ? 'partiel' : 'attente'}">
      ${echapper(LIBELLES_PAIEMENT[commande.payment_status] || commande.payment_status)}</span>`;
  };

  const articles = (commande, { actionsIndisponible = false } = {}) => (commande.articles || []).map((article) => `
    <li class="${article.indisponible ? 'indisponible' : ''}">
      <span class="quantite">${article.quantite}×</span>
      <span class="nom">${echapper(article.nom)}</span>
      ${article.note ? `<span class="note-article">« ${echapper(article.note)} »</span>` : ''}
      ${article.indisponible ? '<span class="etiquette indispo">indisponible signalé</span>'
    : (actionsIndisponible ? `<button class="bouton discret petit" type="button" data-indisponible="${echapper(article.id)}">Indisponible</button>` : '')}
      <span class="prix">${fcfa(article.total)}</span>
    </li>`).join('');

  /** Carte d'une commande à traiter. `peut` filtre les boutons ; le serveur revérifie. */
  /**
   * Actions d'une commande, selon SON parcours (figé à la création) :
   *   • direct   : Nouvelle → « OK, servi » → (paiement) → Clôturer
   *   • préparé  : Nouvelle → En préparation → Prête → Servie → (paiement) → Clôturer
   * Une commande antérieure à la phase 6.5 (mode inconnu) garde le parcours complet.
   * Le bouton « Clôturer » n'apparaît JAMAIS avant le paiement : le serveur le refuserait, et un
   * bouton qui échoue est un bouton mort.
   */
  function actionsSelonParcours(commande, peut) {
    const id = echapper(commande.id);
    const actions = [];
    const direct = commande.service_mode === 'direct';
    if (peut.details) actions.push(`<button class="bouton secondaire petit" type="button" data-action="details" data-id="${id}">Détails</button>`);
    if (commande.status === 'pending' && peut.accepter) {
      actions.push(direct
        ? `<button class="bouton petit" type="button" data-action="accepter" data-id="${id}">OK, servi</button>`
        : `<button class="bouton petit" type="button" data-action="accepter" data-id="${id}">Accepter</button>`);
    }
    if (commande.status === 'pending' && peut.refuser) {
      actions.push(`<button class="bouton danger petit" type="button" data-action="refuser" data-id="${id}">Refuser</button>`);
    }
    if (commande.status === 'confirmed' && peut.avancer && !direct) {
      actions.push(`<button class="bouton petit" type="button" data-action="preparer" data-id="${id}">En préparation</button>`);
    }
    if (commande.status === 'preparing' && peut.avancer) {
      actions.push(`<button class="bouton petit" type="button" data-action="prete" data-id="${id}">Prête</button>`);
    }
    if (commande.status === 'ready' && peut.avancer) {
      actions.push(`<button class="bouton petit" type="button" data-action="servie" data-id="${id}">Servie / remise</button>`);
    }
    // Parcours direct : la commande est servie dès l'acceptation. Le paiement reste à faire.
    if (commande.status === 'served' && peut.avancer && commande.payment_status === 'paid') {
      actions.push(`<button class="bouton secondaire petit" type="button" data-action="terminee" data-id="${id}">Clôturer</button>`);
    }
    return { actions, direct };
  }

  function carte(commande, peut, { compacte = false } = {}) {
    const id = echapper(commande.id);
    const { actions, direct } = actionsSelonParcours(commande, peut);
    const enAttente = (commande.paiements || []).filter((p) => p.status === 'pending');
    if (peut.confirmer && enAttente.length) {
      // Un paiement existe déjà mais n'est pas confirmé : on le confirme, on n'en écrit pas un second.
      actions.push(`<button class="bouton petit" type="button" data-action="paiement" data-id="${id}" data-paiement="${echapper(enAttente[0].id)}">Confirmer le paiement</button>`);
    } else if (peut.encaisser && commande.payment_status !== 'paid' && !['refused', 'cancelled'].includes(commande.status)) {
      actions.push(`<button class="bouton secondaire petit" type="button" data-action="payer" data-id="${id}">Encaisser</button>`);
    }
    if (peut.annuler && !['refused', 'cancelled', 'completed', 'served'].includes(commande.status)) {
      actions.push(`<button class="bouton discret petit" type="button" data-action="annuler" data-id="${id}">Annuler</button>`);
    }

    return `
    <article class="carte-commande statut-${CLASSES_STATUT[commande.status] || ''}" data-commande="${id}">
      <header class="entete-commande">
        <div>
          <div class="numero">${echapper(commande.reference_affichee || commande.reference)}</div>
          <div class="sous">${commande.table_number !== null && commande.table_number !== undefined
    ? `TABLE ${String(commande.table_number).padStart(2, '0')}${commande.table_label && commande.table_label !== `TABLE ${String(commande.table_number).padStart(2, '0')}` ? ` · ${echapper(commande.table_label)}` : ''}`
    : 'Sans table'} · ${heure(commande.created_at)}</div>
        </div>
        <div class="pastilles">${pastille(commande)}${pastillePaiement(commande)}
          ${commande.service_mode ? `<span class="etiquette" title="${direct ? 'Boisson : servi tout de suite' : 'Plat : à préparer'}">${
            direct ? 'Service direct' : 'Préparation'}</span>` : ''}</div>
      </header>
      <div class="client-ligne">
        <strong>${echapper(commande.customer_name || 'Client non communiqué')}</strong>
        ${commande.customer_phone ? `<span class="petit-texte">${echapper(commande.customer_phone)}</span>` : ''}
      </div>
      <ul class="articles-commande">${articles(commande, { actionsIndisponible: peut.signaler
        && ['confirmed', 'preparing'].includes(commande.status) })}</ul>
      ${commande.customer_note ? `<p class="observation"><strong>Observation :</strong> ${echapper(commande.customer_note)}</p>` : ''}
      ${Number(commande.produits_indisponibles) > 0 ? `<p class="observation avertissement">${commande.produits_indisponibles} produit(s) signalé(s) indisponible(s) : le total a été recalculé.</p>` : ''}
      <div class="pied-commande">
        <span class="total">${fcfa(commande.total_xof)}</span>
        ${compacte ? '' : `<span class="petit-texte">${echapper(commande.acceptee_par ? `Acceptée par ${commande.acceptee_par.nom}` : '')}</span>`}
      </div>
      <div class="actions-commande">${actions.join('') || '<span class="petit-texte">Aucune action disponible pour votre compte.</span>'}</div>
    </article>`;
  }

  /** Carte d'une commande validée ET payée : les faits affichés viennent tous de la base. */
  function cartePayee(commande) {
    const paiements = (commande.paiements || []).filter((p) => p.status === 'confirmed');
    return `
    <article class="carte-commande payee" data-commande="${echapper(commande.id)}">
      <header class="entete-commande">
        <div>
          <div class="numero">${echapper(commande.reference_affichee || commande.reference)}</div>
          <div class="sous">${commande.table_number !== null ? `TABLE ${echapper(String(commande.table_number).padStart(2, '0'))}` : 'Sans table'} · ${dateHeure(commande.served_at || commande.created_at)}</div>
        </div>
        <div class="pastilles"><span class="statut-commande servie"><span class="point"></span>${echapper(commande.statut_libelle)}</span>
          <span class="statut-paiement paye">Payé(es)</span></div>
      </header>
      <div class="client-ligne"><strong>${echapper(commande.customer_name || 'Client non communiqué')}</strong></div>
      <ul class="articles-commande">${articles(commande)}</ul>
      <div class="detail-paiement">
        <div><span>Montant payé</span><strong>${fcfa(commande.montant_paye || commande.total_xof)}</strong></div>
        <div><span>Moyen de paiement</span><strong>${echapper(paiements.map((p) => LIBELLES_MOYEN[p.method] || p.method).join(', ') || '—')}</strong></div>
        <div><span>Validée par</span><strong>${echapper(commande.validee_par || '—')}</strong></div>
        <div><span>Paiement confirmé par</span><strong>${echapper(paiements.map((p) => p.confirme_par || '—').join(', '))}</strong></div>
        ${paiements.some((p) => p.reference) ? `<div><span>Référence</span><strong>${echapper(paiements.map((p) => p.reference).filter(Boolean).join(', '))}</strong></div>` : ''}
      </div>
    </article>`;
  }

  // ------------------------------------------------------------------ notifications temps réel
  /**
   * Suivi des nouvelles commandes : flux Server-Sent Events (aucune actualisation nécessaire),
   * avec reprise au curseur après une coupure, sondage de secours si le flux n'est pas disponible,
   * et alerte sonore activable. Évite les doublons : une commande déjà annoncée n'est jamais
   * annoncée deux fois.
   */
  function notifications({ venueId, surNouvelle, surCompteurs, surEtat }) {
    const cle = `md-notifs-${venueId}`;
    let dernier = new Date(Date.now() - 5000);
    let vues = new Set();
    let source = null;
    let son = localStorage.getItem(`${cle}-son`) !== 'non';
    let poll = null;

    const contexteAudio = () => {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!window.__mdAudio) window.__mdAudio = new AudioCtx();
      return window.__mdAudio;
    };
    function bip() {
      if (!son) return;
      try {
        const ctx = contexteAudio();
        if (!ctx) return;
        const oscillateur = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillateur.type = 'sine';
        oscillateur.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
        oscillateur.connect(gain).connect(ctx.destination);
        oscillateur.start();
        oscillateur.stop(ctx.currentTime + 0.36);
      } catch (_) { /* le son est un confort, jamais une condition de fonctionnement */ }
    }

    function traiter(donnees, { silencieux = false } = {}) {
      const nouvelles = (donnees.commandes || []).filter((c) => {
        if (vues.has(c.order_id)) return false;
        vues.add(c.order_id);
        return true;
      });
      if (donnees.compteurs) surCompteurs(donnees.compteurs);
      if (nouvelles.length && !silencieux) {
        bip();
        surNouvelle(nouvelles);
      } else if (nouvelles.length) {
        surNouvelle(nouvelles, { silencieux: true });
      }
    }

    async function rattraper() {
      try {
        const donnees = await API.get(`/api/venues/${venueId}/orders/nouvelles?since=${encodeURIComponent(dernier.toISOString())}`);
        // Le flux d'annonces sert de curseur : on demande les annonces manquées.
        const manquees = await API.get(`/api/venues/${venueId}/orders/compteurs`);
        surCompteurs(manquees);
        if (donnees && donnees.commandes) surNouvelle(donnees.commandes, { silencieux: true, rattrapage: true });
      } catch (_) { /* réseau encore absent : on réessaiera */ }
    }

    function demarrerFlux() {
      if (source || !window.EventSource) return;
      try {
        source = new EventSource(`/api/venues/${venueId}/events?since=${encodeURIComponent(dernier.toISOString())}`);
      } catch (_) { source = null; return; }
      source.addEventListener('commande', (evenement) => {
        try {
          const donnees = JSON.parse(evenement.data);
          const reference = donnees.commandes?.[donnees.commandes.length - 1]?.created_at;
          if (reference) dernier = new Date(reference);
          traiter(donnees);
        } catch (_) { /* trame illisible : ignorée, le flux suivant rattrapera */ }
      });
      source.addEventListener('ferme', () => { source?.close(); source = null; });
      source.onerror = () => {
        source?.close(); source = null;
        surEtat(navigator.onLine ? 'reconnexion' : 'hors-ligne');
        // Reprise automatique : le prochain battement de 5 s retente, avec le curseur à jour.
      };
    }

    function demarrerSondage() {
      if (poll) return;
      poll = setInterval(async () => {
        if (document.hidden || !navigator.onLine || source) return;
        try {
          const donnees = await API.get(`/api/venues/${venueId}/orders/nouvelles`);
          surCompteurs(donnees.compteurs);
        } catch (_) { /* ignoré : nouvelle tentative au tour suivant */ }
      }, 20000);
    }

    function demarrer() {
      demarrerFlux();
      demarrerSondage();
      window.addEventListener('online', () => { surEtat('en-ligne'); demarrerFlux(); rattraper(); });
      window.addEventListener('offline', () => surEtat('hors-ligne'));
    }
    function arreter() { source?.close(); source = null; if (poll) clearInterval(poll); poll = null; }
    function reglerSon(actif) { son = actif; localStorage.setItem(`${cle}-son`, actif ? 'oui' : 'non'); }
    const sonActif = () => son;
    /** Test et interface : permet de déclencher l'alerte à la demande. */
    const essayerSon = () => bip();

    return { demarrer, arreter, reglerSon, sonActif, essayerSon, traiter };
  }

  return { carte, cartePayee, pastille, pastillePaiement, articles, notifications,
    CLASSES_STATUT, LIBELLES_PAIEMENT, LIBELLES_MOYEN, heure };
})();
