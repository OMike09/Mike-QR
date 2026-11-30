/* Les vues de l'administration. Chaque vue : lit l'API, dessine, branche ses actions.
   Aucune règle de droit n'est décidée ici : les boutons visibles sont un confort, le serveur
   refuse de toute façon ce qui n'est pas autorisé. */

window.Vues = (() => {
  'use strict';

  const { echapper, argent, dateHeure, dateJour, etat, tableau, lignesCliquables, message, effacerMessage,
    confirmer, champMotDePasse, brancherOeils, graphique, vide } = UI;

  const zone = () => Admin.zone();
  /** Une valeur « liste » peut arriver en tableau JSON ou, si un domaine PostgreSQL s'en mêle,
   *  en chaîne « {a,b} ». On normalise : l'affichage ne doit jamais planter sur un format. */
  const liste = (valeur) => {
    if (Array.isArray(valeur)) return valeur;
    if (typeof valeur === 'string' && valeur.startsWith('{')) {
      return valeur.slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).filter(Boolean);
    }
    return valeur ? [String(valeur)] : [];
  };
  const peut = (permission) => Admin.etat.isAdmin || Admin.etat.permissions.has(permission);

  /** Exécute une action serveur avec verrouillage du bouton et message clair en cas d'échec. */
  async function executer(bouton, action, { succes = 'Enregistré.', apres = null } = {}) {
    const texte = bouton.textContent;
    bouton.disabled = true; bouton.textContent = 'En cours…';
    try {
      const resultat = await action();
      return { ok: true, resultat, succes };
    } catch (erreur) {
      alert(erreur.message);
      return { ok: false, erreur };
    } finally {
      bouton.disabled = false; bouton.textContent = texte;
      if (apres) apres();
    }
  }

  // ================================================================ TABLEAU DE BORD
  async function tableauDeBord() {
    const donnees = await API.get('/api/admin/dashboard?days=7');
    const d = donnees;
    const carte = (libelle, valeur, detail, lien, classe = '') => `
      <a class="indicateur ${classe}" href="${lien}">
        <span class="fleche">→</span>
        <div class="libelle">${echapper(libelle)}</div>
        <div class="valeur">${valeur}</div>
        <div class="detail">${echapper(detail)}</div>
      </a>`;

    zone().innerHTML = `
      <p class="aide">Chiffres calculés à l'instant depuis la base (${echapper(dateHeure(d.generatedAt))}). Chaque indicateur ouvre la liste correspondante.</p>

      <div class="grille-indicateurs">
        ${carte('Marchands', d.merchants.total, `${d.merchants.active} actifs · ${d.merchants.pending} en attente`, '#/marchands')}
        ${carte('En attente de validation', d.merchants.pending, 'Inscriptions à traiter', '#/marchands?statut=pending', 'alerte')}
        ${carte('Marchands actifs', d.merchants.active, 'Comptes en service', '#/marchands?statut=active')}
        ${carte('Marchands suspendus', d.merchants.suspended, 'Accès coupés', '#/marchands?statut=suspended', d.merchants.suspended ? 'danger' : '')}
        ${carte('Gestionnaires', d.managers.total, `${d.managers.active} actif(s)`, '#/gestionnaires')}
        ${carte('QR codes', d.qr.total, `${d.qr.active} actif(s)`, '#/qr')}
        ${carte('Scans de QR', d.qr.scans, `${d.qr.rawScans} scans bruts (rechargements inclus)`, '#/qr', 'accent')}
        ${carte('Commandes', d.orders.total, `${d.orders.pending} en attente`, '#/tableau-de-bord/commandes')}
        ${carte('Commandes en attente', d.orders.pending, `${d.orders.pending_24h} depuis 24 h`, '#/tableau-de-bord/commandes-en-attente', 'alerte')}
        ${carte('Validées et payées', d.orders.paid, argent(d.orders.revenue), '#/tableau-de-bord/commandes-payees')}
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>7 derniers jours</h2>
          <div class="a-droite"><span class="badge-nombre">${d.venues.total} établissement(s)</span></div>
        </div>
        ${graphique(d.series, 'commandes', 'scans')}
        <div class="legende"><span><i style="background:rgba(245,158,11,.55)"></i>Commandes</span>
          <span><i style="background:rgba(96,165,250,.5)"></i>Visiteurs uniques (scans)</span></div>
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Activités récentes</h2>
          <div class="a-droite"><a class="bouton petit" href="#/historique">Voir tout l'historique</a></div>
        </div>
        ${tableau([
          { titre: 'Date', cle: 'occurred_at', rendu: (l) => echapper(dateHeure(l.occurred_at)) },
          { titre: 'Acteur', cle: 'actor_label', rendu: (l) => echapper(l.actor_label || 'système') },
          { titre: 'Action', cle: 'action', rendu: (l) => `<span class="mono">${echapper(l.action)}</span>` },
          { titre: 'Détail', cle: 'summary' },
        ], d.recentActivity, { messageVide: 'Aucune activité enregistrée pour le moment.' })}
      </div>`;

    // Les cartes « commandes » ouvrent une liste détaillée réelle.
    zone().querySelectorAll('a[href^="#/tableau-de-bord/"]').forEach((lien) => {
      lien.addEventListener('click', (evenement) => {
        evenement.preventDefault();
        const metric = lien.getAttribute('href').replace('#/tableau-de-bord/', '');
        listeIndicateur(metric);
      });
    });
    // Les cartes « marchands » passent le filtre à la rubrique.
    zone().querySelectorAll('a[href^="#/marchands?"]').forEach((lien) => {
      lien.addEventListener('click', (evenement) => {
        evenement.preventDefault();
        const statut = new URLSearchParams(lien.getAttribute('href').split('?')[1]).get('statut');
        window.location.hash = `#/marchands?statut=${statut}`;
      });
    });
  }

  const TITRES_INDICATEURS = {
    'commandes': 'Toutes les commandes', 'commandes-en-attente': 'Commandes en attente',
    'commandes-payees': 'Commandes validées et payées',
  };

  async function listeIndicateur(metric) {
    const lignes = await API.get(`/api/admin/dashboard/${metric}?limit=200`);
    const colonnes = metric.startsWith('orders')
      ? [{ titre: 'Référence', cle: 'reference', rendu: (l) => `<span class="mono">${echapper(l.reference)}</span>` },
        { titre: 'Établissement', cle: 'venue_name' },
        { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
        { titre: 'Paiement', cle: 'payment_status', rendu: (l) => etat(l.payment_status) },
        { titre: 'Montant', cle: 'total_xof', classe: 'nombre', rendu: (l) => argent(l.total_xof) },
        { titre: 'Date', cle: 'created_at', rendu: (l) => dateHeure(l.created_at) }]
      : Object.keys(lignes[0] || {}).slice(0, 6).map((cle) => ({ titre: cle, cle }));
    zone().innerHTML = `<div class="bloc">
      <div class="bloc-entete"><h2>${echapper(TITRES_INDICATEURS[metric] || 'Détail')}</h2>
        <div class="a-droite"><a class="bouton petit" href="#/tableau-de-bord">← Retour au tableau de bord</a></div></div>
      <p class="aide">${lignes.length} ligne(s) affichée(s), triées de la plus récente à la plus ancienne.</p>
      ${tableau(colonnes, lignes, { messageVide: 'Aucune ligne pour cet indicateur.' })}
    </div>`;
  }

  // ================================================================ MARCHANDS
  async function marchands(parametres) {
    const requete = new URLSearchParams((parametres && parametres[0]) || '');
    const filtres = {
      search: requete.get('recherche') || '', status: requete.get('statut') || 'all',
      city: requete.get('ville') || '', venueId: requete.get('etablissement') || '',
    };
    const donnees = await API.get(`/api/admin/merchants?${new URLSearchParams(filtres)}`);
    const compteurs = donnees.counts;

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Marchands</h2>
          <div class="a-droite">
            ${peut('merchants.validate') ? '<button type="button" class="principal" id="nouveau-marchand">Nouveau marchand</button>' : ''}
            <span class="badge-nombre">${compteurs.total} au total</span>
            <span class="badge-nombre">${compteurs.pending} en attente</span>
            <span class="badge-nombre">${compteurs.active} actifs</span>
            <span class="badge-nombre">${compteurs.suspended} suspendus</span>
          </div>
        </div>

        <form class="filtres" id="filtres-marchands">
          <label class="champ"><span>Rechercher</span>
            <input type="search" name="recherche" value="${echapper(filtres.search)}" placeholder="Nom, e-mail, téléphone…"></label>
          <label class="champ"><span>Statut</span>
            <select name="statut">
              ${[['all', 'Tous'], ['pending', 'En attente'], ['active', 'Actif'], ['refused', 'Refusé'], ['suspended', 'Suspendu']]
                .map(([valeur, libelle]) => `<option value="${valeur}" ${filtres.status === valeur ? 'selected' : ''}>${libelle}</option>`).join('')}
            </select></label>
          <label class="champ"><span>Ville</span>
            <select name="ville"><option value="">Toutes</option>
              ${donnees.filters.cities.map((ville) => `<option ${filtres.city === ville ? 'selected' : ''}>${echapper(ville)}</option>`).join('')}
            </select></label>
          <label class="champ"><span>Établissement</span>
            <select name="etablissement"><option value="">Tous</option>
              ${donnees.filters.venues.map((v) => `<option value="${v.id}" ${filtres.venueId === v.id ? 'selected' : ''}>${echapper(v.name)}</option>`).join('')}
            </select></label>
          <button type="submit" class="principal">Filtrer</button>
          <button type="button" class="secondaire" id="reinitialiser">Réinitialiser</button>
        </form>

        ${tableau([
          { titre: 'Marchand', cle: 'display_name', rendu: (l) => `<strong>${echapper(l.display_name)}</strong><br>
              <span class="mono" style="color:#94a3b8">${echapper(l.username || l.email || '')}</span>` },
          { titre: 'Établissements', cle: 'venue_names', rendu: (l) => liste(l.venue_names).length ? echapper(liste(l.venue_names).join(', ')) : '<span style="color:#94a3b8">aucun</span>' },
          { titre: 'Ville(s)', cle: 'cities', rendu: (l) => echapper(liste(l.cities).join(', ')) },
          { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
          { titre: 'Commandes', cle: 'order_count', classe: 'nombre' },
          { titre: 'Encaissé', cle: 'revenue', classe: 'nombre', rendu: (l) => argent(l.revenue) },
          { titre: 'Inscription', cle: 'created_at', rendu: (l) => dateJour(l.created_at) },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => `<button type="button" class="petit" data-fiche="${l.id}">Ouvrir</button>` },
        ], donnees.data, { messageVide: 'Aucun marchand ne correspond à ces filtres.', cliquable: true })}
      </div>`;

    const formulaire = document.getElementById('filtres-marchands');
    formulaire.addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      const donneesForm = new FormData(formulaire);
      const parametresRequete = new URLSearchParams();
      for (const [cle, valeur] of donneesForm.entries()) if (valeur) parametresRequete.set(cle, valeur);
      window.location.hash = `#/marchands?${parametresRequete.toString()}`;
    });
    document.getElementById('reinitialiser').addEventListener('click', () => { window.location.hash = '#/marchands'; });
    const boutonNouveau = document.getElementById('nouveau-marchand');
    if (boutonNouveau) boutonNouveau.addEventListener('click', () => formulaireNouveauMarchand());
    const ouvrir = (ligne) => { window.location.hash = `#/marchands-fiche/${ligne.id}`; };
    lignesCliquables(zone(), donnees.data, ouvrir);
    zone().querySelectorAll('[data-fiche]').forEach((bouton) => {
      bouton.addEventListener('click', () => { window.location.hash = `#/marchands-fiche/${bouton.dataset.fiche}`; });
    });
  }

  /**
   * Création d'un marchand : une fiche simple, puis le QR d'activation dans la foulée.
   * Le gestionnaire doit détenir merchants.validate ; le serveur le vérifie de toute façon.
   */
  function formulaireNouveauMarchand() {
    const existante = document.getElementById('modale-nouveau-marchand');
    if (existante) existante.remove();
    const boite = document.createElement('dialog');
    boite.id = 'modale-nouveau-marchand';
    boite.className = 'modale';
    boite.innerHTML = `
      <form class="modale-corps" id="form-nouveau-marchand">
        <h2>Nouveau marchand</h2>
        <p class="aide">Le compte est créé « en attente d’activation ». Le QR d’activation est généré juste après.</p>
        <div class="duo">
          <label class="champ"><span>Nom du responsable *</span><input name="displayName" required minlength="3" maxlength="80" autocomplete="name"></label>
          <label class="champ"><span>Téléphone</span><input name="phone" maxlength="30" autocomplete="tel" placeholder="07 07 00 00 00"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Identifiant de connexion *</span><input name="username" maxlength="40" autocomplete="username" placeholder="maquis.le.baobab"></label>
          <label class="champ"><span>E-mail</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Nom de l’établissement</span><input name="venueName" maxlength="120" placeholder="Maquis Le Baobab"></label>
          <label class="champ"><span>Ville</span><input name="city" maxlength="60" value="Abidjan"></label>
        </div>
        <label class="champ"><span>Mot de passe initial *</span>
          <input name="password" type="password" required minlength="10" autocomplete="new-password">
          <small>10 caractères minimum, une lettre et un chiffre. Le marchand pourra le changer.</small></label>
        <p class="message" id="message-nouveau" role="alert"></p>
        <div class="modale-actions">
          <button type="button" class="secondaire" data-fermer>Annuler</button>
          <button type="submit" class="principal">Créer le marchand</button>
        </div>
      </form>`;
    document.body.appendChild(boite);
    boite.querySelector('[data-fermer]').onclick = () => boite.remove();
    boite.querySelector('#form-nouveau-marchand').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const formulaire = evenement.currentTarget;
      const bouton = formulaire.querySelector('button[type="submit"]');
      const donnees = Object.fromEntries(new FormData(formulaire).entries());
      bouton.disabled = true;
      bouton.textContent = 'Création…';
      try {
        const cree = await API.post('/api/admin/merchants', donnees);
        boite.remove();
        // Le marchand est créé : on ouvre sa fiche, où le QR d'activation s'obtient en un clic.
        // Enchaînement : on ouvre sa fiche, où le bouton de génération est prêt.
        window.location.hash = `#/marchands-fiche/${cree.id}`;
      } catch (erreur) {
        message(document.getElementById('message-nouveau'), erreur.message, 'erreur');
        bouton.disabled = false;
        bouton.textContent = 'Créer le marchand';
      }
    });
    boite.showModal();
  }

  /**
   * Affichage du code fraîchement généré : le code public, le code secret et le code de secours.
   * C'est le SEUL moment où ils sont visibles. Rien n'est écrit dans le journal du navigateur.
   */
  function afficherCodeGenere(marchand, donnees) {
    const existante = document.getElementById('modale-activation-code');
    if (existante) existante.remove();
    const boite = document.createElement('dialog');
    boite.id = 'modale-activation-code';
    boite.className = 'modale modale-large';
    // Mise en page volontairement en colonne et en styles locaux : le QR ne doit jamais
    // chevaucher les codes, quelle que soit la largeur de l'écran.
    boite.innerHTML = `
      <div class="modale-corps" style="max-width:640px">
        <h2>QR d’activation de ${echapper(marchand)}</h2>
        <p><strong>Notez ces deux codes maintenant :</strong> le code secret ne sera plus jamais affiché.
          Remettez le QR au marchand et le code secret par un autre moyen (SMS, de vive voix).</p>
        <div style="display:flex;justify-content:center;margin:14px 0">
          <div style="width:200px;max-width:60%;background:#fff;padding:10px;border-radius:12px;border:1px solid var(--bord)">
            <div style="width:100%">${donnees.qrSvg || ''}</div>
          </div>
        </div>
        <div class="champ"><span>Code public (dans le QR)</span>
          <input readonly value="${echapper(donnees.publicCode)}" class="mono"
                 style="font-size:1.15rem;letter-spacing:.12em;text-align:center"></div>
        <div class="champ"><span>Code secret (à saisir après le scan)</span>
          <input readonly value="${echapper(donnees.secours)}" class="mono"
                 style="font-size:1.5rem;letter-spacing:.3em;text-align:center"></div>
        <div class="champ"><span>Jeton de sécurité (autre forme du même code)</span>
          <input readonly value="${echapper(donnees.token)}" class="mono" style="font-size:.7rem"></div>
        <p class="aide">Lien d’activation : <span class="mono">${echapper(donnees.url)}</span><br>
          Valable jusqu’au ${dateHeure(donnees.expiresAt)}.</p>
        <div class="actions-fiche">
          <button type="button" class="secondaire" data-copie="public">Copier le code public</button>
          <button type="button" class="secondaire" data-copie="secret">Copier le code secret</button>
          <button type="button" class="principal" data-fermer>J’ai noté les codes</button>
        </div>
      </div>`;
    document.body.appendChild(boite);
    // Le SVG du serveur a une largeur fixe : on le rend fluide dans son cadre.
    boite.querySelectorAll('svg').forEach((image) => {
      image.style.width = '100%'; image.style.height = 'auto'; image.style.display = 'block';
    });
    boite.querySelector('[data-fermer]').onclick = () => boite.remove();
    boite.querySelector('[data-copie="public"]').onclick = async () => {
      try {
        await navigator.clipboard.writeText(donnees.publicCode);
        boite.querySelector('[data-copie="public"]').textContent = 'Code public copié ✓';
      } catch (_) { boite.querySelector('[data-copie="public"]').textContent = 'Copie impossible : notez-le'; }
    };
    boite.querySelector('[data-copie="secret"]').onclick = async () => {
      try {
        await navigator.clipboard.writeText(donnees.secours);
        boite.querySelector('[data-copie="secret"]').textContent = 'Code secret copié ✓';
      } catch (_) { boite.querySelector('[data-copie="secret"]').textContent = 'Copie impossible : notez-le'; }
    };
    boite.showModal();
  }

  /** QR seul, en grand, pour l'impression : le code secret n'y figure jamais. */
  function afficherQrActivation(marchand, qr) {
    const existante = document.getElementById('modale-activation-qr');
    if (existante) existante.remove();
    const boite = document.createElement('dialog');
    boite.id = 'modale-activation-qr';
    boite.className = 'modale';
    boite.innerHTML = `
      <div class="modale-corps">
        <h2>QR d’activation — ${echapper(marchand)}</h2>
        <div style="width:300px;max-width:100%;margin:12px auto;background:#fff;padding:14px;border-radius:14px">${qr.svg}</div>
        <p style="text-align:center">
          <strong class="mono" style="font-size:1.3rem;letter-spacing:.2em">${echapper(qr.code)}</strong><br>
          <span class="aide">Valable jusqu’au ${dateHeure(qr.expiresAt)}. Le marchand scanne ce QR, puis saisit le code secret remis séparément.</span>
        </p>
        <div class="modale-actions">
          <button type="button" class="secondaire" data-imprimer>Imprimer</button>
          <button type="button" class="principal" data-fermer>Fermer</button>
        </div>
      </div>`;
    document.body.appendChild(boite);
    boite.querySelector('[data-fermer]').onclick = () => boite.remove();
    boite.querySelector('[data-imprimer]').onclick = () => window.print();
    boite.showModal();
  }

  async function ficheMarchand(id) {
    const f = await API.get(`/api/admin/merchants/${id}`);
    const actions = [];
    if (peut('merchants.validate') && ['pending', 'refused'].includes(f.status)) {
      actions.push(`<button type="button" class="principal" data-action="active">${f.status === 'refused' ? 'Revalider l’inscription' : 'Valider l’inscription'}</button>`);
    }
    if (peut('merchants.refuse') && f.status !== 'refused') actions.push('<button type="button" class="danger" data-action="refused">Refuser</button>');
    if (peut('merchants.suspend') && f.status === 'active') actions.push('<button type="button" class="danger" data-action="suspended">Suspendre</button>');
    if (peut('merchants.suspend') && f.status === 'suspended') actions.push('<button type="button" class="principal" data-action="active">Réactiver</button>');
    if (peut('merchants.archive') && f.status !== 'archived') actions.push('<button type="button" class="danger" data-action="archive">Supprimer (archivage)</button>');

    const totalQr = f.venues.reduce((somme, v) => somme + v.qr_count, 0);
    const totalScans = f.venues.reduce((somme, v) => somme + v.scans, 0);
    const chiffre = f.venues.reduce((somme, v) => somme + Number(v.revenue), 0);
    const commandes = f.venues.reduce((somme, v) => somme + v.orders, 0);

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete">
          <h2>${echapper(f.display_name)}</h2> ${etat(f.status)}
          <div class="a-droite"><a class="bouton petit" href="#/marchands">← Tous les marchands</a></div>
        </div>
        <dl class="detail-liste">
          <div><dt>Identifiant</dt><dd class="mono">${echapper(f.username || '—')}</dd></div>
          <div><dt>E-mail</dt><dd>${echapper(f.email || '—')}</dd></div>
          <div><dt>Téléphone</dt><dd>${echapper(f.phone || '—')}</dd></div>
          <div><dt>Inscription</dt><dd>${dateHeure(f.created_at)}</dd></div>
          <div><dt>Dernière connexion</dt><dd>${dateHeure(f.last_login_at)}</dd></div>
          <div><dt>Motif du statut</dt><dd>${echapper(f.status_reason || '—')}</dd></div>
        </dl>
        ${actions.length ? `<div class="actions-fiche">${actions.join('')}</div>` : ''}
      </div>

      <div class="bloc" id="bloc-activation">
        <div class="bloc-entete"><h2>QR code d’activation</h2><span id="activation-etat"></span></div>
        <p class="aide">Ce QR code est la seule porte d’entrée : sans lui, le marchand ne peut pas gérer son
          établissement ni créer les QR codes de ses tables. Il contient un code public ; le code secret
          qui l’accompagne est remis séparément et affiché une seule fois.</p>
        <div id="activation-contenu"><p class="aide">Chargement…</p></div>
      </div>

      <div class="grille-indicateurs">
        <div class="indicateur"><div class="libelle">Établissements</div><div class="valeur">${f.venues.length}</div></div>
        <div class="indicateur"><div class="libelle">QR codes</div><div class="valeur">${totalQr}</div><div class="detail">${f.venues.reduce((s, v) => s + v.qr_active, 0)} actif(s)</div></div>
        <div class="indicateur accent"><div class="libelle">Scans</div><div class="valeur">${totalScans}</div></div>
        <div class="indicateur"><div class="libelle">Commandes</div><div class="valeur">${commandes}</div></div>
        <div class="indicateur"><div class="libelle">Encaissé</div><div class="valeur" style="font-size:1.05rem">${argent(chiffre)}</div></div>
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Établissements &amp; QR codes</h2></div>
        ${tableau([
          { titre: 'Établissement', cle: 'name', rendu: (l) => `<strong>${echapper(l.name)}</strong><br><span class="mono" style="color:#94a3b8">${echapper(l.slug)}</span>` },
          { titre: 'Ville', cle: 'city' },
          { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
          { titre: 'QR', cle: 'qr_count', classe: 'nombre', rendu: (l) => `${l.qr_active} / ${l.qr_count}` },
          { titre: 'Scans', cle: 'scans', classe: 'nombre' },
          { titre: 'Commandes', cle: 'orders', classe: 'nombre', rendu: (l) => `${l.orders} <span style="color:#94a3b8">(${l.open_orders} en cours)</span>` },
          { titre: 'Encaissé', cle: 'revenue', classe: 'nombre', rendu: (l) => argent(l.revenue) },
        ], f.venues, { messageVide: 'Ce marchand n’a encore aucun établissement.' })}
      </div>

      <div class="duo" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div class="bloc">
          <div class="bloc-entete"><h2>Personnel</h2></div>
          ${tableau([
            { titre: 'Membre', cle: 'display_name' },
            { titre: 'Fonction', cle: 'role_code', rendu: (l) => etat(l.role_code, libelleRole(l.role_code)) },
            { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
          ], f.staff, { messageVide: 'Aucun membre du personnel.' })}
        </div>
        <div class="bloc">
          <div class="bloc-entete"><h2>Historique récent</h2></div>
          ${tableau([
            { titre: 'Date', cle: 'occurred_at', rendu: (l) => dateHeure(l.occurred_at) },
            { titre: 'Action', cle: 'action', rendu: (l) => `<span class="mono">${echapper(l.action)}</span>` },
            { titre: 'Détail', cle: 'summary' },
          ], f.history, { messageVide: 'Aucune activité enregistrée.' })}
        </div>
      </div>`;

    // ---------------------------------------------------------------- QR d'activation
    const chargerActivation = async () => {
      const fiche = await API.get(`/api/admin/merchants/${id}/activation`);
      const zoneActivation = document.getElementById('activation-contenu');
      const etatActivation = document.getElementById('activation-etat');
      if (!zoneActivation) return;
      const libelles = {
        pending: ['En attente d’utilisation', 'badge'],
        active: ['Actif', 'badge'],
        used: ['Utilisé — espace activé', 'badge ok'],
        revoked: ['Révoqué', 'badge danger'],
        suspended: ['Suspendu', 'badge danger'],
        expired: ['Expiré', 'badge danger'],
        aucun: ['Aucun code', 'badge'],
      };
      const [libelle, classe] = libelles[fiche.etat] || ['Inconnu', 'badge'];
      etatActivation.innerHTML = `<span class="${classe}">${echapper(libelle)}</span>`;
      const boutons = [];
      if (Admin.etat.isAdmin || peut('merchants.activation')) {
        boutons.push(`<button type="button" class="principal" data-activation="generer">${fiche.courant ? 'Régénérer le QR d’activation' : 'Générer le QR d’activation'}</button>`);
        if (fiche.courant) {
          boutons.push('<button type="button" class="secondaire" data-activation="imprimer">Afficher / imprimer le QR</button>');
          boutons.push('<button type="button" class="danger" data-activation="revoquer">Révoquer le code</button>');
        }
      }
      const code = fiche.courant;
      zoneActivation.innerHTML = code ? `
        <dl class="detail-liste">
          <div><dt>Code public (contenu du QR)</dt><dd class="mono">${echapper(code.public_code)}</dd></div>
          <div><dt>Statut</dt><dd>${echapper(code.status)}</dd></div>
          <div><dt>Délivré le</dt><dd>${dateHeure(code.issued_at)}</dd></div>
          <div><dt>Valable jusqu’au</dt><dd>${code.expires_at ? dateHeure(code.expires_at) : '—'}</dd></div>
          <div><dt>Utilisé le</dt><dd>${code.used_at ? dateHeure(code.used_at) : '—'}</dd></div>
          <div><dt>Établissement associé</dt><dd>${echapper((f.venues.find((v) => v.id === code.venue_id) || {}).name || '—')}</dd></div>
          <div><dt>Délivré par</dt><dd>${echapper(code.issued_by_name || '—')}</dd></div>
          <div><dt>Tentatives</dt><dd>${Number(code.attempts || 0)}</dd></div>
        </dl>
        <div class="actions-fiche">${boutons.join('')}</div>
        <p class="aide">Le code secret n’est plus affichable : il n’est jamais stocké en clair. S’il est perdu,
          régénérez le QR (l’ancien est alors révoqué).</p>`
        : `<p class="aide">Aucun QR d’activation n’a encore été délivré à ce marchand.</p>
           <div class="actions-fiche">${boutons.join('')}</div>`;

      zoneActivation.querySelectorAll('[data-activation]').forEach((bouton) => {
        bouton.addEventListener('click', async () => {
          const action = bouton.dataset.activation;
          if (action === 'imprimer') {
            const qr = await API.get(`/api/admin/merchants/${id}/activation/qr.svg`);
            afficherQrActivation(f.display_name, qr);
            return;
          }
          const configuration = action === 'generer'
            ? { titre: 'Générer un QR d’activation ?', texte: 'Un nouveau code remplace l’ancien, qui est immédiatement révoqué. Le code secret sera affiché UNE SEULE FOIS.', libelle: 'Générer', motif: false, danger: false }
            : { titre: 'Révoquer ce QR d’activation ?', texte: 'Le code cessera immédiatement de fonctionner. Le marchand devra en recevoir un nouveau.', libelle: 'Révoquer', motif: true, danger: true };
          const accord = await confirmer(configuration);
          if (!accord) return;
          bouton.disabled = true;
          try {
            if (action === 'generer') {
              const resultat = await API.post(`/api/admin/merchants/${id}/activation`, {});
              afficherCodeGenere(f.display_name, resultat);
            } else {
              await API.post(`/api/admin/merchants/${id}/activation/revoke`, { motif: accord.motif });
              message('QR d’activation révoqué.', 'succes');
            }
            await chargerActivation();
          } catch (erreur) { message(erreur.message, 'erreur'); }
          bouton.disabled = false;
        });
      });
    };
    await chargerActivation().catch(() => {});

    zone().querySelectorAll('button[data-action]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const action = bouton.dataset.action;
        const configuration = {
          active: f.status === 'suspended'
            ? { titre: 'Réactiver ce compte ?', texte: 'Le marchand pourra à nouveau se connecter immédiatement.', libelle: 'Réactiver', motif: false, danger: false }
            : { titre: 'Valider cette inscription ?', texte: 'Le compte passera en « actif » et pourra se connecter.', libelle: 'Valider', motif: false, danger: false },
          refused: { titre: 'Refuser cette inscription ?', texte: 'Le compte passera en « refusé » et ne pourra plus se connecter. Le motif est conservé.', libelle: 'Refuser', motif: true, danger: true },
          suspended: { titre: 'Suspendre ce compte ?', texte: 'Toutes les sessions ouvertes seront fermées immédiatement. Les commandes et l’historique sont conservés.', libelle: 'Suspendre', motif: true, danger: true },
          archive: { titre: 'Supprimer ce marchand ?', texte: 'Archivage sécurisé : le compte est fermé, mais aucune commande, aucun paiement et aucun historique n’est supprimé. Les données restent consultables.', libelle: 'Supprimer', motif: true, danger: true },
        }[action];
        const accord = await confirmer(configuration);
        if (!accord) return;
        if (action === 'archive') {
          await executer(bouton, () => API.del(`/api/admin/merchants/${id}`, { reason: accord.motif }), { succes: 'Archivé' });
        } else {
          await executer(bouton, () => API.post(`/api/admin/merchants/${id}/status`, { status: action, reason: accord.motif || '' }));
        }
        await ficheMarchand(id);
      });
    });
  }

  const libelleRole = (code) => ({
    merchant: 'Marchand', venue_manager: 'Gérant', waiter: 'Serveur', waitress: 'Serveuse',
    platform_manager: 'Gestionnaire', platform_admin: 'Administrateur général', customer: 'Client',
  }[code] || code);

  // ================================================================ GESTIONNAIRES
  async function gestionnaires() {
    if (!(Admin.etat.isAdmin || peut('managers.view'))) {
      zone().innerHTML = '<div class="bloc"><h2>Accès refusé</h2><p class="aide">Cette rubrique est réservée aux comptes disposant de la permission « Consulter les gestionnaires ».</p></div>';
      return;
    }
    const [liste, catalogue] = await Promise.all([
      API.get('/api/admin/managers'),
      API.get('/api/admin/managers/permissions'),
    ]);
    const creable = Admin.etat.isAdmin && peut('managers.create');

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Gestionnaires de plateforme</h2>
          <div class="a-droite">${creable ? '<button type="button" class="principal" id="nouveau-gestionnaire">+ Créer un gestionnaire</button>' : ''}</div>
        </div>
        <p class="aide">Un gestionnaire ne dispose d’aucun droit par défaut. Chaque permission est accordée nommément par l’administrateur général.</p>
        ${tableau([
          { titre: 'Gestionnaire', cle: 'display_name', rendu: (l) => `<strong>${echapper(l.display_name)}</strong><br><span class="mono" style="color:#94a3b8">${echapper(l.username || l.email || '')}</span>` },
          { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
          { titre: 'Permissions', cle: 'granted_count', classe: 'nombre',
            rendu: (l) => (Number(l.granted_count) === 0
              ? '<span class="etat suspendu">Aucun droit</span>'
              : `<strong>${Number(l.granted_count)}</strong>`) },
          { titre: 'Sessions', cle: 'active_sessions', classe: 'nombre' },
          { titre: 'Dernière connexion', cle: 'last_login_at', rendu: (l) => dateHeure(l.last_login_at) },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => `<button type="button" class="petit" data-ouvrir="${l.id}">Ouvrir</button>` },
        ], liste, { messageVide: 'Aucun gestionnaire pour le moment.' })}
      </div>
      <div class="bloc" id="panneau-gestionnaire" hidden></div>`;

    document.getElementById('nouveau-gestionnaire')?.addEventListener('click', () => formulaireGestionnaire(null, catalogue));
    zone().querySelectorAll('[data-ouvrir]').forEach((bouton) => {
      bouton.addEventListener('click', () => ficheGestionnaire(bouton.dataset.ouvrir, catalogue));
    });
  }

  async function ficheGestionnaire(id, catalogue) {
    const g = await API.get(`/api/admin/managers/${id}`);
    const panneau = document.getElementById('panneau-gestionnaire');
    const cochees = new Set(g.permissions.filter((p) => p.allowed).map((p) => p.permission_code));
    const parCategorie = catalogue.reduce((groupes, permission) => {
      (groupes[permission.category] ||= []).push(permission);
      return groupes;
    }, {});
    const moiMeme = Admin.etat.moi.id === id;

    panneau.hidden = false;
    panneau.innerHTML = `
      <div class="bloc-entete"><h2>${echapper(g.display_name)}</h2> ${etat(g.status)}
        <div class="a-droite"><button type="button" class="secondaire petit" id="fermer-panneau">Fermer</button></div></div>
      <dl class="detail-liste" style="margin-bottom:16px">
        <div><dt>Identifiant</dt><dd class="mono">${echapper(g.username || '—')}</dd></div>
        <div><dt>E-mail</dt><dd>${echapper(g.email || '—')}</dd></div>
        <div><dt>Téléphone</dt><dd>${echapper(g.phone || '—')}</dd></div>
        <div><dt>Dernière connexion</dt><dd>${dateHeure(g.last_login_at)}</dd></div>
        <div><dt>Mot de passe</dt><dd>${g.must_change_password ? 'À changer à la prochaine connexion' : 'À jour'}</dd></div>
      </dl>
      <div class="modale-actions" style="justify-content:flex-start;padding-bottom:16px">
        ${Admin.etat.isAdmin && peut('managers.edit') ? `<button type="button" class="secondaire" id="modifier-gestionnaire">Modifier ses informations</button>` : ''}
        ${peut('managers.suspend') && g.status === 'active' ? '<button type="button" class="danger" data-statut="suspended">Suspendre</button>' : ''}
        ${peut('managers.suspend') && g.status === 'suspended' ? '<button type="button" class="principal" data-statut="active">Réactiver</button>' : ''}
        ${Admin.etat.isAdmin ? '<button type="button" class="secondaire" id="reinitialiser-acces">Réinitialiser son accès</button>' : ''}
      </div>

      <h3 style="font-size:.95rem;margin:0 0 4px">Permissions</h3>
      ${moiMeme
        ? '<p class="aide">Vous ne pouvez pas modifier vos propres permissions.</p>'
        : `<p class="aide">Cochez exactement ce que ce gestionnaire peut faire. Rien n’est accordé par défaut.${Admin.etat.isAdmin ? '' : ' Vous ne pouvez accorder que les permissions que vous détenez.'}</p>`}
      <form id="formulaire-permissions">
        ${Object.entries(parCategorie).map(([categorie, permissions]) => `
          <fieldset style="border:1px solid var(--bord);border-radius:12px;padding:12px 14px;margin:0 0 12px">
            <legend style="font-size:.78rem;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8;padding:0 6px">${echapper(categorie)}</legend>
            ${permissions.map((permission) => `
              <label style="display:flex;gap:10px;align-items:flex-start;padding:7px 0">
                <input type="checkbox" name="permission" value="${echapper(permission.code)}"
                  ${cochees.has(permission.code) ? 'checked' : ''} ${moiMeme ? 'disabled' : ''} style="width:18px;height:18px;margin-top:2px">
                <span style="font-size:.9rem">${echapper(permission.label)}<br><small style="color:#94a3b8">${echapper(permission.description || '')}</small></span>
              </label>`).join('')}
          </fieldset>`).join('')}
        <p class="message" id="message-permissions" role="status"></p>
        ${moiMeme ? '' : '<button type="submit" class="principal" id="enregistrer-permissions">Enregistrer les permissions</button>'}
      </form>

      <h3 style="font-size:.95rem;margin:20px 0 8px">Activité récente</h3>
      ${tableau([
        { titre: 'Date', cle: 'occurred_at', rendu: (l) => dateHeure(l.occurred_at) },
        { titre: 'Action', cle: 'action', rendu: (l) => `<span class="mono">${echapper(l.action)}</span>` },
        { titre: 'Détail', cle: 'summary' },
      ], g.history, { messageVide: 'Aucune activité enregistrée.' })}
    `;

    document.getElementById('fermer-panneau').onclick = () => { panneau.hidden = true; };
    document.getElementById('formulaire-permissions')?.addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const cocheesMaintenant = [...document.querySelectorAll('input[name="permission"]:checked')].map((c) => c.value);
      const ajouts = cocheesMaintenant.filter((p) => !cochees.has(p));
      const retraits = [...cochees].filter((p) => !cocheesMaintenant.includes(p));
      const accord = await confirmer({
        titre: 'Modifier les permissions ?',
        texte: `Ajout : ${ajouts.length}, retrait : ${retraits.length}. L’effet est immédiat, sans déconnexion du gestionnaire.`,
        libelle: 'Appliquer', danger: false,
      });
      if (!accord) return;
      try {
        await API.put(`/api/admin/managers/${id}/permissions`, { permissions: cocheesMaintenant });
        message(document.getElementById('message-permissions'), `Permissions enregistrées (+${ajouts.length} / −${retraits.length}).`, 'succes');
        Admin.rafraichirAnnonces();
        setTimeout(() => ficheGestionnaire(id, catalogue), 900);
      } catch (erreur) {
        message(document.getElementById('message-permissions'), erreur.message, 'erreur');
      }
    });

    document.querySelectorAll('[data-statut]').forEach((bouton) => {
      bouton.onclick = async () => {
        const statut = bouton.dataset.statut;
        const accord = await confirmer(statut === 'suspended'
          ? { titre: 'Suspendre ce gestionnaire ?', texte: 'Ses sessions sont fermées immédiatement. Il pourra être réactivé.', libelle: 'Suspendre', motif: true }
          : { titre: 'Réactiver ce gestionnaire ?', texte: 'Il pourra à nouveau se connecter avec ses permissions actuelles.', libelle: 'Réactiver', danger: false });
        if (!accord) return;
        await executer(bouton, () => API.post(`/api/admin/managers/${id}/status`, { status: statut, reason: accord.motif || '' }));
        await gestionnaires();
        setTimeout(() => ficheGestionnaire(id, catalogue), 300);
      };
    });

    document.getElementById('reinitialiser-acces')?.addEventListener('click', async () => {
      const accord = await confirmer({
        titre: 'Réinitialiser l’accès ?',
        texte: 'Un mot de passe temporaire est généré. Toutes ses sessions sont fermées et il devra choisir un nouveau mot de passe à la connexion.',
        libelle: 'Réinitialiser', danger: true,
      });
      if (!accord) return;
      const generateur = () => `Md-${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 6).toUpperCase()}!9`;
      const motDePasse = generateur();
      try {
        await API.post(`/api/admin/managers/${id}/reset-access`, { password: motDePasse });
        alert(`Accès réinitialisé.\n\nMot de passe temporaire : ${motDePasse}\n\nCommuniquez-le au gestionnaire : il devra le changer à sa première connexion.`);
        await gestionnaires();
        setTimeout(() => ficheGestionnaire(id, catalogue), 300);
      } catch (erreur) { alert(erreur.message); }
    });

    document.getElementById('modifier-gestionnaire')?.addEventListener('click', () => formulaireGestionnaire(g, catalogue));
  }

  function formulaireGestionnaire(g, catalogue) {
    const panneau = document.getElementById('panneau-gestionnaire');
    const creation = !g;
    panneau.hidden = false;
    panneau.innerHTML = `
      <div class="bloc-entete"><h2>${creation ? 'Créer un gestionnaire' : 'Modifier le gestionnaire'}</h2>
        <div class="a-droite"><button type="button" class="secondaire petit" id="annuler-formulaire">Annuler</button></div></div>
      <form class="formulaire" id="formulaire-gestionnaire" novalidate>
        <div class="duo">
          <label class="champ"><span>Nom</span><input name="firstName" required maxlength="80" value="${creation ? '' : echapper((g.display_name || '').split(' ').slice(1).join(' '))}"></label>
          <label class="champ"><span>Prénom</span><input name="lastName" required maxlength="80" value="${creation ? '' : echapper((g.display_name || '').split(' ')[0])}"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Téléphone</span><input name="phone" inputmode="tel" maxlength="30" value="${creation ? '' : echapper(g.phone || '')}"></label>
          <label class="champ"><span>Identifiant de connexion</span><input name="username" autocapitalize="none" spellcheck="false" ${creation ? 'required' : ''} value="${creation ? '' : echapper(g.username || '')}"></label>
        </div>
        <label class="champ"><span>E-mail (facultatif)</span><input name="email" type="email" value="${creation ? '' : echapper(g.email || '')}"></label>
        ${creation ? champMotDePasse({ id: 'mot-de-passe-gestionnaire', label: 'Mot de passe initial',
          aide: '12 caractères minimum, avec majuscule, minuscule et chiffre. Le gestionnaire devra le changer à sa première connexion.' }) : ''}
        ${creation ? `<label class="champ"><span>Statut du compte</span>
          <select name="status"><option value="active">Actif</option><option value="pending">En attente</option><option value="suspended">Suspendu</option></select></label>` : ''}
        <p class="message" id="message-formulaire" role="alert"></p>
        <div class="modale-actions" style="justify-content:flex-start">
          <button type="submit" class="principal">${creation ? 'Créer le gestionnaire' : 'Enregistrer'}</button>
        </div>
      </form>`;
    brancherOeils(panneau);
    document.getElementById('annuler-formulaire').onclick = () => { panneau.hidden = true; };

    document.getElementById('formulaire-gestionnaire').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const formulaire = evenement.currentTarget;
      const valeurs = Object.fromEntries(new FormData(formulaire).entries());
      const zoneMessage = document.getElementById('message-formulaire');
      effacerMessage(zoneMessage);
      if (!valeurs.firstName?.trim() || !valeurs.lastName?.trim()) { message(zoneMessage, 'Nom et prénom sont obligatoires.'); return; }
      if (creation && !valeurs.username && !valeurs.email) { message(zoneMessage, 'Indiquez un identifiant de connexion ou un e-mail.'); return; }
      if (creation && (valeurs.password || '').length < 12) { message(zoneMessage, 'Le mot de passe doit faire au moins 12 caractères.'); return; }
      const bouton = formulaire.querySelector('button[type=submit]');
      bouton.disabled = true;
      try {
        if (creation) {
          await API.post('/api/admin/managers', {
            firstName: valeurs.firstName, lastName: valeurs.lastName, phone: valeurs.phone,
            username: valeurs.username, email: valeurs.email, password: valeurs.password,
            status: valeurs.status, permissions: [],
          });
          await gestionnaires();
          alert('Gestionnaire créé. Aucune permission n’est accordée : ouvrez sa fiche pour les attribuer.');
        } else {
          await API.patch(`/api/admin/managers/${g.id}`, {
            displayName: `${valeurs.lastName} ${valeurs.firstName}`.trim(), phone: valeurs.phone,
            username: valeurs.username, email: valeurs.email,
          });
          await gestionnaires();
        }
      } catch (erreur) {
        message(zoneMessage, erreur.message);
      } finally { bouton.disabled = false; }
    });
  }

  // ================================================================ QR ET SCANS
  async function qr() {
    const donnees = await API.get('/api/admin/qr?limit=200');
    const taux = donnees.totals.scans_bruts
      ? Math.round((donnees.totals.visiteurs_uniques / donnees.totals.scans_bruts) * 100) : 0;

    zone().innerHTML = `
      <div class="grille-indicateurs">
        <div class="indicateur"><div class="libelle">QR générés</div><div class="valeur">${donnees.totals.qr_total}</div><div class="detail">${donnees.totals.qr_actifs} actif(s)</div></div>
        <div class="indicateur accent"><div class="libelle">Visiteurs uniques</div><div class="valeur">${donnees.totals.visiteurs_uniques}</div><div class="detail">scans réels</div></div>
        <div class="indicateur"><div class="libelle">Scans bruts</div><div class="valeur">${donnees.totals.scans_bruts}</div><div class="detail">total enregistré</div></div>
        <div class="indicateur"><div class="libelle">Taux de visite utile</div><div class="valeur">${taux} %</div>
          <div class="barre-progression" style="margin-top:8px"><span style="width:${taux}%"></span></div></div>
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Tous les QR codes</h2>
          <div class="a-droite">
            <label class="champ" style="margin:0"><span class="sr-only">Filtrer</span>
              <select id="filtre-etablissement"><option value="">Tous les établissements</option>
                ${donnees.venues.map((v) => `<option value="${v.id}">${echapper(v.name)}</option>`).join('')}</select></label>
          </div>
        </div>
        <p class="aide">Un scan compte une ouverture de menu par visiteur distinct : recharger la page ne crée pas un nouveau scan.</p>
        ${tableau([
          { titre: 'Code', cle: 'public_code', rendu: (l) => `<span class="mono">${echapper(l.public_code)}</span><br>
              <span style="color:#94a3b8;font-size:.78rem">${echapper(l.label || '')}</span>` },
          { titre: 'Établissement', cle: 'venue_name', rendu: (l) => `${echapper(l.venue_name)}<br><span style="color:#94a3b8;font-size:.78rem">${echapper(l.owner_name)}</span>` },
          { titre: 'Type', cle: 'kind', rendu: (l) => etat(l.kind, l.kind === 'table' ? 'Table' : l.kind) },
          { titre: 'Créé le', cle: 'created_at', rendu: (l) => dateJour(l.created_at) },
          { titre: 'Statut', cle: 'is_active', rendu: (l) => (l.is_active ? etat('active', 'Actif') : etat('archived', 'Désactivé')) },
          { titre: 'Visiteurs', cle: 'unique_visitors', classe: 'nombre' },
          { titre: 'Scans bruts', cle: 'raw_scans', classe: 'nombre' },
          { titre: 'Dernier scan', cle: 'last_scan_at', rendu: (l) => dateHeure(l.last_scan_at) },
        ], donnees.data, { messageVide: 'Aucun QR code généré pour le moment.' })}
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Établissements les plus actifs</h2></div>
        <p class="aide">Classement sur les visiteurs uniques, pas sur les scans bruts.</p>
        ${tableau([
          { titre: 'Établissement', cle: 'name', rendu: (l) => `<strong>${echapper(l.name)}</strong><br><span style="color:#94a3b8;font-size:.78rem">${echapper(l.owner_name)}</span>` },
          { titre: 'Ville', cle: 'city' },
          { titre: 'QR actifs', cle: 'qr_actifs', classe: 'nombre' },
          { titre: 'Visiteurs uniques', cle: 'visiteurs_uniques', classe: 'nombre' },
          { titre: 'Scans bruts', cle: 'scans_bruts', classe: 'nombre' },
        ], donnees.ranking, { messageVide: 'Aucun établissement.' })}
      </div>`;

    document.getElementById('filtre-etablissement').addEventListener('change', async (evenement) => {
      const venueId = evenement.target.value;
      const filtre = await API.get(`/api/admin/qr?limit=200${venueId ? `&venueId=${venueId}` : ''}`);
      await qr();
      document.getElementById('filtre-etablissement').value = venueId;
      if (venueId) {
        // On remplace uniquement le tableau par le résultat filtré.
        const bloc = zone().querySelectorAll('.bloc')[0];
        const tableauFiltre = document.createElement('div');
        tableauFiltre.innerHTML = tableau([
          { titre: 'Code', cle: 'public_code', rendu: (l) => `<span class="mono">${echapper(l.public_code)}</span>` },
          { titre: 'Établissement', cle: 'venue_name' },
          { titre: 'Visiteurs', cle: 'unique_visitors', classe: 'nombre' },
          { titre: 'Scans bruts', cle: 'raw_scans', classe: 'nombre' },
          { titre: 'Statut', cle: 'is_active', rendu: (l) => (l.is_active ? etat('active', 'Actif') : etat('archived', 'Désactivé')) },
        ], filtre.data, { messageVide: 'Aucun QR pour cet établissement.' });
        const dernierTableau = bloc.querySelector('.tableau-enveloppe, .vide');
        if (dernierTableau) dernierTableau.replaceWith(tableauFiltre.firstElementChild);
      }
    });
  }

  // ================================================================ ANNONCES
  async function annonces() {
    const liste = await API.get('/api/admin/announcements');
    const etablissements = await API.get('/api/admin/merchants?limit=200');

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Annonces</h2>
          <div class="a-droite"><button type="button" class="principal" id="nouvelle-annonce">+ Nouvelle annonce</button></div>
        </div>
        <p class="aide">Une annonce publiée est visible par le public choisi et dans l'espace des comptes concernés. Le suivi indique combien de destinataires l'ont consultée.</p>
        ${tableau([
          { titre: 'Titre', cle: 'title', rendu: (l) => `<strong>${echapper(l.title)}</strong><br><span style="color:#94a3b8;font-size:.78rem">${echapper((l.body || '').slice(0, 70))}${(l.body || '').length > 70 ? '…' : ''}</span>` },
          { titre: 'Public', cle: 'audience', rendu: (l) => echapper({ merchants: 'Tous les marchands', managers: 'Gestionnaires', selected_venues: `Établissements (${l.venue_count})` }[l.audience]) },
          { titre: 'Statut', cle: 'status', rendu: (l) => (l.expired ? etat('expired', 'Expirée') : etat(l.status)) },
          { titre: 'Publication', cle: 'published_at', rendu: (l) => (l.published_at ? dateHeure(l.published_at) : '—') },
          { titre: 'Expiration', cle: 'expires_at', rendu: (l) => (l.expires_at ? dateHeure(l.expires_at) : 'sans limite') },
          { titre: 'Lues', cle: 'read_count', classe: 'nombre' },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => `<button type="button" class="petit" data-annonce="${l.id}">Ouvrir</button>` },
        ], liste, { messageVide: 'Aucune annonce. Créez la première.' })}
      </div>
      <div id="panneau-annonce"></div>`;

    document.getElementById('nouvelle-annonce').onclick = () => formulaireAnnonce(null, etablissements?.data || []);
    zone().querySelectorAll('[data-annonce]').forEach((bouton) => {
      bouton.addEventListener('click', () => formulaireAnnonce(bouton.dataset.annonce, etablissements?.data || []));
    });
  }

  async function formulaireAnnonce(id, etablissements) {
    const annonce = id ? await API.get(`/api/admin/announcements/${id}`) : null;
    const panneau = document.getElementById('panneau-annonce');
    const choisies = new Set((annonce?.venues || []).map((v) => v.id));
    panneau.innerHTML = `<div class="bloc">
      <div class="bloc-entete"><h2>${annonce ? echapper(annonce.title) : 'Nouvelle annonce'}</h2>
        ${annonce ? `<span class="badge-nombre">${annonce.read_count} / ${annonce.audience_size} destinataire(s) l'ont lue</span>` : ''}
        <div class="a-droite"><button type="button" class="secondaire petit" id="fermer-annonce">Fermer</button></div></div>
      <form class="formulaire" id="formulaire-annonce">
        <label class="champ"><span>Titre</span><input name="title" required maxlength="120" value="${annonce ? echapper(annonce.title) : ''}"></label>
        <label class="champ"><span>Contenu</span><textarea name="body" rows="5" required>${annonce ? echapper(annonce.body) : ''}</textarea></label>
        <label class="champ"><span>Image (facultatif)</span><input name="imageUrl" placeholder="https://… ou /icons/…" value="${annonce ? echapper(annonce.image_url) : ''}">
          <small>Adresse https ou chemin local. Laisser vide pour une annonce sans image.</small></label>
        <div class="duo">
          <label class="champ"><span>Date de publication</span><input name="publishedAt" type="datetime-local" value="${annonce?.published_at ? new Date(annonce.published_at).toISOString().slice(0, 16) : ''}"></label>
          <label class="champ"><span>Date d'expiration (facultatif)</span><input name="expiresAt" type="datetime-local" value="${annonce?.expires_at ? new Date(annonce.expires_at).toISOString().slice(0, 16) : ''}"></label>
        </div>
        <label class="champ"><span>Public concerné</span>
          <select name="audience" id="audience">
            <option value="merchants" ${annonce?.audience === 'merchants' ? 'selected' : ''}>Tous les marchands</option>
            <option value="managers" ${annonce?.audience === 'managers' ? 'selected' : ''}>Gestionnaires</option>
            <option value="selected_venues" ${annonce?.audience === 'selected_venues' ? 'selected' : ''}>Certains établissements</option>
          </select></label>
        <div id="choix-etablissements" ${annonce?.audience === 'selected_venues' ? '' : 'hidden'}>
          <span style="font-size:.82rem;color:var(--texte-doux)">Établissements destinataires</span>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:6px;margin-top:8px">
            ${etablissements.map((v) => `<label style="display:flex;gap:8px;align-items:center;font-size:.88rem">
              <input type="checkbox" name="venueIds" value="${v.id}" ${choisies.has(v.id) ? 'checked' : ''} style="width:17px;height:17px"> ${echapper(v.name)}</label>`).join('')}
          </div>
        </div>
        <label class="champ"><span>Statut</span>
          <select name="status">
            <option value="draft" ${annonce?.status === 'draft' ? 'selected' : ''}>Brouillon</option>
            <option value="published" ${annonce?.status === 'published' ? 'selected' : ''}>Publiée</option>
            <option value="archived" ${annonce?.status === 'archived' ? 'selected' : ''}>Archivée</option>
          </select></label>
        <p class="message" id="message-annonce" role="alert"></p>
        <div class="modale-actions" style="justify-content:flex-start">
          <button type="submit" class="principal">${annonce ? 'Enregistrer' : 'Créer l’annonce'}</button>
          ${annonce && annonce.status !== 'archived' ? '<button type="button" class="secondaire" id="archiver-annonce">Archiver</button>' : ''}
        </div>
      </form>
      ${annonce ? `<h3 style="font-size:.95rem;margin:20px 0 8px">Consultations (${annonce.readers.length})</h3>
        ${tableau([{ titre: 'Destinataire', cle: 'display_name' }, { titre: 'Lu le', cle: 'read_at', rendu: (l) => dateHeure(l.read_at) }],
          annonce.readers, { messageVide: 'Personne n’a encore consulté cette annonce.' })}` : ''}
    </div>`;

    document.getElementById('fermer-annonce').onclick = () => { panneau.innerHTML = ''; };
    document.getElementById('audience').onchange = (evenement) => {
      document.getElementById('choix-etablissements').hidden = evenement.target.value !== 'selected_venues';
    };
    document.getElementById('archiver-annonce')?.addEventListener('click', async () => {
      const accord = await confirmer({ titre: 'Archiver cette annonce ?', texte: 'Elle ne sera plus affichée aux destinataires. Les consultations déjà enregistrées sont conservées.', libelle: 'Archiver' });
      if (!accord) return;
      await API.post(`/api/admin/announcements/${id}/archive`);
      await annonces();
    });
    document.getElementById('formulaire-annonce').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const formulaire = evenement.currentTarget;
      const valeurs = Object.fromEntries(new FormData(formulaire).entries());
      const zoneMessage = document.getElementById('message-annonce');
      const venueIds = [...formulaire.querySelectorAll('input[name="venueIds"]:checked')].map((c) => c.value);
      const corps = {
        title: valeurs.title, body: valeurs.body, imageUrl: valeurs.imageUrl,
        audience: valeurs.audience, status: valeurs.status,
        publishedAt: valeurs.publishedAt ? new Date(valeurs.publishedAt).toISOString() : null,
        expiresAt: valeurs.expiresAt ? new Date(valeurs.expiresAt).toISOString() : null,
        venueIds,
      };
      const bouton = formulaire.querySelector('button[type=submit]');
      bouton.disabled = true;
      try {
        if (annonce) await API.patch(`/api/admin/announcements/${id}`, corps);
        else await API.post('/api/admin/announcements', corps);
        await annonces();
      } catch (erreur) {
        message(zoneMessage, erreur.message, 'erreur');
      } finally { bouton.disabled = false; }
    });
  }

  // ================================================================ HISTORIQUE
  async function historique(parametres) {
    const requete = new URLSearchParams((parametres && parametres[0]) || '');
    const filtres = {
      search: requete.get('recherche') || '', action: requete.get('action') || '',
      result: requete.get('resultat') || '', from: requete.get('du') || '', to: requete.get('au') || '',
    };
    const donnees = await API.get(`/api/admin/activity?${new URLSearchParams(filtres)}`);

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Journal d'activité</h2>
          <div class="a-droite">
            <button type="button" class="secondaire petit" id="exporter">Exporter (CSV)</button>
          </div>
        </div>
        <p class="aide">Journal immuable : aucune entrée ne peut être modifiée ni supprimée, même par un administrateur. Chaque ligne indique qui, quoi, sur quoi, quand et avec quel résultat.</p>
        <form class="filtres" id="filtres-historique">
          <label class="champ"><span>Rechercher</span><input name="recherche" type="search" value="${echapper(filtres.search)}" placeholder="Acteur ou détail"></label>
          <label class="champ"><span>Action</span>
            <select name="action"><option value="">Toutes</option>
              ${donnees.filters.actions.map((a) => `<option value="${echapper(a.action)}" ${filtres.action === a.action ? 'selected' : ''}>${echapper(a.action)} (${a.n})</option>`).join('')}
            </select></label>
          <label class="champ"><span>Résultat</span>
            <select name="resultat"><option value="">Tous</option>
              <option value="succes" ${filtres.result === 'succes' ? 'selected' : ''}>Réussi</option>
              <option value="refus" ${filtres.result === 'refus' ? 'selected' : ''}>Refusé</option>
            </select></label>
          <label class="champ"><span>Du</span><input name="du" type="date" value="${echapper(filtres.from.slice(0, 10))}"></label>
          <label class="champ"><span>Au</span><input name="au" type="date" value="${echapper(filtres.to.slice(0, 10))}"></label>
          <button type="submit" class="principal">Filtrer</button>
        </form>
        ${tableau([
          { titre: 'Date', cle: 'occurred_at', rendu: (l) => dateHeure(l.occurred_at) },
          { titre: 'Utilisateur', cle: 'actor_label', rendu: (l) => `${echapper(l.actor_label || 'système')}<br><span style="color:#94a3b8;font-size:.76rem">${echapper(l.actor_role || '')}</span>` },
          { titre: 'Action', cle: 'action', rendu: (l) => `<span class="mono">${echapper(l.action)}</span>` },
          { titre: 'Cible', cle: 'entity_type', rendu: (l) => echapper(`${l.entity_type || ''}${l.venue_name ? ` · ${l.venue_name}` : ''}`) },
          { titre: 'Résultat', cle: 'resultat', rendu: (l) => (l.resultat === 'refus' ? etat('refused', 'Refusé') : etat('active', 'Succès')) },
          { titre: 'Détail', cle: 'summary' },
        ], donnees.data, { messageVide: 'Aucune activité ne correspond à ces filtres.' })}
      </div>`;

    document.getElementById('filtres-historique').addEventListener('submit', (evenement) => {
      evenement.preventDefault();
      const donneesForm = new FormData(evenement.currentTarget);
      const parametresRequete = new URLSearchParams();
      for (const [cle, valeur] of donneesForm.entries()) if (valeur) parametresRequete.set(cle, valeur);
      window.location.hash = `#/historique?${parametresRequete.toString()}`;
    });

    document.getElementById('exporter').addEventListener('click', async (evenement) => {
      const bouton = evenement.currentTarget;
      bouton.disabled = true;
      try {
        const exporte = await API.get(`/api/admin/activity/export.csv?${new URLSearchParams(filtres)}`);
        const blob = new Blob([`\ufeff${exporte.csv}`], { type: 'text/csv;charset=utf-8' });
        const lien = document.createElement('a');
        lien.href = URL.createObjectURL(blob);
        lien.download = exporte.filename;
        lien.click();
        URL.revokeObjectURL(lien.href);
      } catch (erreur) { alert(erreur.message); } finally { bouton.disabled = false; }
    });
  }

  // ================================================================ PARAMÈTRES
  async function parametres(parametres) {
    const donnees = await API.get('/api/admin/settings');
    const valeurs = donnees.values;
    const onglet = (parametres && parametres[0]) || 'apparence';
    const peutBranding = Admin.etat.isAdmin || peut('settings.branding');
    const peutGeneral = Admin.etat.isAdmin || peut('settings.general');

    const section = {
      apparence: peutBranding ? `
        <form class="formulaire" id="formulaire-apparence">
          <div class="duo">
            <label class="champ"><span>Nom de la plateforme</span><input name="brand.name" maxlength="40" value="${echapper(valeurs['brand.name'])}"></label>
            <label class="champ"><span>Logo (URL ou chemin local)</span><input name="brand.logo_url" value="${echapper(valeurs['brand.logo_url'])}"></label>
          </div>

          <h3 style="margin:22px 0 4px">Couleurs de l’application</h3>
          <p class="aide" style="margin:0 0 12px">Ces couleurs s’appliquent à <strong>toutes</strong> les interfaces :
            administration, espace marchand, espace du personnel et pages ouvertes par le QR code.
            Le marchand ne peut pas les remplacer ; il garde son logo et ses photos.</p>
          <div class="duo">
            <label class="champ"><span>Fond principal</span>
              <div style="display:flex;gap:8px;align-items:center">
                <input name="brand.background_color" id="couleur-fond" value="${echapper(valeurs['brand.background_color'])}"
                       pattern="^#[0-9a-fA-F]{6}$" data-palette style="flex:1">
                <input type="color" value="${echapper(valeurs['brand.background_color'])}" data-pour="couleur-fond"
                       aria-label="Choisir le fond principal" style="width:48px;padding:2px">
              </div></label>
            <label class="champ"><span>Couleur des boutons et accents</span>
              <div style="display:flex;gap:8px;align-items:center">
                <input name="brand.accent_color" id="couleur-accent" value="${echapper(valeurs['brand.accent_color'])}"
                       pattern="^#[0-9a-fA-F]{6}$" data-palette style="flex:1">
                <input type="color" value="${echapper(valeurs['brand.accent_color'])}" data-pour="couleur-accent"
                       aria-label="Choisir la couleur d’accent" style="width:48px;padding:2px">
              </div></label>
          </div>
          <div class="duo">
            <label class="champ"><span>Couleur des prix</span>
              <div style="display:flex;gap:8px;align-items:center">
                <input name="brand.price_color" id="couleur-prix" value="${echapper(valeurs['brand.price_color'])}"
                       pattern="^#[0-9a-fA-F]{6}$" data-palette style="flex:1">
                <input type="color" value="${echapper(valeurs['brand.price_color'])}" data-pour="couleur-prix"
                       aria-label="Choisir la couleur des prix" style="width:48px;padding:2px">
              </div></label>
            <div class="champ"><span>Lisibilité</span>
              <p class="aide" id="diagnostic-contraste" style="margin-top:8px">—</p></div>
          </div>

          <h3 style="margin:18px 0 6px">Aperçu avant validation</h3>
          <p class="aide" style="margin:0 0 10px">Rien n’est enregistré tant que vous n’avez pas cliqué sur
            « Appliquer à toute l’application ». « Annuler » revient aux couleurs actuelles.</p>
          <div id="apercu-palette" class="apercu-palette" aria-live="polite"></div>

          <div class="duo">
            <label class="champ"><span>E-mail de contact</span><input name="contact.email" type="email" value="${echapper(valeurs['contact.email'])}"></label>
            <label class="champ"><span>Téléphone de contact</span><input name="contact.phone" value="${echapper(valeurs['contact.phone'])}"></label>
          </div>
          <label class="champ"><span>Adresse</span><input name="contact.address" value="${echapper(valeurs['contact.address'])}"></label>
          <p class="message" id="message-apparence" role="status"></p>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button type="submit" class="principal">Appliquer à toute l’application</button>
            <button type="button" class="secondaire" id="annuler-palette">Annuler</button>
          </div>
        </form>` : '<p class="aide">Vous ne disposez pas de la permission « Personnaliser l’application ».</p>',

      general: peutGeneral ? `
        <form class="formulaire" id="formulaire-general">
          <div class="duo">
            <label class="champ"><span>Style des prix</span>
              <select name="commerce.price_style">
                <option value="rouge_italique" ${valeurs['commerce.price_style'] === 'rouge_italique' ? 'selected' : ''}>Rouge italique (défaut)</option>
                <option value="rouge" ${valeurs['commerce.price_style'] === 'rouge' ? 'selected' : ''}>Rouge simple</option>
                <option value="standard" ${valeurs['commerce.price_style'] === 'standard' ? 'selected' : ''}>Standard</option>
              </select></label>
            <label class="champ"><span>Devise</span>
              <select name="commerce.currency"><option value="XOF" ${valeurs['commerce.currency'] === 'XOF' ? 'selected' : ''}>F CFA (XOF)</option></select></label>
          </div>
          <p class="message" id="message-general" role="status"></p>
          <div><button type="submit" class="principal">Enregistrer les réglages</button></div>
        </form>` : '<p class="aide">Vous ne disposez pas de la permission « Configurer les paramètres généraux ».</p>',

      securite: donnees.securityVisible ? `
        <form class="formulaire" id="formulaire-securite">
          <div class="duo">
            <label class="champ"><span>Déconnexion après inactivité (minutes)</span>
              <input name="security.session_idle_minutes" type="number" min="1" max="1440" value="${echapper(valeurs['security.session_idle_minutes'])}"></label>
            <label class="champ"><span>Durée maximale d'une session (heures)</span>
              <input name="security.session_max_hours" type="number" min="1" max="1440" value="${echapper(valeurs['security.session_max_hours'])}"></label>
          </div>
          <div class="duo">
            <label class="champ"><span>Tentatives avant verrouillage</span>
              <input name="security.max_login_attempts" type="number" min="1" max="100" value="${echapper(valeurs['security.max_login_attempts'])}"></label>
            <label class="champ"><span>Durée du verrouillage (minutes)</span>
              <input name="security.lock_minutes" type="number" min="1" max="1440" value="${echapper(valeurs['security.lock_minutes'])}"></label>
          </div>
          <p class="aide">Ces réglages s'appliquent aux nouvelles tentatives de connexion. Les sessions en cours ne sont pas fermées.</p>
          <p class="message" id="message-securite" role="status"></p>
          <div><button type="submit" class="principal">Enregistrer la sécurité</button></div>
        </form>` : '<p class="aide">Les paramètres de sécurité sont réservés à l’administrateur général.</p>',
    };

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete"><h2>Paramètres de la plateforme</h2></div>
        <div class="onglets">
          ${peutBranding ? `<button type="button" data-onglet="apparence" class="${onglet === 'apparence' ? 'actif' : ''}">Apparence &amp; contact</button>` : ''}
          ${peutGeneral ? `<button type="button" data-onglet="general" class="${onglet === 'general' ? 'actif' : ''}">Réglages généraux</button>` : ''}
          ${donnees.securityVisible ? `<button type="button" data-onglet="securite" class="${onglet === 'securite' ? 'actif' : ''}">Sécurité</button>` : ''}
        </div>
        <div id="panneau-parametres">${section[onglet] || section.apparence || section.general || section.securite}</div>
      </div>`;

    zone().querySelectorAll('[data-onglet]').forEach((bouton) => {
      bouton.addEventListener('click', () => { window.location.hash = `#/parametres/${bouton.dataset.onglet}`; });
    });

    const brancher = (identifiantFormulaire, identifiantMessage, listeChamps, succes) => {
      const formulaire = document.getElementById(identifiantFormulaire);
      if (!formulaire) return;
      formulaire.addEventListener('submit', async (evenement) => {
        evenement.preventDefault();
        const valeursForm = new FormData(formulaire);
        const changements = {};
        for (const champ of listeChamps) {
          const valeur = valeursForm.get(champ);
          if (valeur !== null && valeur !== '') {
            changements[champ] = champ.startsWith('security.') ? Number(valeur) : valeur;
          }
        }
        const bouton = formulaire.querySelector('button[type=submit]');
        bouton.disabled = true;
        try {
          await API.put('/api/admin/settings', changements);
          message(document.getElementById(identifiantMessage), succes, 'succes');
          const branding = await API.get('/api/public/settings');
          document.documentElement.style.setProperty('--accent', branding.accentColor);
          document.documentElement.style.setProperty('--fond', branding.backgroundColor);
          document.getElementById('marque-nom').textContent = branding.name;
        } catch (erreur) {
          message(document.getElementById(identifiantMessage), erreur.message, 'erreur');
        } finally { bouton.disabled = false; }
      });
    };
    // ---- Aperçu des couleurs : cinq écrans réels, dessinés avec la palette en cours de saisie.
    const apercu = document.getElementById('apercu-palette');
    const champDiagnostic = document.getElementById('diagnostic-contraste');
    const lirePalette = () => ({
      fond: document.getElementById('couleur-fond')?.value || '#0f172a',
      accent: document.getElementById('couleur-accent')?.value || '#f59e0b',
      prix: document.getElementById('couleur-prix')?.value || '#dc2626',
    });
    const estHex = (v) => /^#[0-9a-fA-F]{6}$/.test(String(v));

    /** Teintes dérivées : mêmes règles que public/charte.js, pour que l'aperçu ne mente pas. */
    function paletteDe({ fond, accent, prix }) {
      const canaux = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
      const versHex = (rgb) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
      const melange = (a, b, part) => {
        const x = canaux(a); const y = canaux(b);
        return versHex(x.map((v, i) => v + (y[i] - v) * part));
      };
      const luminance = (hex) => {
        const canal = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
        const [r, v, b] = canaux(hex);
        return 0.2126 * canal(r) + 0.7152 * canal(v) + 0.0722 * canal(b);
      };
      const contraste = (a, b) => {
        const l1 = luminance(a); const l2 = luminance(b);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const sur = (hex) => (contraste(hex, '#111827') >= contraste(hex, '#ffffff') ? '#111827' : '#ffffff');
      const clair = luminance(fond) > 0.45;
      return {
        fond, accent, prix,
        surface: melange(fond, clair ? '#ffffff' : '#ffffff', clair ? 0.55 : 0.07),
        carte: melange(fond, '#ffffff', clair ? 0.75 : 0.12),
        texte: clair ? '#111827' : '#f1f5f9',
        texteDoux: clair ? '#4b5563' : '#a8b3c4',
        bord: melange(fond, clair ? '#000000' : '#ffffff', 0.16),
        surAccent: sur(accent),
        surPrix: sur(prix),
        contrasteAccent: contraste(accent, fond),
        contrasteTexte: contraste(clair ? '#111827' : '#f1f5f9', fond),
      };
    }

    function dessinerApercu() {
      if (!apercu) return;
      const brut = lirePalette();
      const p = paletteDe({
        fond: estHex(brut.fond) ? brut.fond : '#0f172a',
        accent: estHex(brut.accent) ? brut.accent : '#f59e0b',
        prix: estHex(brut.prix) ? brut.prix : '#dc2626',
      });
      const carte = (titre, contenu) => `<div class="apercu-carte"><div class="apercu-titre">${titre}</div>${contenu}</div>`;
      apercu.innerHTML = `
        <div class="apercu-grille" style="background:${p.fond};color:${p.texte}">
          ${carte('Tableau de bord', `
            <div class="apercu-stat" style="background:${p.carte};border-color:${p.bord}">
              <div style="font-size:22px;font-weight:700">128</div>
              <div style="color:${p.texteDoux};font-size:11px">Commandes du jour</div>
            </div>
            <div style="display:flex;gap:6px;margin-top:8px">
              <span class="apercu-bouton" style="background:${p.accent};color:${p.surAccent}">Voir</span>
              <span class="apercu-bouton" style="background:transparent;color:${p.texte};border:1px solid ${p.bord}">Filtrer</span>
            </div>`)}
          ${carte('Menu et barre latérale', `
            <div style="display:flex;gap:6px">
              <div style="width:38%;background:${p.surface};border-right:1px solid ${p.bord};padding:6px;border-radius:6px">
                <div style="font-size:11px;color:${p.accent};font-weight:600">▦ Tableau</div>
                <div style="font-size:11px;color:${p.texteDoux};margin-top:4px">🏪 Marchands</div>
                <div style="font-size:11px;color:${p.texteDoux};margin-top:4px">▤ QR publics</div>
              </div>
              <div style="flex:1;font-size:11px;color:${p.texteDoux}">Zone de travail</div>
            </div>`)}
          ${carte('Liste de produits', `
            <div style="display:flex;justify-content:space-between;font-size:12px;padding:5px 0;border-bottom:1px solid ${p.bord}">
              <span>Poulet braisé</span><strong style="color:${p.prix}">5 000 FCFA</strong></div>
            <div style="display:flex;justify-content:space-between;font-size:12px;padding:5px 0">
              <span>Bissap</span><strong style="color:${p.prix}">500 FCFA</strong></div>`)}
          ${carte('Page de commande client', `
            <div style="background:${p.carte};border:1px solid ${p.bord};border-radius:8px;padding:8px">
              <div style="font-size:12px;font-weight:600">Maquis Le Baobab</div>
              <div style="font-size:11px;color:${p.texteDoux};margin:3px 0 6px">Table 4 · Bière locale</div>
              <span class="apercu-bouton" style="background:${p.accent};color:${p.surAccent};display:block;text-align:center">Commander</span>
            </div>`)}
          ${carte('Notifications et indicateurs', `
            <div style="display:flex;gap:6px;align-items:center;font-size:11px">
              <span style="background:${p.accent};color:${p.surAccent};border-radius:10px;padding:2px 7px">3 nouvelles</span>
              <span style="color:${p.texteDoux}">commande reçue</span>
            </div>
            <div style="margin-top:8px;font-size:11px;color:${p.texteDoux}">Titres en <strong style="color:${p.texte}">couleur de titre</strong></div>`)}
        </div>`;

      // Diagnostic : ce que le serveur refusera, dit AVANT l'envoi.
      if (champDiagnostic) {
        const soucis = [];
        if (p.contrasteAccent < 3) soucis.push(`Les boutons se confondent avec le fond (contraste ${p.contrasteAccent.toFixed(1)}:1).`);
        if (p.contrasteTexte < 4.5) soucis.push(`Le texte serait difficile à lire sur ce fond (${p.contrasteTexte.toFixed(1)}:1).`);
        champDiagnostic.innerHTML = soucis.length
          ? `<strong style="color:#b45309">À corriger :</strong> ${soucis.map(echapper).join(' ')}`
          : `<strong style="color:#15803d">Lisible.</strong> Contraste boutons ${p.contrasteAccent.toFixed(1)}:1, texte ${p.contrasteTexte.toFixed(1)}:1.`;
      }
    }

    zone().querySelectorAll('[data-palette]').forEach((champ) => {
      champ.addEventListener('input', () => {
        const selecteur = `[data-pour="${champ.id}"]`;
        const pastille = zone().querySelector(selecteur);
        if (pastille && estHex(champ.value)) pastille.value = champ.value;
        dessinerApercu();
      });
    });
    zone().querySelectorAll('[data-pour]').forEach((pastille) => {
      pastille.addEventListener('input', () => {
        const champ = document.getElementById(pastille.dataset.pour);
        if (champ) { champ.value = pastille.value; dessinerApercu(); }
      });
    });
    dessinerApercu();

    /** Annuler : retour exact aux couleurs enregistrées (rechargées depuis le serveur). */
    document.getElementById('annuler-palette')?.addEventListener('click', async () => {
      try {
        const actuel = await API.get('/api/public/settings');
        for (const [id, valeur] of [['couleur-fond', actuel.backgroundColor],
          ['couleur-accent', actuel.accentColor], ['couleur-prix', actuel.priceColor]]) {
          const champ = document.getElementById(id);
          const pastille = document.querySelector(`[data-pour="${id}"]`);
          if (champ) champ.value = valeur;
          if (pastille) pastille.value = valeur;
        }
        dessinerApercu();
        message(document.getElementById('message-apparence'), 'Aperçu annulé : les couleurs enregistrées sont rétablies.', 'succes');
      } catch (erreur) {
        message(document.getElementById('message-apparence'), erreur.message, 'erreur');
      }
    });

    brancher('formulaire-apparence', 'message-apparence',
      ['brand.name', 'brand.logo_url', 'brand.accent_color', 'brand.background_color', 'brand.price_color',
        'contact.email', 'contact.phone', 'contact.address'],
      'Apparence enregistrée.');
    brancher('formulaire-general', 'message-general', ['commerce.price_style', 'commerce.currency'], 'Réglages enregistrés.');
    brancher('formulaire-securite', 'message-securite',
      ['security.session_idle_minutes', 'security.session_max_hours', 'security.max_login_attempts', 'security.lock_minutes'],
      'Paramètres de sécurité enregistrés.');
  }

  // ================================================================ MON COMPTE
  async function monCompte() {
    const [moi, donneesMoi] = await Promise.all([
      API.get('/api/auth/me'),
      API.get('/api/manager/me'),
    ]);
    const annonces = donneesMoi.announcements || [];
    const doitChanger = moi.user.mustChangePassword;

    zone().innerHTML = `
      ${doitChanger ? `<div class="bloc" style="border-color:rgba(245,158,11,.5)">
        <h2 style="margin:0 0 6px">Changement de mot de passe obligatoire</h2>
        <p class="aide" style="margin:0">Votre mot de passe a été créé par un administrateur. Choisissez le vôtre avant de continuer.</p>
      </div>` : ''}

      <div class="bloc">
        <div class="bloc-entete"><h2>Mes informations</h2>${etat(moi.user.status || (Admin.etat.isAdmin ? 'active' : 'active'))}</div>
        <dl class="detail-liste">
          <div><dt>Nom</dt><dd>${echapper(moi.user.displayName)}</dd></div>
          <div><dt>Rôle</dt><dd>${Admin.etat.isAdmin ? 'Administrateur général' : 'Gestionnaire de plateforme'}</dd></div>
          <div><dt>Identifiant</dt><dd class="mono">${echapper(donneesMoi.username || '—')}</dd></div>
          <div><dt>Dernière connexion</dt><dd>${dateHeure(donneesMoi.last_login_at)}</dd></div>
          <div><dt>Permissions (${donneesMoi.permissions.length})</dt>
            <dd style="font-size:.84rem">${donneesMoi.permissions.length
              ? donneesMoi.permissions.map((p) => echapper(p.label)).join(' · ')
              : 'Aucune permission accordée pour le moment.'}</dd></div>
        </dl>
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Changer mon mot de passe</h2></div>
        <form class="formulaire" id="formulaire-mdp">
          ${champMotDePasse({ id: 'mdp-actuel', label: 'Mot de passe actuel', autocomplete: 'current-password' })}
          ${champMotDePasse({ id: 'mdp-nouveau', label: 'Nouveau mot de passe', aide: '12 caractères minimum, avec majuscule, minuscule et chiffre.' })}
          ${champMotDePasse({ id: 'mdp-confirmation', label: 'Confirmer le nouveau mot de passe' })}
          <p class="message" id="message-mdp" role="status"></p>
          <div><button type="submit" class="principal">Enregistrer et me reconnecter</button></div>
        </form>
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Annonces</h2><span class="badge-nombre">${annonces.filter((a) => !a.read).length} non lue(s)</span></div>
        ${annonces.length ? annonces.map((a) => `
          <article style="border:1px solid var(--bord);border-radius:12px;padding:14px;margin-bottom:10px;${a.read ? 'opacity:.75' : ''}">
            <strong>${echapper(a.title)}</strong> ${a.read ? '' : '<span class="etat attente">Nouveau</span>'}
            <p style="margin:6px 0 0;color:var(--texte-doux);font-size:.9rem;white-space:pre-line">${echapper(a.body)}</p>
            ${a.image_url ? `<img src="${echapper(a.image_url)}" alt="" style="max-width:100%;border-radius:10px;margin-top:10px">` : ''}
            <div class="ligne-info" style="margin-top:10px">
              <small style="color:#94a3b8">Publiée le ${dateHeure(a.published_at)}</small>
              ${a.read ? '' : `<button type="button" class="petit" data-lue="${a.id}">Marquer comme lue</button>`}
            </div>
          </article>`).join('') : vide('Aucune annonce pour le moment.')}
      </div>`;

    brancherOeils(document);

    document.querySelectorAll('[data-lue]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        await API.post(`/api/manager/announcements/${bouton.dataset.lue}/read`);
        Admin.rafraichirAnnonces();
        await monCompte();
      });
    });

    document.getElementById('formulaire-mdp').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const zoneMessage = document.getElementById('message-mdp');
      const actuel = document.getElementById('mdp-actuel').value;
      const nouveau = document.getElementById('mdp-nouveau').value;
      const confirmation = document.getElementById('mdp-confirmation').value;
      if (!actuel || !nouveau) { message(zoneMessage, 'Renseignez les deux premiers champs.'); return; }
      if (nouveau !== confirmation) { message(zoneMessage, 'La confirmation ne correspond pas au nouveau mot de passe.'); return; }
      if (nouveau.length < 12) { message(zoneMessage, 'Le nouveau mot de passe doit faire au moins 12 caractères.'); return; }
      const bouton = evenement.currentTarget.querySelector('button[type=submit]');
      bouton.disabled = true;
      try {
        await API.post('/api/auth/change-password', { currentPassword: actuel, newPassword: nouveau });
        message(zoneMessage, 'Mot de passe modifié. Vous allez être redirigé vers la connexion.', 'succes');
        setTimeout(() => window.location.assign('/'), 1200);
      } catch (erreur) {
        message(zoneMessage, erreur.message, 'erreur');
        bouton.disabled = false;
      }
    });
  }

  return { tableauDeBord, marchands, ficheMarchand, gestionnaires, qr, annonces, historique, parametres, monCompte };
})();
