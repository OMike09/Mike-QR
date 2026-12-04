/* Rubrique « Mes tables » de l'espace marchand.
   Objectif : lisible en un coup d'œil, utilisable au pouce.
     • une carte par table : TABLE 2 · Statut · QR actif · actions ;
     • le statut vient du serveur (occupée = une commande a été enregistrée, jamais un scan) ;
     • libérer une table demande confirmation, avertit s'il reste une dette, et ne supprime rien ;
     • le QR ne contient jamais le numéro de table : uniquement un code opaque servi par le serveur.
   Aucune donnée n'est inventée : tout ce qui s'affiche vient de /api/venues/:id/... */

window.TABLES = (() => {
  'use strict';

  const { echapper, fcfa, dateHeure, message, chargement, vide, modale, demanderMotif, copier } = UI;
  let etatLocal = { venueId: null, tables: [], stats: null, mesTables: false };

  const STATUT_TABLE = {
    disponible: { libelle: 'Disponible', classe: 'disponible', couleur: '#12805c' },
    occupee: { libelle: 'Occupée', classe: 'occupee', couleur: '#b3261e' },
    desactivee: { libelle: 'Désactivée', classe: 'desactivee', couleur: '#6b7280' },
  };

  const base = (venueId) => `/api/venues/${venueId}`;
  const nomTable = (table) => table?.label || `TABLE ${table?.number ? String(table.number).padStart(2, '0') : ''}`.trim();

  /**
   * Droits effectifs du compte connecté, lus sur le serveur (jamais devinés).
   * Un serveur n'a pas le droit de créer, modifier ou imprimer des tables : l'écran ne doit donc
   * pas lui proposer ces boutons, même si le serveur les refuserait de toute façon.
   */
  async function droits() {
    const permis = (window.APP && APP.etat.compte && APP.etat.compte.peut) || null;
    if (permis) return permis;
    const etat = await API.get('/api/equipe/etat', { silencieux: true });
    return etat.peut || {};
  }

  // ---------------------------------------------------------------- lecture
  async function charger(venueId, mine = etatLocal.mesTables) {
    etatLocal.venueId = venueId;
    const tables = await API.get(`${base(venueId)}/tables${mine ? '?mine=1' : ''}`);
    etatLocal.tables = tables;
    return tables;
  }

  async function chargerStats(venueId) {
    try {
      etatLocal.stats = await API.get(`${base(venueId)}/qr-stats`);
    } catch (_) { etatLocal.stats = null; } // les stats ne bloquent jamais la rubrique
    return etatLocal.stats;
  }

  async function qrDeTable(venueId, tableId) {
    const qrs = await API.get(`${base(venueId)}/qr-codes`);
    return (qrs || []).find((qr) => qr.service_point_id === tableId && qr.is_active) || null;
  }

  // ---------------------------------------------------------------- rendu
  function urlImageQr(venueId, tableId, taille = 480, format = 'png') {
    return `${base(venueId)}/tables/${tableId}/qr-image?format=${format}&taille=${taille}`;
  }

  function carteTable(table, venueId, permis = {}) {
    const statut = STATUT_TABLE[table.statut] || STATUT_TABLE.disponible;
    const qrActif = Boolean(table.public_code && table.qr_active);
    const peutGerer = Boolean(permis.gererTables);
    const peutQr = Boolean(permis.qr);
    const attribution = table.assigned_user_name
      ? `<p class="attribution-table"><strong>Serveur :</strong> ${echapper(table.assigned_user_name)}${table.assigned_role ? ` · ${table.assigned_role === 'waitress' ? 'Serveuse' : 'Serveur'}` : ''}</p>`
      : '<p class="attribution-table attribution-table--vide">Aucun serveur attribué</p>';
    const detailOccupation = table.statut === 'occupee'
      ? `<dl class="detail-table">
           <div><dt>Client</dt><dd>${table.customer_name ? echapper(table.customer_name) : 'Non communiqué'}</dd></div>
           <div><dt>Commande</dt><dd>${table.commande_reference ? echapper(table.commande_reference) : '—'}</dd></div>
           <div><dt>Début</dt><dd>${dateHeure(table.opened_at)}</dd></div>
           <div><dt>Montant</dt><dd>${fcfa(table.montant_actif)}</dd></div>
           <div><dt>Paiement</dt><dd>${libellePaiement(table.payment_status)}</dd></div>
           <div><dt>Commandes actives</dt><dd>${Number(table.commandes_actives) || 0}</dd></div>
         </dl>
         ${Number(table.reste_du) > 0
    ? `<div class="message avertissement" style="margin:10px 0 0">Reste à payer sur cette table : <strong>${fcfa(table.reste_du)}</strong>. Libérer la table ne supprime ni la dette ni l’historique.</div>`
    : ''}`
      : '';

    return `
      <article class="carte-table statut-${statut.classe}" data-table="${echapper(table.id)}">
        <header class="entete-table">
          <div>
            <div class="numero">${echapper(nomTable(table))}</div>
            <div class="sous-titre">TABLE ${echapper(String(table.number).padStart(2, '0'))}${table.seats ? ` · ${table.seats} places` : ''}${table.zone ? ` · ${echapper(table.zone)}` : ''}</div>
          </div>
          <div class="pastille-statut ${statut.classe}" data-statut="${echapper(table.statut)}">
            <span class="point" aria-hidden="true"></span>${echapper(statut.libelle)}
          </div>
        </header>
        ${attribution}
        ${detailOccupation}
        <div class="ligne-qr">
          ${qrActif && peutQr
    ? `<img class="vignette-qr" src="${urlImageQr(venueId, table.id, 240, 'png')}" alt="Aperçu du QR de ${echapper(nomTable(table))}" width="48" height="48" loading="lazy" data-masquer-si-erreur>`
    // Sans droit sur les QR, on n'affiche AUCUN cadre : un carré hachuré vide laissait croire à une
    // image en panne. Le texte à côté dit déjà qui gère le QR.
    : ''}
          <span class="etat-qr">${!qrActif ? 'Aucun QR généré'
    : (peutQr
      ? `QR actif${table.last_scan_at ? ` · dernier scan ${dateHeure(table.last_scan_at)}` : ' · pas encore scanné'}`
      : 'QR actif — géré par le responsable de l’établissement')}</span>
        </div>
        <div class="actions-table">
          ${table.statut === 'occupee'
    ? `<button class="bouton principale-libre" type="button" data-action="liberer">RENDRE DISPONIBLE</button>`
    : table.statut === 'disponible'
      ? `<button class="bouton secondaire petit" type="button" data-action="occuper">Marquer occupée</button>`
      : ''}
          ${peutQr ? `<button class="bouton secondaire petit" type="button" data-action="qr">${qrActif ? 'Voir le QR' : 'Générer le QR'}</button>` : ''}
          ${(permis.attribuerTables || permis.stats || peutGerer) ? `<details class="menu-plus">
            <summary class="bouton discret petit" aria-label="Autres actions pour ${echapper(nomTable(table))}">Plus ▾</summary>
            <div class="menu-plus-liste">
              ${permis.attribuerTables ? `<button type="button" data-action="assigner">${table.assigned_user_id ? 'Changer le serveur' : 'Attribuer un serveur'}</button>
              <button type="button" data-action="historique-attributions">Historique des affectations</button>` : ''}
              ${permis.stats ? '<button type="button" data-action="stats">Statistiques de scans</button>' : ''}
              ${peutGerer ? `<button type="button" data-action="modifier">Modifier la table</button>
              <button type="button" data-action="basculer">${table.is_active ? 'Désactiver' : 'Réactiver'}</button>
              <button type="button" data-action="archiver" class="danger-texte">Archiver</button>` : ''}
            </div>
          </details>` : ''}
        </div>
      </article>`;
  }

  function libellePaiement(code) {
    return ({ unpaid: 'Non payée', partial: 'Partiellement payée', paid: 'Payée', refunded: 'Remboursée' })[code]
      || (code ? echapper(code) : '—');
  }

  function resume(tables) {
    const compter = (statut) => tables.filter((table) => table.statut === statut).length;
    return `<div class="resume-tables">
      <div class="resume-item disponible"><strong>${compter('disponible')}</strong><span>disponible(s)</span></div>
      <div class="resume-item occupee"><strong>${compter('occupee')}</strong><span>occupée(s)</span></div>
      <div class="resume-item desactivee"><strong>${compter('desactivee')}</strong><span>désactivée(s)</span></div>
      <div class="resume-item"><strong>${tables.length}</strong><span>au total</span></div>
    </div>`;
  }

  function barreOutils(tables, venueId, permis = {}) {
    const actions = [];
    actions.push(`<button class="bouton discret" type="button" id="filtrer-mes-tables">${etatLocal.mesTables ? 'Afficher toutes les tables' : 'Mes Tables'}</button>`);
    actions.push(`<button class="bouton discret" type="button" id="filtrer-non-attribuees">${etatLocal.nonAttribuees ? 'Toutes les tables' : 'Tables Non Attribuées'}</button>`);
    if (permis.attribuerTables) {
      actions.push('<button class="bouton secondaire" type="button" id="attribuer-lot">Attribution Multi-Tables</button>');
      actions.push('<button class="bouton discret" type="button" id="historique-lot">Historique des Affectations</button>');
    }
    if (permis.gererTables) actions.push('<button class="bouton" type="button" id="ajouter-table">+ Ajouter une table</button>');
    if (permis.qr) {
      actions.push(`<a class="bouton secondaire" href="${base(venueId)}/qr-planche.pdf" target="_blank" rel="noopener"
         ${tables.some((table) => table.public_code) ? '' : 'aria-disabled="true" data-sans-qr="1"'}>Imprimer tous les QR (PDF)</a>`);
    }
    if (permis.stats) actions.push('<a class="bouton discret" href="#/tables-stats">Statistiques de scans</a>');
    return `<div class="barre-outils">${actions.join('')}</div>`;
  }

  // ---------------------------------------------------------------- actions
  async function recharger(conteneur) {
    const tables = await charger(etatLocal.venueId);
    afficherListe(conteneur, tables, await droits());
  }

  function afficherListe(conteneur, tables, permis = {}) {
    const venueId = etatLocal.venueId;
    const zone = conteneur.querySelector('#liste-tables');
    if (!zone) return;
    zone.innerHTML = tables.length
      ? tables.map((table) => carteTable(table, venueId, permis)).join('')
      : vide({
        titre: etatLocal.mesTables ? 'Aucune table ne vous est attribuée' : 'Aucune table pour le moment',
        texte: etatLocal.mesTables
          ? 'Demandez au responsable de l’établissement de vous attribuer une table.'
          : 'Créez votre première table : un QR code lui sera associé pour que vos clients accèdent au menu.',
        action: permis.gererTables ? '<button class="bouton" type="button" id="ajouter-table-vide">+ Ajouter une table</button>' : '',
      });
    const resumeZone = conteneur.querySelector('#resume-tables');
    if (resumeZone) resumeZone.innerHTML = resume(tables);
    // Vignette de QR indisponible : on la masque sans attribut inline (la CSP l'interdit et le
    // navigateur le signale). Un écouteur en capture suffit, il fonctionne aussi sur les images
    // déjà présentes dans le DOM.
    if (!zone.dataset.erreurEcoutee) {
      zone.addEventListener('error', (evenement) => {
        const image = evenement.target;
        if (image && image.matches?.('img[data-masquer-si-erreur]')) image.hidden = true;
      }, true);
      zone.dataset.erreurEcoutee = '1';
    }
    brancherActions(conteneur, tables);
  }

  function brancherActions(conteneur, tables) {
    const venueId = etatLocal.venueId;
    conteneur.querySelectorAll('[data-table]').forEach((carte) => {
      const table = tables.find((ligne) => ligne.id === carte.dataset.table);
      if (!table) return;
      const action = async (nom) => {
        if (nom === 'liberer') return liberer(table, conteneur);
        if (nom === 'occuper') return occuper(table, conteneur);
        if (nom === 'qr') return ouvrirQr(table, conteneur);
        if (nom === 'stats') return ouvrirStatsTable(table);
        if (nom === 'assigner') return assigner(table, conteneur);
        if (nom === 'historique-attributions') return historiqueAttributions(table);
        if (nom === 'modifier') return modifier(table, conteneur);
        if (nom === 'basculer') return basculer(table, conteneur);
        if (nom === 'archiver') return archiver(table, conteneur);
        return null;
      };
      carte.querySelectorAll('[data-action]').forEach((bouton) => {
        bouton.addEventListener('click', async () => {
          carte.querySelectorAll('details.menu-plus[open]').forEach((d) => { d.open = false; });
          const tous = carte.querySelectorAll('button');
          tous.forEach((b) => { b.disabled = true; });
          try { await action(bouton.dataset.action); } catch (erreur) {
            if (erreur.code !== 'SESSION') message(erreur.message, 'erreur');
          } finally { tous.forEach((b) => { b.disabled = false; }); }
          // Un seul menu ouvert à la fois : sinon deux listes se chevauchent.
          conteneur.querySelectorAll('details.menu-plus[open]').forEach((d) => { if (!carte.contains(d)) d.open = false; });
        });
      });
    });
  }

  async function assigner(table, conteneur) {
    const { serveurs = [] } = await API.get(`${base(etatLocal.venueId)}/table-assignments/options`);
    if (!serveurs.length) {
      message('Aucun serveur actif n’est disponible dans cet établissement. Ajoutez ou réactivez un serveur avant l’attribution.', 'info');
      return;
    }
    const options = serveurs.map((s) => `<option value="${echapper(s.id)}" ${String(s.id) === String(table.assigned_user_id) ? 'selected' : ''}>${echapper(s.display_name)}${s.employee_code ? ` · ${echapper(s.employee_code)}` : ''}</option>`).join('');
    const actions = [
      { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
      ...(table.assigned_user_id ? [{ cle: 'retirer', libelle: 'Retirer l’attribution', classe: 'danger', auClic: async ({ fermer }) => {
        try {
          await API.del(`${base(etatLocal.venueId)}/tables/${table.id}/assignment`, { note: 'Retirée depuis Mes tables' });
          fermer(); message(`Attribution retirée de ${nomTable(table)}.`, 'succes'); await recharger(conteneur);
        } catch (erreur) { message(erreur.message, 'erreur'); }
      } }] : []),
      { cle: 'enregistrer', libelle: 'Enregistrer l’attribution', auClic: async ({ dialogue, fermer }) => {
        const userId = dialogue.querySelector('#serveur-attribue').value;
        if (!userId) { dialogue.querySelector('#erreur-attribution').textContent = 'Choisissez un serveur.'; return; }
        try {
          await API.put(`${base(etatLocal.venueId)}/tables/${table.id}/assignment`, {
            userId, note: dialogue.querySelector('#note-attribution').value,
          });
          fermer(); message(`${nomTable(table)} attribuée à ${dialogue.querySelector('#serveur-attribue').selectedOptions[0].textContent}.`, 'succes');
          await recharger(conteneur);
        } catch (erreur) { dialogue.querySelector('#erreur-attribution').textContent = erreur.message; }
      } },
    ];
    modale({
      titre: `Attribuer ${nomTable(table)}`,
      corps: `<p>Une table ne peut avoir qu’un serveur responsable actif à la fois. Les attributions précédentes restent dans l’historique.</p>
        <div class="champ"><label for="serveur-attribue">Serveur / serveuse</label><select id="serveur-attribue" required>${options}</select></div>
        <div class="champ"><label for="note-attribution">Note (facultative)</label><input id="note-attribution" maxlength="300" type="text" placeholder="Ex. : terrasse ou service du soir"></div>
        <p id="erreur-attribution" class="erreur-champ" role="alert"></p>`,
      actions,
    });
  }

  async function historiqueAttributions(table) {
    const lignes = await API.get(`${base(etatLocal.venueId)}/tables/${table.id}/assignment-history`);
    const corps = lignes.length ? `<div class="tableau-defilant"><table class="tableau"><thead><tr><th>Serveur</th><th>Attribuée</th><th>Clôturée</th><th>Note</th></tr></thead><tbody>
      ${lignes.map((l) => `<tr><td>${echapper(l.display_name)}${l.role_code ? ` · ${l.role_code === 'waitress' ? 'Serveuse' : 'Serveur'}` : ''}</td><td>${dateHeure(l.started_at)}</td><td>${l.ended_at ? dateHeure(l.ended_at) : 'En cours'}</td><td>${echapper(l.note || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="petit-texte">Aucune attribution enregistrée.</p>';
    modale({ titre: `Historique — ${nomTable(table)}`, corps,
      actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => fermer() }] });
  }

  /** Confirmation simple, sans confirm() natif : le texte est explicite et le bouton nommé. */
  function confirmer({ titre, texte, libelle, danger = false }) {
    return new Promise((resoudre) => {
      let termine = false;
      modale({
        titre,
        corps: `<p>${texte}</p>`,
        actions: [
          { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => { termine = true; fermer(); resoudre(false); } },
          { cle: 'valider', libelle, classe: danger ? 'danger' : '', auClic: ({ fermer }) => { termine = true; fermer(); resoudre(true); } },
        ],
        auFermer: () => { if (!termine) resoudre(false); },
      });
    });
  }

  async function liberer(table, conteneur) {
    const daccord = await confirmer({
      titre: `Libérer ${nomTable(table)} ?`,
      texte: 'Voulez-vous vraiment libérer cette table ? L’occupation en cours sera clôturée. '
        + 'Les commandes et les paiements de cette table sont conservés : rien n’est supprimé, rien n’est annulé.',
      libelle: 'Oui, libérer la table',
    });
    if (!daccord) return;
    try {
      await API.post(`${base(etatLocal.venueId)}/tables/${table.id}/release`, { reason: 'service_termine', force: false });
    } catch (erreur) {
      if (erreur.code !== 'UNPAID_ORDERS') throw erreur;
      const details = erreur.details || {};
      const continuer = await confirmer({
        titre: 'Cette table a une commande impayée',
        texte: `<strong>${Number(details.commandesImpayees) || 1} commande(s) non payée(s)</strong> pour `
          + `<strong>${fcfa(details.montantDu)}</strong>.<br><br>Libérer la table ne supprime pas la commande et `
          + 'n’annule pas la dette : elle reste dans l’historique et dans les commandes à encaisser. '
          + 'Voulez-vous vraiment libérer cette table ?',
        libelle: 'Libérer malgré la dette',
        danger: true,
      });
      if (!continuer) return;
      await API.post(`${base(etatLocal.venueId)}/tables/${table.id}/release`, { reason: 'service_termine', force: true });
    }
    message(`${nomTable(table)} est de nouveau disponible. L’historique est conservé.`, 'succes');
    await recharger(conteneur);
  }

  async function occuper(table, conteneur) {
    const daccord = await confirmer({
      titre: `Marquer ${nomTable(table)} occupée ?`,
      texte: 'La table passera en « Occupée » sans commande associée. Le statut se met ensuite à jour automatiquement à chaque commande.',
      libelle: 'Marquer occupée',
    });
    if (!daccord) return;
    await API.post(`${base(etatLocal.venueId)}/tables/${table.id}/occupy`, {});
    message(`${nomTable(table)} est maintenant occupée.`, 'succes');
    await recharger(conteneur);
  }

  async function basculer(table, conteneur) {
    const activer = !table.is_active;
    if (!activer) {
      const confirme = await confirmer({
        titre: `Désactiver ${nomTable(table)} ?`,
        texte: 'Le QR de cette table ne donnera plus accès au menu et aucune commande ne sera acceptée. '
          + 'L’historique reste conservé et vous pourrez la réactiver à tout moment.',
        libelle: 'Désactiver',
        danger: true,
      });
      if (!confirme) return;
    }
    await API.patch(`${base(etatLocal.venueId)}/tables/${table.id}`, { isActive: activer });
    message(activer ? 'Table réactivée.' : 'Table désactivée : son QR ne fonctionne plus.', 'succes');
    await recharger(conteneur);
  }

  async function archiver(table, conteneur) {
    const motif = await demanderMotif({
      titre: `Archiver ${nomTable(table)} ?`,
      texte: 'La table disparaîtra de la liste et son QR cessera de fonctionner. Aucune commande, '
        + 'aucun paiement et aucun historique n’est supprimé. Une table archivée n’est pas restaurable depuis l’interface.',
      libelleConfirmation: 'Archiver la table',
      obligatoire: true,
    });
    if (motif === null) return;
    await API.del(`${base(etatLocal.venueId)}/tables/${table.id}`, { motif });
    message('Table archivée. L’historique de ses commandes est conservé.', 'succes');
    await recharger(conteneur);
  }

  /**
   * Aperçu exact de ce que le client lira sur son téléphone : on applique d'avance la règle du
   * serveur, pour qu'aucun marchand ne découvre « TABLE » après impression de ses QR.
   */
  function brancherApercuNom(boite) {
    const numero = boite.querySelector('#table-numero');
    const nom = boite.querySelector('#table-nom');
    const apercu = boite.querySelector('#apercu-nom-table');
    if (!numero || !nom || !apercu) return;
    const maj = () => {
      const n = numero.value === '' ? null : Number(numero.value);
      const saisi = nom.value.trim();
      const lisible = n !== null && Number.isInteger(n) && n > 0 ? String(n).padStart(2, '0') : '';
      let texte;
      if (!lisible) texte = 'Saisissez un numéro pour voir le nom affiché au client.';
      else if (!saisi || /^table(?:\s+\d+)?$/i.test(saisi)) texte = `TABLE ${lisible}`;
      else if (new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(saisi)) texte = saisi.replace(new RegExp(`(^|[^0-9])${n}([^0-9]|$)`), `$1${lisible}$2`);
      else texte = `${saisi} ${n}`;
      apercu.textContent = `Le client lira : ${texte}`;
      apercu.classList.toggle('invalide', !lisible);
    };
    numero.addEventListener('input', maj);
    nom.addEventListener('input', maj);
    maj();
  }

  function formulaireTable(table = null) {
    return `
      <div class="champ">
        <label for="table-numero">Numéro de la table</label>
        <input type="number" id="table-numero" min="1" max="9999" inputmode="numeric"
          value="${table ? echapper(table.number) : ''}" placeholder="Laisser vide pour le numéro suivant">
        <span class="aide">Visible par vos clients. Il doit être unique dans votre établissement ; deux établissements peuvent avoir chacun leur table 1.</span>
      </div>
      <div class="champ">
        <label for="table-nom">Nom affiché (facultatif)</label>
        <input type="text" id="table-nom" maxlength="80" value="${table ? echapper(table.label) : ''}" placeholder="Terrasse, Salon, Près de la fenêtre…">
        <span class="aide">Le numéro est toujours ajouté automatiquement : « Terrasse » sur la table 8 devient
          <strong>Terrasse 8</strong>. Laissez vide pour obtenir « TABLE 08 ». C'est ce que lit le client sur son téléphone.</span>
      </div>
      <p class="apercu-nom" id="apercu-nom-table" aria-live="polite"></p>
      <div class="grille-deux">
        <div class="champ"><label for="table-places">Places (facultatif)</label>
          <input type="number" id="table-places" min="1" max="100" inputmode="numeric" value="${table && table.seats ? echapper(table.seats) : ''}"></div>
        <div class="champ"><label for="table-zone">Zone (facultatif)</label>
          <input type="text" id="table-zone" maxlength="80" value="${table && table.zone ? echapper(table.zone) : ''}" placeholder="Salle, terrasse…"></div>
      </div>
      <p class="erreur-champ" id="table-erreur" role="alert" hidden></p>`;
  }

  function ajouter(conteneur) {
    const { dialogue } = modale({
      titre: 'Ajouter une table',
      corps: formulaireTable(),
      actions: [
        { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
        { cle: 'creer', libelle: 'Créer la table', auClic: async ({ dialogue: boite, fermer }) => {
          const erreur = boite.querySelector('#table-erreur');
          const corps = {
            number: boite.querySelector('#table-numero').value || null,
            label: boite.querySelector('#table-nom').value,
            seats: boite.querySelector('#table-places').value || null,
            zone: boite.querySelector('#table-zone').value,
          };
          try {
            const table = await API.post(`${base(etatLocal.venueId)}/tables`, corps);
            fermer();
            message(`${table.label} créée. Générez son QR code pour vos clients.`, 'succes');
            await recharger(conteneur);
            // Enchaînement naturel : on propose le QR tout de suite.
            ouvrirQr(table, conteneur);
          } catch (e) {
            erreur.textContent = e.message; erreur.hidden = false;
          }
        } },
      ],
    });
    brancherApercuNom(dialogue);
    return dialogue;
  }

  function modifier(table, conteneur) {
    const dialogue = modale({
      titre: `Modifier ${table.label}`,
      corps: formulaireTable(table),
      actions: [
        { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
        { cle: 'enregistrer', libelle: 'Enregistrer', auClic: async ({ dialogue: boite, fermer }) => {
          const erreur = boite.querySelector('#table-erreur');
          try {
            await API.patch(`${base(etatLocal.venueId)}/tables/${table.id}`, {
              number: boite.querySelector('#table-numero').value,
              label: boite.querySelector('#table-nom').value,
              seats: boite.querySelector('#table-places').value || null,
              zone: boite.querySelector('#table-zone').value,
            });
            fermer();
            message('Table mise à jour.', 'succes');
            await recharger(conteneur);
          } catch (e) { erreur.textContent = e.message; erreur.hidden = false; }
        } },
      ],
    });
    brancherApercuNom(dialogue);
    return dialogue;
  }

  // ---------------------------------------------------------------- QR d'une table
  async function ouvrirQr(table, conteneur) {
    const venueId = etatLocal.venueId;
    let qr = await qrDeTable(venueId, table.id);
    if (!qr) {
      // Génération demandée explicitement : on annonce ce qui se passe.
      qr = await API.post(`${base(venueId)}/tables/${table.id}/qr-code`, {});
      message(`QR code généré pour ${table.label}.`, 'succes');
      await recharger(conteneur);
    }
    const lien = qr.url || '';
    const corps = `
      <div class="qr-apercu">
        <img id="apercu-qr" src="${urlImageQr(venueId, table.id, 640, 'png')}?v=${encodeURIComponent(qr.public_code)}"
             alt="QR code de ${echapper(table.label)}" width="260" height="260">
        <div class="qr-infos">
          <div class="nom-etab">${echapper((window.APP && APP.etat.etablissement && APP.etat.etablissement.name) || 'Votre établissement')}</div>
          <div class="numero-qr">${echapper(nomTable(table))}</div>
          <div class="petit-texte">TABLE ${echapper(String(table.number).padStart(2, '0'))}</div>
          <div class="champ" style="margin-top:12px">
            <label for="lien-qr">Lien public encodé</label>
            <input type="text" id="lien-qr" readonly value="${echapper(lien)}">
            <span class="aide">Un seul lien par table, un seul établissement. Le numéro de table n’est pas dans le code : il est reconnu par le serveur.</span>
          </div>
        </div>
      </div>
      <div class="qr-actions">
        <a class="bouton" href="${urlImageQr(venueId, table.id, 1200, 'png')}?v=${encodeURIComponent(qr.public_code)}" download="qr-${echapper(qr.public_code)}.png">Télécharger</a>
        <button class="bouton secondaire" type="button" data-qr="imprimer">Imprimer</button>
        <button class="bouton secondaire" type="button" data-qr="copier">Copier le lien</button>
        <button class="bouton danger" type="button" data-qr="regenerer">Régénérer</button>
      </div>
      <div class="message info" style="margin-top:14px">
        <strong>Imprimer :</strong> la planche imprimable ci-dessous contient le nom de l’établissement, le numéro de table
        et la consigne « Scannez pour consulter le menu et commander ». Le QR est vectoriel, donc net à l’impression.
        <a href="${urlImageQr(venueId, table.id, 1000, 'svg')}" target="_blank" rel="noopener">Ouvrir le QR en grand</a> ·
        <a href="${base(venueId)}/qr-planche.pdf" target="_blank" rel="noopener">Planche de toutes les tables</a>
      </div>
      <p class="petit-texte">Aucune donnée personnelle n’est encodée dans ce QR : uniquement l’adresse publique de votre menu et le repère de la table.</p>`;

    modale({
      titre: `QR code — ${table.label}`,
      corps,
      taille: 'min(680px, 94vw)',
      actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => fermer() }],
    });

    const dialogue = document.querySelector('dialog[aria-label^="QR code"]');
    if (!dialogue) return;
    dialogue.querySelector('[data-qr="copier"]').addEventListener('click', async () => {
      try {
        await copier(lien);
        message('Lien copié.', 'succes');
        const bouton = dialogue.querySelector('[data-qr="copier"]');
        bouton.textContent = 'Lien copié ✓';
        setTimeout(() => { bouton.textContent = 'Copier le lien'; }, 2500);
      } catch (_) {
        const champ = dialogue.querySelector('#lien-qr');
        champ.focus(); champ.select();
        message('Copie automatique impossible : le lien est sélectionné, utilisez Ctrl+C.', 'info');
      }
    });
    dialogue.querySelector('[data-qr="imprimer"]').addEventListener('click', () => {
      // Impression ciblée : seule la fiche (nom, numéro, QR, consigne) part sur le papier.
      imprimerQr(table, lien, venueId);
    });
    dialogue.querySelector('[data-qr="regenerer"]').addEventListener('click', async () => {
      const daccord = await confirmer({
        titre: 'Régénérer le QR code ?',
        texte: 'L’ancien lien sera immédiatement invalidé : les affiches déjà imprimées ne fonctionneront plus. '
          + 'Le nouveau QR sera à réimprimer. Cette action est enregistrée dans le journal.',
        libelle: 'Régénérer maintenant',
        danger: true,
      });
      if (!daccord) return;
      const nouveau = await API.post(`${base(venueId)}/tables/${table.id}/qr-code`, { rotate: true });
      message('Nouveau QR généré. L’ancien lien est invalidé.', 'succes');
      await recharger(conteneur);
      dialogue.close();
      ouvrirQr(table, conteneur);
      return nouveau;
    });
  }

  /** Impression d'une fiche : fenêtre dédiée, QR en grand, rien d'autre. */
  function imprimerQr(table, lien, venueId) {
    const nom = (window.APP && APP.etat.etablissement && APP.etat.etablissement.name) || 'Établissement';
    const source = `${urlImageQr(venueId, table.id, 900, 'svg')}`;
    const fenetre = window.open('', '_blank');
    if (!fenetre) {
      message('Votre navigateur a bloqué la fenêtre d’impression. Autorisez les fenêtres pour ce site, puis réessayez.', 'avertissement');
      return;
    }
    fenetre.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8">
      <title>QR — ${echapper(table.label)}</title>
      <style>
        @page { size: A4; margin: 14mm; }
        body { font-family: system-ui, Arial, sans-serif; color: #0f172a; text-align: center; margin: 0; }
        h1 { font-size: 22px; margin: 0 0 4px; }
        .sous { color: #64748b; font-size: 13px; margin-bottom: 18px; }
        .num { font-size: 38px; font-weight: 800; margin: 10px 0 2px; }
        .num-sous { color: #64748b; font-size: 14px; margin-bottom: 16px; }
        img { width: 120mm; height: 120mm; image-rendering: pixelated; }
        .consigne { font-size: 17px; font-weight: 700; margin-top: 14px; }
        .lien { font-size: 11px; color: #64748b; margin-top: 6px; word-break: break-all; }
      </style></head><body>
      <h1>${echapper(nom)}</h1>
      <div class="sous">Menu et commande à table</div>
      <div class="num">${echapper(nomTable(table))}</div>
      <div class="num-sous">TABLE ${echapper(String(table.number).padStart(2, '0'))}</div>
      <img src="${source}" alt="QR code">
      <div class="consigne">Scannez pour consulter le menu et commander</div>
      <div class="lien">${echapper(lien)}</div>
      <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };
      <\/script></body></html>`);
    fenetre.document.close();
  }

  // ---------------------------------------------------------------- statistiques
  function blocStats(stats) {
    if (!stats) return '<div class="message info">Statistiques indisponibles pour le moment.</div>';
    return `
      <div class="stats-grille">
        <div class="stat-carte"><strong>${stats.totaux.scans_bruts}</strong><span>ouvertures de menu (scans bruts)</span></div>
        <div class="stat-carte"><strong>${stats.totaux.visiteurs_uniques}</strong><span>visiteurs uniques estimés</span></div>
        <div class="stat-carte"><strong>${stats.totaux.dernier_scan ? dateHeure(stats.totaux.dernier_scan) : '—'}</strong><span>dernier scan</span></div>
      </div>
      <p class="petit-texte">Un visiteur qui recharge la page n’est pas compté deux fois : « visiteurs uniques » ne compte qu’une visite
        par appareil et par QR. Les scans bruts, eux, comptent chaque ouverture du menu.</p>`;
  }

  async function ouvrirStatsTable(table) {
    const stats = await chargerStats(etatLocal.venueId);
    const ligne = stats && stats.parTable ? stats.parTable.find((l) => l.id === table.id) : null;
    modale({
      titre: `Scans — ${table.label}`,
      corps: ligne
        ? `<div class="stats-grille">
             <div class="stat-carte"><strong>${ligne.scans_bruts}</strong><span>ouvertures de menu</span></div>
             <div class="stat-carte"><strong>${ligne.visiteurs_uniques}</strong><span>visiteurs uniques estimés</span></div>
             <div class="stat-carte"><strong>${ligne.dernier_scan ? dateHeure(ligne.dernier_scan) : '—'}</strong><span>dernier scan</span></div>
           </div>
           <p class="petit-texte">${ligne.qr_actif ? 'QR actif.' : 'Aucun QR actif pour cette table.'} Aucune donnée personnelle n’est enregistrée : seulement un identifiant de visite anonyme.</p>`
        : '<div class="message info">Aucun scan enregistré pour cette table.</div>',
      actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => fermer() }],
    });
  }

  // ---------------------------------------------------------------- vue principale
  async function vue(conteneur) {
    const etablissement = (window.APP && APP.etat.etablissement) || {};
    if (!etablissement.id) {
      conteneur.innerHTML = '<div class="carte"><div class="message avertissement">Aucun établissement n’est rattaché à votre compte.</div></div>';
      return;
    }
    conteneur.innerHTML = chargement('Chargement de vos tables…');
    const permis = await droits();
    if (etatLocal.venueId !== etablissement.id) {
      etatLocal.mesTables = (window.APP?.etat?.compte?.espace === 'personnel');
    }
    const tables = await charger(etablissement.id, etatLocal.mesTables);
    const peutGerer = Boolean(permis.gererTables);
    conteneur.innerHTML = `
      <div class="entete-page">
        <div>
          <div class="fil">Salle</div>
          <h1>Mes tables</h1>
          <p class="petit-texte">${peutGerer
    ? 'Créez vos tables, suivez leur statut et imprimez leur QR code. Un scan n’occupe jamais une table : seule une commande enregistrée le fait.'
    : 'L’état des tables de l’établissement, mis à jour depuis le serveur. Un scan n’occupe jamais une table : seule une commande enregistrée le fait.'}</p>
        </div>
      </div>
      <div id="resume-tables">${resume(tables)}</div>
      ${barreOutils(tables, etablissement.id, permis)}
      <div id="liste-tables" class="grille-tables"></div>
      <p class="petit-texte" style="margin-top:18px">
        ${permis.stats ? '<a href="#/tables-stats">Statistiques de scans par table</a>' : ''}
        ${permis.qr ? ` · <a href="${base(etablissement.id)}/qr-planche.pdf" target="_blank" rel="noopener">Planche PDF de tous les QR</a>` : ''}
      </p>`;
    afficherListe(conteneur, tables, permis);
    conteneur.querySelector('#filtrer-mes-tables')?.addEventListener('click', async () => {
      etatLocal.mesTables = !etatLocal.mesTables;
      if (etatLocal.mesTables) etatLocal.nonAttribuees = false;
      try {
        const liste = await charger(etablissement.id, etatLocal.mesTables);
        afficherListe(conteneur, liste, permis);
        const bouton = conteneur.querySelector('#filtrer-mes-tables');
        if (bouton) bouton.textContent = etatLocal.mesTables ? 'Afficher toutes les tables' : 'Mes Tables';
      } catch (erreur) { message(erreur.message, 'erreur'); }
    });
    conteneur.querySelector('#filtrer-non-attribuees')?.addEventListener('click', async () => {
      etatLocal.nonAttribuees = !etatLocal.nonAttribuees;
      if (etatLocal.nonAttribuees) etatLocal.mesTables = false;
      try {
        const liste = await API.get(`${base(etablissement.id)}/tables${etatLocal.nonAttribuees ? '?unassigned=1' : ''}`);
        etatLocal.tables = liste;
        afficherListe(conteneur, liste, permis);
        const bouton = conteneur.querySelector('#filtrer-non-attribuees');
        if (bouton) bouton.textContent = etatLocal.nonAttribuees ? 'Toutes les tables' : 'Tables Non Attribuées';
      } catch (erreur) { message(erreur.message, 'erreur'); }
    });
    conteneur.querySelector('#attribuer-lot')?.addEventListener('click', async () => {
      try {
        const opts = await API.get(`${base(etablissement.id)}/table-assignments/options`);
        const serveurs = opts.serveurs || [];
        const toutesTables = await API.get(`${base(etablissement.id)}/tables`);
        if (!serveurs.length) {
          message('Aucun serveur actif disponible. Créez ou réactivez un membre dans Mon Équipe.', 'info');
          return;
        }
        modale({
          titre: 'Attribution Multi-Tables aux Serveurs',
          taille: '620px',
          corps: `
            <label class="interrupteur" style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
              <input type="checkbox" id="lot-mode-partage" ${opts.sharedTablesMode ? 'checked' : ''}>
              <span class="petit-texte"><strong>Mode Table Partagée</strong> (permettre à plusieurs serveurs de co-servir les tables en binôme)</span>
            </label>
            <div class="champ">
              <label for="lot-serveur">Serveur / Serveuse Responsable</label>
              <select id="lot-serveur">
                <option value="">— Retirer l’attribution des tables cochées —</option>
                ${serveurs.map((s) => `<option value="${echapper(s.id)}">${echapper(s.display_name)}${s.employee_code ? ` (${echapper(s.employee_code)})` : ''}</option>`).join('')}
              </select>
            </div>
            <div class="champ">
              <label>Cochez les Tables à Attribuer ou Réattribuer</label>
              <div style="max-height:220px;overflow-y:auto;border:1px solid var(--bord);border-radius:10px;padding:10px;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
                ${toutesTables.map((t) => `<label style="display:flex;gap:6px;align-items:center;font-size:.88rem">
                  <input type="checkbox" data-table-lot value="${echapper(t.id)}">
                  <span><strong>${echapper(nomTable(t))}</strong><br><small style="opacity:.75">${echapper(t.assigned_user_name || 'Non attribuée')}</small></span>
                </label>`).join('')}
              </div>
            </div>
            <div class="champ"><label for="lot-note">Note de service (facultative)</label>
              <input type="text" id="lot-note" maxlength="200" placeholder="Ex. Service du soir — Terrasse"></div>
            <div class="message erreur" id="lot-err" hidden></div>`,
          actions: [
            { cle: 'annuler', libelle: 'Annuler', classe: 'secondaire', auClic: ({ fermer }) => fermer() },
            {
              cle: 'valider',
              libelle: 'Appliquer l’Attribution',
              auClic: async ({ dialogue: d, fermer }) => {
                const err = d.querySelector('#lot-err');
                err.hidden = true;
                const shared = d.querySelector('#lot-mode-partage').checked;
                const tableIds = [...d.querySelectorAll('[data-table-lot]:checked')].map((c) => c.value);
                try {
                  if (shared !== Boolean(opts.sharedTablesMode)) {
                    await API.put(`${base(etablissement.id)}/table-assignments/shared-mode`, { enabled: shared });
                  }
                  if (tableIds.length) {
                    await API.post(`${base(etablissement.id)}/table-assignments/bulk`, {
                      userId: d.querySelector('#lot-serveur').value || null,
                      tableIds,
                      note: d.querySelector('#lot-note').value.trim(),
                    });
                  }
                  fermer();
                  message('Attribution multi-tables enregistrée avec succès.', 'succes');
                  await recharger(conteneur);
                } catch (e) { err.textContent = e.message; err.hidden = false; }
              },
            },
          ],
        });
      } catch (e) { message(e.message, 'erreur'); }
    });
    conteneur.querySelector('#historique-lot')?.addEventListener('click', async () => {
      try {
        const lignes = await API.get(`${base(etablissement.id)}/table-assignments/history`);
        modale({
          titre: 'Historique Global des Affectations de Tables',
          taille: '660px',
          corps: lignes.length ? `<div class="tableau-defilant"><table class="tableau">
            <thead><tr><th>Table</th><th>Serveur</th><th>Début</th><th>Fin</th><th>Par</th></tr></thead>
            <tbody>${lignes.map((l) => `<tr>
              <td><strong>${echapper(l.table_label || `Table ${l.table_number}`)}</strong></td>
              <td>${echapper(l.display_name || '—')}</td>
              <td>${dateHeure(l.started_at)}</td>
              <td>${l.ended_at ? dateHeure(l.ended_at) : '<span class="etiquette actif">En cours</span>'}</td>
              <td class="petit-texte">${echapper(l.assigned_by_name || '—')}</td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="petit-texte">Aucune affectation enregistrée.</p>',
          actions: [{ cle: 'fermer', libelle: 'Fermer', classe: 'secondaire', auClic: ({ fermer }) => fermer() }],
        });
      } catch (e) { message(e.message, 'erreur'); }
    });
    conteneur.querySelector('#ajouter-table')?.addEventListener('click', () => ajouter(conteneur));
    conteneur.querySelector('#ajouter-table-vide')?.addEventListener('click', () => ajouter(conteneur));
    conteneur.querySelectorAll('[data-sans-qr]').forEach((lien) => {
      lien.addEventListener('click', (evenement) => {
        evenement.preventDefault();
        message('Générez d’abord le QR d’au moins une table.', 'info');
      });
    });
  }

  // ---------------------------------------------------------------- statistiques globales
  async function vueStats(conteneur) {
    const etablissement = (window.APP && APP.etat.etablissement) || {};
    if (!etablissement.id) return;
    const permis = await droits();
    if (!permis.stats) {
      conteneur.innerHTML = `<div class="entete-page"><div><h1>Statistiques de scans</h1></div></div>
        <div class="message avertissement">Votre compte n’a pas le droit de consulter les statistiques.
        Demandez-le au responsable de l’établissement.</div>`;
      return;
    }
    conteneur.innerHTML = chargement('Calcul des scans…');
    const stats = await chargerStats(etablissement.id);
    conteneur.innerHTML = `
      <div class="entete-page">
        <div><div class="fil">Salle</div><h1>Statistiques de scans</h1>
          <p class="petit-texte">Chiffres lus dans la base, établissement par établissement et table par table.</p></div>
        <a class="bouton secondaire" href="#/tables">Retour aux tables</a>
      </div>
      ${blocStats(stats)}
      <div class="carte">
        <h2>Par table</h2>
        ${stats && stats.parTable.length
    ? `<div class="tableau-defilant"><table class="tableau">
         <thead><tr><th>Table</th><th>Scans bruts</th><th>Visiteurs uniques</th><th>Dernier scan</th></tr></thead>
         <tbody>${stats.parTable.map((ligne) => `<tr>
           <td>${echapper(ligne.label)} <span class="petit-texte">(n° ${echapper(ligne.number)})</span>${ligne.deleted_at ? ' <span class="etiquette">archivée</span>' : ''}</td>
           <td>${ligne.scans_bruts}</td><td>${ligne.visiteurs_uniques}</td><td>${ligne.dernier_scan ? dateHeure(ligne.dernier_scan) : '—'}</td>
         </tr>`).join('')}</tbody></table></div>`
    : vide({ titre: 'Aucun scan pour le moment', texte: 'Les scans apparaîtront ici dès qu’un client ouvrira le menu depuis un QR.' })}
      </div>
      <div class="carte">
        <h2>Trente derniers jours</h2>
        ${stats && stats.parJour.length
    ? `<div class="tableau-defilant"><table class="tableau">
         <thead><tr><th>Jour</th><th>Scans bruts</th><th>Visiteurs uniques</th></tr></thead>
         <tbody>${stats.parJour.map((ligne) => `<tr><td>${echapper(ligne.jour)}</td><td>${ligne.scans_bruts}</td><td>${ligne.visiteurs_uniques}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="petit-texte">Aucun scan sur les trente derniers jours.</p>'}
      </div>`;
  }

  return { vue, vueStats, charger, chargerStats, urlImageQr };
})();
