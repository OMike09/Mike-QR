/* Les vues de l'administration. Chaque vue : lit l'API, dessine, branche ses actions.
   Aucune règle de droit n'est décidée ici : les boutons visibles sont un confort, le serveur
   refuse de toute façon ce qui n'est pas autorisé. */

window.Vues = (() => {
  'use strict';

  const { echapper, argent, dateHeure, dateJour, etat, tableau, lignesCliquables, message, effacerMessage,
    confirmer, champMotDePasse, brancherOeils, graphique, vide } = UI;

  const zone = () => Admin.zone();
  // Relit la vue courante avec les mêmes filtres et les permissions de l’API.
  const motDePasseGestionnaireValide = v => typeof v === 'string' && v.length === 8 && /^[!-~]{8}$/.test(v) && /[A-Z]/.test(v) && /[0-9]/.test(v) && /[^A-Za-z0-9]/.test(v);

  function suivreVue(ancre,lire,initial,appliquer){
    let actif=false,signature=JSON.stringify(initial),dirty=false;
    const hash=location.hash,bloc=ancre.closest('.bloc');
    bloc?.addEventListener('input',()=>{dirty=true;});
    const bloque=()=>dirty||document.hidden||!navigator.onLine||bloc?.contains(document.activeElement)||document.querySelector('dialog[open], [aria-modal="true"]');
    const tick=async()=>{
      if(!ancre.isConnected||hash!==location.hash){clearInterval(timer);window.removeEventListener('online',tick);return;}
      if(actif||bloque())return;actif=true;
      try{const data=await lire();const next=JSON.stringify(data);if(ancre.isConnected&&hash===location.hash&&!bloque()&&next!==signature){signature=next;await appliquer(data);}}catch{}finally{actif=false;}
    };
    const timer=setInterval(tick,4000);window.addEventListener('online',tick);
  }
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
  async function tableauDeBord(periode) {
    const hash=window.location.hash;
    const donnees = await API.get('/api/admin/dashboard?'+(periode instanceof URLSearchParams?periode:'days=7'));
    const demandesOg=Admin.etat.isAdmin?await API.get('/api/admin/ogevent/applications').catch(()=>null):null;
    if(window.location.hash!==hash)return;
    const d = donnees;
    const carte = (libelle, valeur, detail, lien, classe = '') => `
      ${lien ? `<a class="indicateur ${classe}" href="${lien}">` : `<div class="indicateur ${classe}">`}
        ${lien ? '<span class="fleche" aria-hidden="true">→</span>' : ''}
        <div class="libelle">${echapper(libelle)}</div>
        <div class="valeur">${valeur}</div>
        <div class="detail">${echapper(detail)}</div>
      ${lien ? '</a>' : '</div>'}`;

    zone().innerHTML = `${demandesOg?`<section class="bloc"><h2>Demandes OrgEvent</h2><p><a href="#/ogevent?creation=1">Ouvrir un compte OrgEvent</a></p><p role="status">${demandesOg.filter(x=>x.status==='pending').length} demande(s) en attente</p>${demandesOg.filter(x=>x.status==='pending').map(x=>`<p><a href="#/compte-fiche/${x.id}">${echapper(x.name)} — ${echapper(x.manager)}</a></p>`).join('')}</section>`:''}
      <p class="aide">Chiffres calculés à l'instant depuis la base (${echapper(dateHeure(d.generatedAt))}). Les indicateurs avec une flèche ouvrent la liste correspondante.</p>

      ${d.orders?`<section aria-labelledby="titre-commandes-dashboard"><h2 id="titre-commandes-dashboard">Commandes</h2><div class="grille-indicateurs grille-commandes">
        ${d.orders?carte('Commandes en attente', d.orders.pending, `${d.orders.pending_24h} reçue(s) dans les dernières 24 h`, '#/tableau-de-bord/commandes-en-attente', 'commandes-prioritaires'):''}
        ${d.orders?.confirmed != null ? carte('Commandes confirmées', d.orders.confirmed, 'Acceptées et en cours de service', '#/tableau-de-bord/commandes-confirmees', 'commandes-confirmees') : ''}
        ${d.orders?carte('Toutes les commandes', d.orders.total, `${d.orders.pending} en attente`, '#/tableau-de-bord/commandes','commandes-toutes'):''}
        ${d.orders?.paid!==undefined?carte('Validées et payées', d.orders.paid, argent(d.orders.revenue), '#/tableau-de-bord/commandes-payees','commandes-payees'):''}
      </div></section>`:''}
      <div class="grille-indicateurs">
        ${carte('Marchands', d.merchants.total, `${d.merchants.active} actifs · ${d.merchants.pending} en attente`, peut('merchants.view') ? '#/marchands' : null)}
        ${carte('En attente de validation', d.merchants.pending, 'Inscriptions à traiter', peut('merchants.view') ? '#/marchands?statut=pending' : null, 'alerte')}
        ${carte('Marchands actifs', d.merchants.active, 'Comptes en service', peut('merchants.view') ? '#/marchands?statut=active' : null)}
        ${carte('Marchands suspendus', d.merchants.suspended, 'Accès coupés', peut('merchants.view') ? '#/marchands?statut=suspended' : null, d.merchants.suspended ? 'danger' : '')}
        ${carte('Gestionnaires', d.managers.total, `${d.managers.active} actif(s)`, peut('managers.view') ? '#/gestionnaires' : null)}
        ${carte('QR codes', d.qr.total, `${d.qr.active} actif(s)`, peut('qr.view_all') ? '#/qr' : null)}
        ${carte('Scans de QR', d.qr.scans, `${d.qr.rawScans} scans bruts (rechargements inclus)`, peut('qr.view_all') ? '#/qr' : null, 'accent')}
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>${d.periodControls?'Tendances sur la période':'7 derniers jours'}</h2>
          <div class="a-droite"><span class="badge-nombre">${d.venues.total} établissement(s)</span></div>
        </div>
        ${d.periodControls?`<form id="periode-tendances" class="formulaire"><label class="champ">Période des tendances<select name="days"><option value="1">Aujourd’hui</option><option value="7">7 jours</option><option value="30">30 jours</option><option value="90">90 jours</option><option value="custom">Personnalisée</option></select></label><div data-dates hidden><label>Du <input type="date" name="from"></label> <label>au <input type="date" name="to"></label></div><button type="submit" class="principal">Appliquer</button><p role="alert"></p></form>`:''}
        ${d.periodMetrics?`<div class="grille-indicateurs">
          ${carte('Nouveaux comptes Marchands',d.periodMetrics.merchants,'Créés sur la période')}
          ${d.periodMetrics.decisions?carte('Créations assistées',d.periodMetrics.decisions.assisted,'Actions administratives')+carte('Validations',d.periodMetrics.decisions.validated,'Décisions enregistrées')+carte('Refus',d.periodMetrics.decisions.refused,'Décisions enregistrées'):''}
          ${d.periodMetrics.orders?carte('Commandes reçues',d.periodMetrics.orders.total,'Créées sur la période')+carte('Encore en attente',d.periodMetrics.orders.pending,'Parmi les commandes reçues')+carte('Servies ou clôturées',d.periodMetrics.orders.served,'Parmi les commandes reçues'):''}
          ${d.periodMetrics.orders?.revenue!==undefined?carte('Montant des commandes validées et payées',argent(d.periodMetrics.orders.revenue),'Commandes reçues sur la période'):''}</div>`:''}
        ${d.periodMetrics?.alerts?.retard?`<p role="status"><strong>${d.periodMetrics.alerts.retard} commande(s)</strong> reçue(s) sur la période restent en attente depuis au moins 24 h.</p>`:''}
        ${d.periodMetrics?.ranking?`<h3>Établissements par nombre de commandes</h3>${tableau([{titre:'Établissement',cle:'name'},{titre:'Commandes reçues',cle:'commandes'},{titre:'Servies ou clôturées',cle:'servies'}],d.periodMetrics.ranking,{messageVide:'Aucune commande sur cette période.'})}`:''}
        ${graphique(d.series, 'commandes', 'scans')}
        <div class="legende"><span><i style="background:rgba(245,158,11,.55)"></i>Commandes</span>
          <span><i style="background:rgba(96,165,250,.5)"></i>Visiteurs uniques (scans)</span></div>
      </div>

      <div class="bloc">
        <div class="bloc-entete"><h2>Activités récentes</h2>
          <div class="a-droite">${peut('audit.view') ? `<a class="bouton petit" href="#/historique">Voir tout l'historique</a>` : ''}</div>
        </div>
        ${tableau([
          { titre: 'Date', cle: 'occurred_at', rendu: (l) => echapper(dateHeure(l.occurred_at)) },
          { titre: 'Acteur', cle: 'actor_label', rendu: (l) => echapper(l.actor_label || 'système') },
          { titre: 'Action', cle: 'action', rendu: (l) => `<span class="mono">${echapper(l.action)}</span>` },
          { titre: 'Détail', cle: 'summary' },
        ], d.recentActivity, { messageVide: 'Aucune activité enregistrée pour le moment.' })}
      </div>`;

    const f=document.getElementById('periode-tendances');if(f){
      const p=periode instanceof URLSearchParams?periode:new URLSearchParams('days=7');f.elements.days.value=p.has('from')?'custom':p.get('days');f.elements.from.value=p.get('from')||'';f.elements.to.value=p.get('to')||'';
      const toggle=()=>{const perso=f.elements.days.value==='custom';f.querySelector('[data-dates]').hidden=!perso;f.elements.from.required=perso;f.elements.to.required=perso;};f.elements.days.onchange=toggle;toggle();
      f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('button');b.disabled=true;try{const q=f.elements.days.value==='custom'?{from:f.elements.from.value,to:f.elements.to.value}:{days:f.elements.days.value};await tableauDeBord(new URLSearchParams(q));}catch(err){f.querySelector('[role=alert]').textContent=err.message;}finally{b.disabled=false;}};
    }

  }

  const TITRES_INDICATEURS = {
    'commandes': 'Toutes les commandes', 'commandes-en-attente': 'Commandes en attente',
    'commandes-payees': 'Commandes validées et payées', 'commandes-confirmees': 'Commandes confirmées',
  };

  async function listeIndicateur(metric) {
    const endpoint = ({commandes:'orders','commandes-en-attente':'orders-open','commandes-payees':'orders-paid','commandes-confirmees':'orders-confirmed'})[metric];
    if (!Object.hasOwn(TITRES_INDICATEURS,metric)) throw new Error('Indicateur inconnu.');
    const lignes = await API.get(`/api/admin/dashboard/${endpoint}?limit=200`);
    const colonnes = endpoint.startsWith('orders')
      ? [{ titre: 'Référence', cle: 'reference', rendu: (l) => `<span class="mono">${echapper(l.reference)}</span>` },
        { titre: 'Établissement', cle: 'venue_name' },
        { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
        { titre: 'Paiement', cle: 'payment_status', rendu: (l) => l.payment_status === 'refunded' ? etat('refunded','Remboursée') : l.validated_paid ? etat('paid','Payée') : etat(l.payment_status) },
        { titre: 'Montant', cle: 'total_xof', classe: 'nombre', rendu: (l) => argent(endpoint === 'orders-paid' ? l.dashboard_amount_xof : l.total_xof) },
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
  async function marchands(parametres,charge=null) {
    const requete = new URLSearchParams((parametres && parametres[0]) || '');
    const gerants=charge?.gerants||(Admin.etat.isAdmin?await API.get('/api/admin/managers'):[]);
    const filtres = {
      managerId:requete.get('managerId')||'',from:requete.get('from')||'',to:requete.get('to')||'',
      search: requete.get('recherche') || '', status: requete.get('statut') || 'all',
      city: requete.get('ville') || '', venueId: requete.get('etablissement') || '',
    };
    const lire=()=>API.get(`/api/admin/merchants?${new URLSearchParams(filtres)}`);
    const donnees=charge?.donnees||await lire();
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
          ${Admin.etat.isAdmin?`<label class="champ"><span>Gestionnaire responsable</span><select name="managerId"><option value="">Tous</option>${(gerants||[]).map(g=>`<option value="${echapper(g.id)}" ${g.id===filtres.managerId?'selected':''}>${echapper(g.display_name)}</option>`).join('')}</select></label>`:''}
          <label class="champ"><span>Inscrit depuis</span><input type="date" name="from" value="${echapper(filtres.from)}"></label>
          <label class="champ"><span>Inscrit jusqu’au</span><input type="date" name="to" value="${echapper(filtres.to)}"></label>
          <button type="submit" class="principal">Filtrer</button>
          <button type="button" class="secondaire" id="reinitialiser">Réinitialiser</button>
        </form>

        ${tableau([
          { titre: 'Marchand', cle: 'display_name', rendu: (l) => `<strong>${echapper(l.display_name)}</strong><br>
              <span class="mono" style="color:#94a3b8">${echapper(l.username || l.email || '')}</span>` },
          ...(Admin.etat.isAdmin ? [{titre:'Responsable',cle:'responsable',rendu:l=>echapper(l.responsable||'Non attribué')},{titre:'Créateur',cle:'createur',rendu:l=>echapper(l.createur||'Non renseigné dans l’historique')}] : []),
          { titre: 'Établissements', cle: 'venue_names', rendu: (l) => liste(l.venue_names).length ? echapper(liste(l.venue_names).join(', ')) : '<span style="color:#94a3b8">aucun</span>' },
          { titre: 'Ville(s)', cle: 'cities', rendu: (l) => echapper(liste(l.cities).join(', ')) },
          { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
          { titre: 'Commandes', cle: 'order_count', classe: 'nombre' },
          { titre: 'Encaissé', cle: 'revenue', classe: 'nombre', rendu: (l) => argent(l.revenue) },
          { titre: 'Inscription', cle: 'created_at', rendu: (l) => dateJour(l.created_at) },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => `<button type="button" class="secondaire petit" data-fiche="${l.id}">Ouvrir</button>` },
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
    suivreVue(formulaire,lire,donnees,next=>marchands(parametres,{donnees:next,gerants}));
  }

  /**
   * Création d'un marchand par un gestionnaire autorisé (voie B de la décision). Le compte est
   * créé avec un mot de passe provisoire que le marchand devra changer : plus aucun QR.
   * Le gestionnaire doit détenir merchants.validate ; le serveur le vérifie de toute façon.
   */
  async function formulaireNouveauMarchand() {
    let options;
    try { options = await API.get('/api/public/registration/options'); } catch (e) { window.alert(e.message); return; }
    const pays = Admin.etat.isAdmin && options.countryRequired ? options.countries : [];
    const types = options.venueTypes || [];
    const existante = document.getElementById('modale-nouveau-marchand');
    if (existante) existante.remove();
    const boite = document.createElement('dialog');
    boite.id = 'modale-nouveau-marchand';
    boite.className = 'modale';
    boite.innerHTML = `
      <form class="modale-corps" id="form-nouveau-marchand">
        <h2>Nouveau marchand</h2>
        <p class="aide">L’établissement est ouvert dès la création. À sa première connexion, le marchand change son mot de passe provisoire, puis accède à l’espace correspondant au type choisi.</p>
        <div class="duo">
          <label class="champ"><span>Nom du responsable *</span><input name="displayName" required minlength="3" maxlength="80" autocomplete="name"></label>
          <label class="champ"><span>Téléphone</span><input name="phone" maxlength="30" autocomplete="tel" placeholder="07 07 00 00 00"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Identifiant de connexion *</span><input name="username" maxlength="40" autocomplete="username" placeholder="maquis.le.baobab"></label>
          <label class="champ"><span>E-mail</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
        </div>
        <div class="duo">
          <label class="champ"><span>Nom de l’établissement *</span><input name="venueName" required maxlength="120" placeholder="Ex. Hôtel Le Baobab"></label>
          <label class="champ"><span>Ville</span><input name="city" maxlength="60" value="Abidjan"></label>
        </div>
        <label class="champ"><span>Type d’établissement *</span><select name="venueType" required>
          <option value="">Choisir un type</option>${types.map(t=>`<option value="${echapper(t.code)}">${echapper(t.label)}</option>`).join('')}
        </select></label>
        ${pays.length?`<label class="champ"><span>Pays *</span><select name="countryCode" required><option value="">Choisir le pays</option>${pays.map(p=>`<option value="${echapper(p.code)}">${echapper(p.name)}</option>`).join('')}</select></label>`:''}
        <label class="champ"><span>Mot de passe initial *</span>
          <input name="password" type="password" required minlength="6" maxlength="6" inputmode="numeric" autocomplete="new-password">
          <small>6 chiffres exactement. Le marchand devra le changer à sa première connexion.</small></label>
        ${VenueBranding.contacts()}${VenueBranding.images()}
        <p class="message" id="message-nouveau" role="alert"></p>
        <div class="modale-actions">
          <button type="button" class="secondaire" data-fermer>Annuler</button>
          <button type="submit" class="principal">Créer le marchand</button>
        </div>
      </form>`;
    document.body.appendChild(boite);
    boite.querySelector('[data-fermer]').onclick = () => boite.remove();
    VenueBranding.preview(boite);
    boite.querySelector('#form-nouveau-marchand').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const formulaire = evenement.currentTarget;
      const bouton = formulaire.querySelector('button[type="submit"]');
      if(bouton.disabled)return;
      const donnees = Object.fromEntries(new FormData(formulaire).entries());
      bouton.disabled = true;
      bouton.textContent = 'Création…';
      try {
        Object.assign(donnees,await VenueBranding.body(formulaire));
        const cree = await API.post('/api/admin/merchants', donnees);
        boite.remove();
        // Le marchand est créé : on ouvre sa fiche. Aucun QR ne s'y trouve plus : l'accès se fait
        // par identifiant et mot de passe, le compte étant déjà actif.
        window.location.hash = `#/marchands-fiche/${cree.id}`;
      } catch (erreur) {
        message(document.getElementById('message-nouveau'), erreur.message, 'erreur');
        bouton.disabled = false;
        bouton.textContent = 'Créer le marchand';
      }
    });
    boite.showModal();
  }

  const LIBELLES_STATUT = {
    pending: 'En attente de validation', active: 'Actif', activated: 'Actif',
    refused: 'Refusé', suspended: 'Suspendu', archived: 'Archivé', blocked: 'Bloqué',
  };

  async function ficheMarchand(id) {
    const navigation=window.location.hash;
    const f = await API.get(`/api/admin/merchants/${id}`);
    const [photos,gestionnaires,options] = await Promise.all([API.get(`/api/admin/merchants/${id}/photos`),Admin.etat.isAdmin?API.get('/api/admin/managers'):null,peut('merchants.reset_access')?API.get('/api/public/registration/options').catch(()=>null):null]);
    if(window.location.hash!==navigation)return;
    const actions = [];
    if (Admin.etat.isAdmin && peut('merchants.validate') && ['pending','correction'].includes(f.status)) actions.push('<button type="button" class="principal" data-action="active">Valider l’inscription</button>');
    if (peut('merchants.validate') && f.status==='refused') actions.push('<button type="button" class="principal" data-action="pending">Remettre en attente</button>');
    if (peut('merchants.refuse') && f.status !== 'refused') actions.push('<button type="button" class="danger" data-action="refused">Refuser</button>');
    if (peut('merchants.suspend') && f.status === 'active') actions.push('<button type="button" class="danger" data-action="suspended">Suspendre</button>');
    if (peut('merchants.suspend') && peut('merchants.validate') && f.status === 'suspended') actions.push('<button type="button" class="principal" data-action="active">Réactiver</button>');
    if(Admin.etat.isAdmin||peut('merchants.manage_devices'))actions.push('<button type="button" class="secondaire" id="appareils-compte">Appareils et sessions</button>');
    if(options?.countryRequired&&['active','activated','blocked'].includes(f.status))actions.push('<button type="button" class="danger" id="reset-marchand">Réinitialiser le mot de passe</button>');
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
          ${Admin.etat.isAdmin?`<div><dt>Créateur</dt><dd>${echapper(f.createur||'Non renseigné dans l’historique')}</dd></div>`:''}
          <div><dt>Dernière connexion</dt><dd>${dateHeure(f.last_login_at)}</dd></div>
          <div><dt>Motif du statut</dt><dd>${echapper(f.status_reason || '—')}</dd></div>
        </dl>
        ${Admin.etat.isAdmin?`<form id="rattacher-marchand" class="formulaire"><label class="champ"><span>Gestionnaire responsable</span><select name="managerId"><option value="">PDG / non attribué</option>${(gestionnaires||[]).filter(g=>g.status==='active'||g.id===f.merchant_manager_id).map(g=>`<option value="${echapper(g.id)}" ${g.id===f.merchant_manager_id?'selected':''}>${echapper(g.display_name)}</option>`).join('')}</select></label><button type="submit" class="secondaire">Enregistrer le rattachement</button><p class="message" role="status"></p></form>`:''}
        ${peut('merchants.validate')&&f.venues.length?`<section><h3>Contacts et visuels publics</h3><div data-branding-admin></div></section>`:''}
        ${photos.length?`<section><h3>Photos de l’établissement</h3><div class="duo">${photos.map(photo=>`<img loading="lazy" style="width:100%;max-width:360px;height:auto" alt="Photo ${photo.slot} de l’établissement" src="/api/admin/merchants/${encodeURIComponent(id)}/photos/${encodeURIComponent(photo.venue_id)}/${photo.slot}">`).join('')}</div></section>`:''}
        ${actions.length ? `<div class="actions-fiche">${actions.join('')}</div>` : ''}
      </div>

      <!-- Le QR d'activation marchand a été RETIRÉ des interfaces (décision A du PDG). Les comptes
           déjà activés restent activés : leur code historique est conservé en base avec sa trace.
           Aucun nouvel accès ne passe plus par un QR. -->
      <div class="bloc" id="bloc-acces-marchand">
        <div class="bloc-entete"><h2>Accès du marchand</h2></div>
        <p class="aide">Le marchand accède à son espace avec son identifiant et son mot de passe, une fois
          son inscription validée. Aucun QR code n’est nécessaire ni délivré.</p>
        <dl class="detail-liste">
          <div><dt>Compte</dt><dd>${echapper(LIBELLES_STATUT[f.status] || f.status)}</dd></div>
          <div><dt>Mot de passe</dt><dd>${f.must_change_password
            ? 'Provisoire : changement imposé à la première connexion'
            : 'Choisi par le marchand'}</dd></div>
          <div><dt>Identifiant</dt><dd class="mono">${echapper(f.username || '—')}</dd></div>
        </dl>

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
          { titre: 'Type', cle: 'type_label', rendu: (l) => echapper(l.type_label || l.venue_type) },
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

    const branding=zone().querySelector('[data-branding-admin]');
    if(branding)for(const v of f.venues){
      const section=document.createElement('div'),button=document.createElement('button');button.type='button';button.className='secondaire';button.textContent='Modifier la fiche : '+v.name;section.append(button);branding.append(section);
      const url=`/api/admin/merchants/${encodeURIComponent(id)}/venues/${encodeURIComponent(v.id)}/branding`;
      button.onclick=async()=>{button.disabled=true;try{const d=await API.get(url);const form=document.createElement('form');form.className='formulaire';form.innerHTML=VenueBranding.contacts(d.public_contacts)+VenueBranding.images(d)+'<button class="principal" type="submit">Enregistrer la fiche</button><p role="status"></p>';section.replaceChildren(form);VenueBranding.preview(form);form.onsubmit=async ev=>{ev.preventDefault();const b=form.querySelector('button[type=submit]');b.disabled=true;try{await API.patch(url,await VenueBranding.body(form,true));form.querySelector('[role=status]').textContent='Fiche mise à jour.';}catch(e){form.querySelector('[role=status]').textContent=e.message;}finally{b.disabled=false;}};}catch(e){button.textContent=e.message;button.disabled=false;}};
    }
    const rattachement=zone().querySelector('#rattacher-marchand');
    if(rattachement)rattachement.onsubmit=async e=>{
      e.preventDefault();const bouton=rattachement.querySelector('button');bouton.disabled=true;
      try{
        if(!await confirmer({titre:'Changer le responsable ?',texte:'Le périmètre du précédent gestionnaire sera mis à jour.',libelle:'Enregistrer'}))return;
        await API.put(`/api/admin/merchants/${id}/responsable`,{managerId:rattachement.elements.managerId.value||null});
        message(rattachement.querySelector('[role=status]'),'Rattachement enregistré.','succes');
      }catch(e){message(rattachement.querySelector('[role=status]'),e.message);}finally{bouton.disabled=false;}
    };

    // ---------------------------------------------------------------- accès du marchand
    // Le QR d'activation n'est plus proposé : plus d'appel à l'API d'activation, plus de bouton
    // « Générer », plus de modale de code. Le code existant reste en base, pour la trace.
    const chargerActivation = async () => {
      const zone = document.getElementById('activation-contenu');
      if (zone) zone.innerHTML = '<p class="aide">Aucun QR d’activation n’est utilisé.</p>';
    };
    // NOTE DE MAINTENANCE : toute la machinerie du QR d'activation (génération, affichage du
    // code secret, impression, révocation) a été retirée des interfaces. Elle reste dans l'API et
    // en base, intacte, pour les comptes déjà activés et pour l'historique — rien n'a été supprimé.
    await chargerActivation().catch(() => {});

    document.getElementById('appareils-compte')?.addEventListener('click',()=>void appareilsCompte(id));
    document.getElementById('reset-marchand')?.addEventListener('click',e=>reinitialiserGestionnaire(id,e.currentTarget,'merchants'));
    zone().querySelectorAll('button[data-action]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const action = bouton.dataset.action;
        const configuration = {
          active: f.status === 'suspended'
            ? { titre: 'Réactiver ce compte ?', texte: 'Le marchand pourra à nouveau se connecter immédiatement.', libelle: 'Réactiver', motif: false, danger: false }
            : { titre: 'Valider cette inscription ?', texte: 'Le compte passera en « actif » et pourra se connecter.', libelle: 'Valider', motif: false, danger: false },
          pending: { titre: 'Remettre cette inscription en attente ?', texte: 'Le compte restera fermé jusqu’à sa validation.', libelle: 'Remettre en attente', motif: false, danger: false },
          refused: { titre: 'Refuser cette inscription ?', texte: 'Le compte passera en « refusé » et ne pourra plus se connecter. Le motif est conservé.', libelle: 'Refuser', motif: true, danger: true },
          suspended: { titre: 'Suspendre ce compte ?', texte: 'Toutes les sessions ouvertes seront fermées immédiatement. Les commandes et l’historique sont conservés.', libelle: 'Suspendre', motif: true, danger: true },
          archive: { titre: 'Supprimer ce marchand ?', texte: 'Archivage sécurisé : le compte est fermé, mais aucune commande, aucun paiement et aucun historique n’est supprimé. Les données restent consultables.', libelle: 'Supprimer', motif: true, danger: true },
        }[action];
        const accord = await confirmer(configuration);
        if (!accord) return;
        if (action === 'archive') {
          const resultat=await executer(bouton, () => API.del(`/api/admin/merchants/${id}`, { reason: accord.motif }), { succes: 'Archivé' });
          if(resultat.ok)window.location.hash='#/marchands';
        } else {
          const resultat=await executer(bouton, () => API.post(`/api/admin/merchants/${id}/status`, { status: action, reason: accord.motif || '' }));
          if(resultat.ok)await ficheMarchand(id);
        }
      });
    });
  }

  const libelleRole = (code) => ({
    merchant: 'Marchand', venue_manager: 'Gérant', waiter: 'Serveur', waitress: 'Serveuse',
    platform_manager: 'Gestionnaire', platform_admin: 'Administrateur général', customer: 'Client',
  }[code] || code);

  // ================================================================ GESTIONNAIRES
  async function gestionnaires(cible) {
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
        <p class="aide">L’administrateur général contrôle les permissions de chaque gestionnaire. En mode multipays, un nouveau gestionnaire peut consulter les Marchands de son portefeuille et réinitialiser leur accès par défaut.</p>
        ${tableau([
          { titre: 'Gestionnaire', cle: 'display_name', rendu: (l) => `<strong>${echapper(l.display_name)}</strong><br><span class="mono" style="color:#94a3b8">${echapper(l.username || l.email || '')}</span>` },
          { titre: 'Statut', cle: 'status', rendu: (l) => etat(l.status) },
          { titre: 'Permissions', cle: 'granted_count', classe: 'nombre',
            rendu: (l) => (Number(l.granted_count) === 0
              ? '<span class="etat suspendu">Aucun droit</span>'
              : `<strong>${Number(l.granted_count)}</strong>`) },
          { titre: 'Sessions', cle: 'active_sessions', classe: 'nombre' },
          { titre: 'Dernière connexion', cle: 'last_login_at', rendu: (l) => dateHeure(l.last_login_at) },
          { titre: '', cle: 'id', classe: 'actions', rendu: (l) => `<button type="button" class="secondaire petit" data-ouvrir="${l.id}">Ouvrir</button>${Admin.etat.isAdmin ? ` <button type="button" class="danger petit" data-reset-gestionnaire="${l.id}">Réinitialiser le mot de passe</button>` : ''}` },
        ], liste, { messageVide: 'Aucun gestionnaire pour le moment.' })}
      </div>
      <div class="bloc" id="pays-admin" hidden></div>
      ${Admin.etat.isAdmin?'<section class="bloc" id="regularisation-pays" hidden></section>':''}
      <div class="bloc" id="panneau-gestionnaire" hidden></div>`;
    if(Admin.etat.isAdmin){void panneauPays();void panneauRegularisation();}

    if(cible && Admin.etat.isAdmin){const g=await API.get(`/api/admin/managers/${encodeURIComponent(cible)}`);formulaireGestionnaire(g,catalogue);}
    document.getElementById('nouveau-gestionnaire')?.addEventListener('click', () => formulaireGestionnaire(null, catalogue));
    zone().querySelectorAll('[data-reset-gestionnaire]').forEach(b=>b.onclick=async()=>{
      try{await ficheGestionnaire(b.dataset.resetGestionnaire,catalogue);document.getElementById('reinitialiser-acces')?.click();}catch(e){alert(e.message);}
    });
    zone().querySelectorAll('[data-ouvrir]').forEach((bouton) => {
      bouton.addEventListener('click', () => ficheGestionnaire(bouton.dataset.ouvrir, catalogue));
    });
  }

  async function panneauRegularisation(message=''){
    const bloc=document.getElementById('regularisation-pays');if(!bloc)return;
    try{
      const cfg=await API.get('/api/public/registration/options');if(cfg.countryRequired||!bloc.isConnected)return;
      const data=await API.get('/api/admin/country-reconciliation');if(!bloc.isConnected)return;
      const options=data.countries.map(p=>`<option value="${echapper(p.code)}">${echapper(p.name)}</option>`).join('');
      const ligne=(x,type)=>`<details><summary>${echapper(x.name)} — ${echapper(x.country||'pays non renseigné')}</summary>
        <form class="formulaire" data-regulariser="${echapper(x.id)}" data-type="${type}">
        ${type==='merchant'?`<p>Gestionnaire actuel : ${echapper(x.manager_name||'aucun')} (${echapper(x.manager_country||'pays non renseigné')}). Ce choix s’applique aussi à ses établissements.</p>${x.manager?'<label><input type="checkbox" name="detach"> Si le rattachement est incompatible, retirer le Gestionnaire et laisser le dossier au PDG</label>':''}`:''}
        ${type==='gallery'?'<p>La décision ne change ni la publication, ni les références des produits.</p>':''}
        <label class="champ">Pays vérifié<select name="country" required><option value="">Choisir le pays</option>${options}</select></label>
        <label class="champ">Motif<input name="reason" minlength="4" maxlength="300" required></label>
        <label><input type="checkbox" name="confirm" required> Je confirme le pays après vérification</label>
        <button type="submit">Enregistrer le pays</button><p role="alert"></p></form></details>`;
      const groupe=(titre,rows,type)=>`<h3>${titre} (${rows.length}${rows.length===200?'+':''})</h3>${rows.map(x=>ligne(x,type)).join('')||'<p>Aucun élément à traiter.</p>'}`;
      bloc.hidden=false;bloc.innerHTML=`<h2>Régularisation avant activation multipays</h2><p>Traitez les Gestionnaires en premier. Aucun pays n’est attribué automatiquement ; cette page n’active pas le multipays.</p><p role="status">${echapper(message)}</p>${groupe('Gestionnaires',data.users.filter(x=>x.type==='manager'),'manager')}${groupe('Marchands et établissements',data.users.filter(x=>x.type==='merchant'),'merchant')}${groupe('Images historiques',data.gallery,'gallery')}`;
      for(const f of bloc.querySelectorAll('[data-regulariser]'))f.onsubmit=async e=>{e.preventDefault();const type=f.dataset.type,id=f.dataset.regulariser,x=(type==='gallery'?data.gallery:data.users).find(r=>r.id===id&&(type==='gallery'||r.type===type));if(!x)return;
        const b=f.querySelector('button');if(b.disabled)return;b.disabled=true;
        try{await API.put(`/api/admin/country-reconciliation/${type}/${encodeURIComponent(id)}`,{countryCode:f.elements.country.value,expectedCountry:x.country,expectedManager:x.manager??null,reason:f.elements.reason.value,confirm:f.elements.confirm.checked,detachIncompatible:f.elements.detach?.checked===true});await panneauRegularisation('Pays enregistré.');}
        catch(err){f.querySelector('[role=alert]').textContent=err.message;}finally{b.disabled=false;}
      };
    }catch(err){if(bloc.isConnected){bloc.hidden=false;bloc.textContent='Régularisation indisponible : '+err.message;}}
  }

  async function panneauPays(){
    const bloc=document.getElementById('pays-admin');if(!bloc)return;
    try{
      const options=await API.get('/api/public/registration/options');if(!options.countryRequired||!bloc.isConnected)return;
      const [pays,gestionnaires]=await Promise.all([API.get('/api/admin/countries'),API.get('/api/admin/countries/managers')]);if(!bloc.isConnected)return;
      const opt=(v,l,sel=false)=>`<option value="${echapper(v)}"${sel?' selected':''}>${echapper(l)}</option>`;
      bloc.hidden=false;bloc.innerHTML=`<h2>Pays et affectation</h2><p role="status" id="pays-message"></p>
       <form class="formulaire" id="pays-compte"><label class="champ">Gestionnaire<select name="managerId" required>${opt('','Choisir')}${gestionnaires.map(g=>opt(g.id,g.name+' — '+(g.countryCode||'pays non renseigné'))).join('')}</select></label>
       <label class="champ">Pays<select name="countryCode" required>${opt('','Choisir')}${pays.map(p=>opt(p.code,p.name)).join('')}</select></label><button>Enregistrer le pays</button></form>
       ${pays.map(p=>`<form class="formulaire" data-routage-pays="${echapper(p.code)}"><label class="champ">${echapper(p.name)} (${p.pendingUnassigned} demande(s) non attribuée(s))<select name="managerId">${opt('','File PDG',!p.managerId)}${gestionnaires.filter(g=>g.countryCode===p.code&&(g.status==='active'||g.status==='activated'||g.id===p.managerId)).map(g=>opt(g.id,g.name,g.id===p.managerId)).join('')}</select></label><button>Enregistrer le destinataire</button></form>`).join('')}`;
      const lier=(f,url,corps)=>f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');if(b.disabled)return;b.disabled=true;try{await API.put(url(),corps());await panneauPays();bloc.querySelector('#pays-message').textContent='Enregistré.';}catch(err){const t=bloc.querySelector('#pays-message');if(t)t.textContent=err.message;}finally{b.disabled=false;}};
      const f=bloc.querySelector('#pays-compte');lier(f,()=>`/api/admin/managers/${encodeURIComponent(f.elements.managerId.value)}/country`,()=>({countryCode:f.elements.countryCode.value}));
      bloc.querySelectorAll('[data-routage-pays]').forEach(r=>lier(r,()=>`/api/admin/countries/${encodeURIComponent(r.dataset.routagePays)}/routing`,()=>({managerId:r.elements.managerId.value||null})));
    }catch(err){if(bloc.isConnected){bloc.hidden=false;bloc.textContent=err.message;}}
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
        ${Admin.etat.isAdmin ? '<button type="button" class="secondaire" id="reinitialiser-acces">Réinitialiser le mot de passe</button> <button type="button" class="secondaire" id="appareils-compte">Appareils et sessions</button>' : ''}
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

    if(Admin.etat.isAdmin&&!moiMeme)void brancherProfilsGestionnaire(panneau.querySelector('#formulaire-permissions'));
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

    document.getElementById('appareils-compte')?.addEventListener('click',()=>void appareilsCompte(id));
    document.getElementById('reinitialiser-acces')?.addEventListener('click', e => reinitialiserGestionnaire(id, e.currentTarget));

    document.getElementById('modifier-gestionnaire')?.addEventListener('click', () => formulaireGestionnaire(g, catalogue));
  }

  async function appareilsCompte(id){
    const path='/api/admin/accounts/'+encodeURIComponent(id)+'/sessions',d=document.createElement('dialog');
    d.innerHTML=`<h2>Appareils et sessions</h2><form><label class="champ">Nombre d’appareils autorisés par compte<input name="limit" type="number" min="1" max="100" required></label><p>Une baisse de la limite ne ferme pas les sessions déjà actives.</p><button>Enregistrer</button></form><ul></ul><p role="status"></p><form method="dialog"><button>Fermer</button></form>`;
    const f=d.querySelector('form'),list=d.querySelector('ul'),status=d.querySelector('[role=status]');
    const show=data=>{f.elements.limit.value=data.limit;list.replaceChildren();for(const x of data.sessions){const li=document.createElement('li'),b=document.createElement('button');b.type='button';b.textContent='Révoquer';li.textContent='Dernière activité : '+new Date(x.last_seen_at||x.created_at).toLocaleString('fr-FR')+' ';li.append(b);list.append(li);b.onclick=async()=>{if(!await confirmer({titre:'Fermer cette session ?',texte:'L’appareil devra se reconnecter.',libelle:'Révoquer',danger:true}))return;b.disabled=true;try{show(await API.del(path+'/'+encodeURIComponent(x.id)));status.textContent='Session révoquée.';}catch(e){status.textContent=e.message;}finally{b.disabled=false;}};}if(!data.sessions.length)list.textContent='Aucune session active.';};
    try{show(await API.get(path));}catch(e){alert(e.message);return;}
    f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('button');b.disabled=true;try{show(await API.put(path,{limit:Number(f.elements.limit.value)}));status.textContent='Limite enregistrée.';}catch(err){status.textContent=err.message;}finally{b.disabled=false;}};
    d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();
  }

  async function reinitialiserGestionnaire(id, bouton,type='managers') {
      bouton.disabled=true;
      try {
        const accord=await confirmer({titre:'Réinitialiser le mot de passe ?',texte:'Les anciennes sessions seront fermées. Le code sera valable 30 minutes.',libelle:'Générer le code',danger:true});
        if(!accord)return;
        const r=await API.post(`/api/admin/${type}/${id}/reset-access`,type==='merchants'?{confirm:true}:{});
        const d=document.createElement('dialog');
        d.innerHTML=`<h2>Code provisoire</h2><p>${echapper(r.nom)} · ${echapper(r.identifiant)}</p><p><input aria-label="Code provisoire" readonly value="${echapper(r.code)}"></p><p>Valable ${r.validiteMinutes} minutes et utilisable une seule fois. Sur la page de connexion habituelle, saisir ce code dans « Mot de passe » puis définir un nouveau mot de passe personnel.</p><p role="status"></p><button type="button">Copier le code</button> <form method="dialog" style="display:inline"><button>Fermer</button></form>`;
        d.querySelector('button').onclick=async()=>{try{await navigator.clipboard.writeText(r.code);d.querySelector('[role=status]').textContent='Code copié.';}catch{d.querySelector('input').select();d.querySelector('[role=status]').textContent='Code sélectionné. Copiez-le manuellement.';}};
        d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();
      }catch(erreur){alert(erreur.message);}finally{bouton.disabled=false;}
  }

  async function brancherProfilsGestionnaire(form){
    try{
      const cfg=await API.get('/api/public/registration/options');if(!cfg.countryRequired||!form?.isConnected)return;
      const profils=await API.get('/api/admin/manager-profiles');if(!form.isConnected)return;
      const bloc=document.createElement('fieldset');bloc.innerHTML=`<legend>Modèles de permissions</legend><p class="aide">Charger un modèle prépare les cases. Aucun droit ne change avant l’enregistrement individuel. Modifier un modèle ne modifie pas les comptes existants.</p><label class="champ">Modèle<select><option value="">Choisir un modèle</option>${profils.map(p=>`<option value="${echapper(p.code)}">${echapper(p.label)}</option>`).join('')}</select></label><label class="champ">Nom du modèle<input maxlength="80"></label><button type="button" data-charger>Charger le modèle</button> <button type="button" data-sauver>Enregistrer le modèle avec les cases cochées</button><p role="status"></p>`;
      form.prepend(bloc);const sel=bloc.querySelector('select'),nom=bloc.querySelector('input'),statut=bloc.querySelector('[role=status]');const courant=()=>profils.find(p=>p.code===sel.value);
      sel.onchange=()=>{nom.value=courant()?.label||'';};
      bloc.querySelector('[data-charger]').onclick=()=>{const p=courant();if(!p){statut.textContent='Choisissez un modèle.';return;}for(const c of form.querySelectorAll('[name=permission]'))c.checked=p.permissions.includes(c.value);statut.textContent='Cases préparées. Vérifiez les droits avant de les enregistrer.';};
      bloc.querySelector('[data-sauver]').onclick=async(e)=>{const b=e.currentTarget,p=courant();if(!p){statut.textContent='Choisissez un modèle à modifier.';return;}b.disabled=true;try{Object.assign(p,await API.put('/api/admin/manager-profiles/'+encodeURIComponent(p.code),{label:nom.value,permissions:[...form.querySelectorAll('[name=permission]:checked')].map(x=>x.value)}));sel.selectedOptions[0].textContent=p.label;statut.textContent='Modèle enregistré. Aucun compte modifié.';}catch(err){statut.textContent=err.message;}finally{b.disabled=false;}};
    }catch(err){if(form?.isConnected){const message=document.createElement('p');message.setAttribute('role','status');message.textContent='Modèles indisponibles : '+err.message;form.prepend(message);}}
  }

  async function formulaireGestionnaire(g, catalogue) {
    let pays=[];if(!g){try{const r=await API.get('/api/public/registration/options');if(r.countryRequired)pays=r.countries;}catch(e){window.alert(e.message);return;}}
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
          <div>
            <label class="champ"><span>Identifiant de connexion</span><input name="username" autocapitalize="none" spellcheck="false" ${creation ? 'required' : ''} value="${creation ? '' : echapper(g.username || '')}"></label>
            ${!creation && Admin.etat.isAdmin && g.id !== Admin.etat.moi.id && !g.is_platform_admin ? `<fieldset><legend>Définir un mot de passe</legend>
              ${champMotDePasse({id:'mdp-gestionnaire-manuel',label:'Nouveau mot de passe',aide:'8 caractères : majuscule, chiffre et symbole, sans espace. Laissez vide pour conserver le mot de passe actuel.'})}
              ${champMotDePasse({id:'mdp-gestionnaire-confirmation',label:'Confirmer le mot de passe'})}</fieldset>` : ''}
          </div>
        </div>
        <label class="champ"><span>E-mail (facultatif)</span><input name="email" type="email" value="${creation ? '' : echapper(g.email || '')}"></label>
        ${creation ? champMotDePasse({ id: 'mot-de-passe-gestionnaire', label: 'Mot de passe initial',
          aide: '8 caractères : majuscule, chiffre et symbole, sans espace. Le gestionnaire devra le changer à sa première connexion.' }) : ''}
        ${pays.length?`<label class="champ"><span>Pays *</span><select name="countryCode" required><option value="">Choisir le pays</option>${pays.map(p=>`<option value="${echapper(p.code)}">${echapper(p.name)}</option>`).join('')}</select></label>`:''}
        ${creation ? `<label class="champ"><span>Statut du compte</span>
          <select name="status"><option value="active">Actif</option><option value="pending">En attente</option><option value="suspended">Suspendu</option></select></label>` : ''}
        <p class="message" id="message-formulaire" role="alert"></p>
        <div class="modale-actions" style="justify-content:flex-start">
          <button type="submit" class="principal">${creation ? 'Créer le gestionnaire' : 'Enregistrer'}</button>
        </div>
      </form>`;
    panneau.querySelectorAll('#mdp-gestionnaire-manuel,#mdp-gestionnaire-confirmation').forEach(i=>{i.inputMode='numeric';i.maxLength=6;});
    if(creation)panneau.querySelector('#mot-de-passe-gestionnaire').name='password';
    brancherOeils(panneau);
    document.getElementById('annuler-formulaire').onclick = () => { panneau.hidden = true; };

    const origine=Object.fromEntries(new FormData(document.getElementById('formulaire-gestionnaire')));
    document.getElementById('formulaire-gestionnaire').addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const formulaire = evenement.currentTarget;
      const valeurs = Object.fromEntries(new FormData(formulaire).entries());
      const zoneMessage = document.getElementById('message-formulaire');
      effacerMessage(zoneMessage);
      if (!valeurs.firstName?.trim() || !valeurs.lastName?.trim()) { message(zoneMessage, 'Nom et prénom sont obligatoires.'); return; }
      if (creation && !valeurs.username && !valeurs.email) { message(zoneMessage, 'Indiquez un identifiant de connexion ou un e-mail.'); return; }
      if (creation && !motDePasseGestionnaireValide(valeurs.password)) { message(zoneMessage, 'Utilisez 8 caractères : une majuscule, un chiffre et un symbole au minimum.'); return; }
      const bouton = formulaire.querySelector('button[type=submit]');
      bouton.disabled = true;
      try {
        if (creation) {
          await API.post('/api/admin/managers', {
            firstName: valeurs.firstName, lastName: valeurs.lastName, phone: valeurs.phone,
            username: valeurs.username, email: valeurs.email, password: valeurs.password,
            status: valeurs.status, countryCode:valeurs.countryCode, permissions: [],
          });
          await gestionnaires();
          alert(pays.length?'Gestionnaire créé. Il pourra consulter ses Marchands attribués et réinitialiser leur accès après changement de son mot de passe initial.':'Gestionnaire créé. Ouvrez sa fiche pour attribuer les permissions.');
        } else {
          const newPassword=panneau.querySelector('#mdp-gestionnaire-manuel')?.value||'', confirmPassword=panneau.querySelector('#mdp-gestionnaire-confirmation')?.value||'';
          if(newPassword||confirmPassword){
            if(!motDePasseGestionnaireValide(newPassword)||newPassword!==confirmPassword){message(zoneMessage,'Saisissez deux fois le même mot de passe conforme de 8 caractères.');return;}
            if(!await confirmer({titre:'Définir le mot de passe ?',texte:'Ce mot de passe sera immédiatement actif. Les anciennes sessions et codes provisoires seront invalidés.',libelle:'Confirmer et enregistrer'}))return;
          }
          const changements={};
          for(const cle of ['phone','username','email'])if(valeurs[cle]!==origine[cle])changements[cle]=valeurs[cle];
          if(valeurs.firstName!==origine.firstName||valeurs.lastName!==origine.lastName)changements.displayName=`${valeurs.lastName} ${valeurs.firstName}`.trim();
          if(newPassword)Object.assign(changements,{newPassword,confirmPassword});
          if(!Object.keys(changements).length){message(zoneMessage,'Aucune modification à enregistrer.');return;}
          await API.patch(`/api/admin/managers/${g.id}`,changements);
          Object.assign(origine,valeurs);
          if(newPassword){panneau.querySelector('#mdp-gestionnaire-manuel').value='';panneau.querySelector('#mdp-gestionnaire-confirmation').value='';message(zoneMessage,'Mot de passe modifié avec succès.','succes');}
          else await gestionnaires();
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

  // ================================================================ ANNONCES ET CAMPAGNES
  const ROLES_ANNONCES = [
    ['merchant', 'Marchands'], ['platform_manager', 'Gestionnaires de plateforme'],
    ['venue_manager', 'Gérants'], ['waiter', 'Serveurs'], ['waitress', 'Serveuses'],
  ];

  function dateLocalePourChamp(valeur) {
    if (!valeur) return '';
    const d = new Date(valeur);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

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
    const peutStock = Admin.etat.isAdmin;
    if (onglet === 'client' && peutBranding) return window.VueApparence.vue('client');

    const section = {
      'directory-access': peutGeneral ? `<section class="bloc"><h3>Accès Hôtels et Résidences</h3><p>Choix global · Frais d’accès : <strong>500 F CFA</strong>. Aucun paiement électronique n’est disponible actuellement.</p><label class="champ">Mode affiché au client <select id="directory-access-mode" disabled><option value="code">Code de réservation uniquement</option><option value="code_preview">Code + paiement électronique bientôt disponible</option><option value="electronic_preview">Paiement électronique bientôt disponible (accès par code suspendu)</option></select></label><button id="directory-access-save" disabled>Enregistrer</button><p role="status" id="directory-access-status"></p></section>` : '',
      orgevent: Admin.etat.isAdmin ? `<section class="bloc"><h3>OrgEvent</h3><p>Désactiver masque les accès et suspend les opérations sans supprimer les données.</p><label><input type="checkbox" id="orgevent-enabled" disabled> Activer OrgEvent</label><p id="orgevent-feedback" role="status"></p></section>` : '',
      navigation: Admin.etat.isAdmin ? `<form id="formulaire-navigation" class="formulaire">
        <h3>Personnalisation des couleurs des espaces</h3>
        <p class="aide">Les changements restent dans l’aperçu jusqu’à l’enregistrement. Ils s’appliquent ensuite à tous les menus.</p>
        <div class="champs-navigation"></div>
        <div class="nav-palette-apercu" data-navigation-mike aria-label="Aperçu du menu">
          <strong>Klean Services · Aperçu</strong>
          <button type="button" aria-current="page"><span class="nav-icone" aria-hidden="true">▦</span> Tableau de bord</button>
          <button type="button"><span class="nav-icone" aria-hidden="true">✉</span> Messages <span class="nav-exemple-badge">2</span></button>
          <button type="button" class="nav-simule-survol"><span class="nav-icone" aria-hidden="true">↪</span> Survol : Se déconnecter</button>
          <div class="separateur" style="height:1px"></div>
        </div>
        <p class="aide" data-contraste aria-live="polite"></p>
        <p class="message" role="status"></p>
        <div class="duo"><button type="submit" class="principal" disabled>Enregistrer les modifications</button>
          <button type="button" class="secondaire" data-annuler>Annuler</button>
          <button type="button" class="secondaire" data-restaurer>Restaurer les couleurs par défaut</button></div>
      </form>` : '', 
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

      dashboard: peutStock ? `
        <form class="formulaire" id="formulaire-dashboard-global">
          <p class="aide">Le libellé « Total Encaissé » reprend les reçus créés une seule fois au passage d’une commande à « Servie ».</p>
          <label class="interrupteur" style="display:flex;gap:10px;align-items:flex-start">
            <input name="dashboard.merchant_cash_visible" type="checkbox"
              ${valeurs['dashboard.merchant_cash_visible'] === true || valeurs['dashboard.merchant_cash_visible'] === 'true' ? 'checked' : ''}>
            <span><strong>Afficher « Total Encaissé » dans le tableau de bord marchand</strong>
              <small>La carte reste masquée quand ce réglage est coupé. Les reçus et leur historique restent enregistrés.</small>
            </span>
          </label>
          <div class="duo">
            <label class="champ"><span>Couleur du total encaissé</span>
              <input name="dashboard.merchant_cash_color" type="color" value="${echapper(valeurs['dashboard.merchant_cash_color'] || '#DC2626')}"></label>
            <label class="champ"><span>Taille du montant</span>
              <select name="dashboard.merchant_cash_size">
                <option value="small" ${valeurs['dashboard.merchant_cash_size'] === 'small' ? 'selected' : ''}>Petite</option>
                <option value="medium" ${valeurs['dashboard.merchant_cash_size'] === 'medium' ? 'selected' : ''}>Moyenne</option>
                <option value="large" ${valeurs['dashboard.merchant_cash_size'] === 'large' ? 'selected' : ''}>Grande</option>
              </select></label>
            <label class="champ"><span>Style du montant</span>
              <select name="dashboard.merchant_cash_style">
                <option value="normal" ${valeurs['dashboard.merchant_cash_style'] === 'normal' ? 'selected' : ''}>Normal</option>
                <option value="bold" ${valeurs['dashboard.merchant_cash_style'] === 'bold' ? 'selected' : ''}>Gras</option>
                <option value="italic" ${valeurs['dashboard.merchant_cash_style'] === 'italic' ? 'selected' : ''}>Italique</option>
              </select></label>
          </div>
          <fieldset class="champ" style="border:1px solid var(--md-bordure-champ,#7A948A);border-radius:10px;padding:12px">
            <legend>Rôles autorisés à voir le montant</legend>
            ${[
              ['merchant','Marchand'],['venue_manager','Gérant'],['waiter','Serveur'],['waitress','Serveuse'],
            ].map(([code,libelle]) => `<label style="display:inline-flex;align-items:center;gap:7px;margin:5px 14px 5px 0">
              <input type="checkbox" name="dashboard.merchant_cash_roles" value="${code}"
                ${Array.isArray(valeurs['dashboard.merchant_cash_roles']) && valeurs['dashboard.merchant_cash_roles'].includes(code) ? 'checked' : ''}>
              <span>${libelle}</span></label>`).join('')}
            <small>Les rôles non cochés ne reçoivent pas le montant dans la réponse de l’API.</small>
          </fieldset>
          <p class="message" id="message-dashboard-global" role="status"></p>
          <div><button type="submit" class="principal">Enregistrer le tableau de bord</button></div>
        </form>` : '<p class="aide">Cette configuration visuelle est réservée au PDG.</p>',

      stock: peutStock ? `
        <form class="formulaire" id="formulaire-stock-global">
          <fieldset><legend>Consignations</legend>
            <label class="champ"><span>Validité des nouveaux codes (jours)</span><input type="number" name="consignment.expiry_days" required min="1" max="365" value="${Number(valeurs['consignment.expiry_days']) || 90}"></label>
            <label><input type="checkbox" name="consignment.allow_partial" ${valeurs['consignment.allow_partial'] !== false ? 'checked' : ''}> Autoriser les retraits partiels avec code</label>
          </fieldset>
          <p class="aide" style="margin:0">Les seuils sont utilisés comme réglages initiaux des <strong>nouveaux produits</strong>.
            Les seuils déjà personnalisés ne sont pas modifiés; couleur, taille et style s’appliquent à l’affichage public des quantités.</p>
          <label class="champ"><span>Couleur des quantités restantes visibles (défaut rouge)</span>
            <input name="stock.quantity_color" type="color" value="${echapper(valeurs['stock.quantity_color'] || '#DC2626')}" aria-label="Couleur des quantités restantes">
            <small>La quantité ne s’affiche que si le PDG, l’établissement et le produit autorisent explicitement sa visibilité.</small>
          </label>
          <div class="duo">
            <label class="champ"><span>Taille du compteur de quantité</span>
              <select name="stock.quantity_size">
                <option value="small" ${valeurs['stock.quantity_size'] === 'small' ? 'selected' : ''}>Petite</option>
                <option value="medium" ${valeurs['stock.quantity_size'] === 'medium' ? 'selected' : ''}>Moyenne</option>
                <option value="large" ${valeurs['stock.quantity_size'] === 'large' ? 'selected' : ''}>Grande</option>
              </select>
            </label>
            <label class="champ"><span>Style du compteur de quantité</span>
              <select name="stock.quantity_style">
                <option value="normal" ${valeurs['stock.quantity_style'] === 'normal' ? 'selected' : ''}>Normal</option>
                <option value="bold" ${valeurs['stock.quantity_style'] === 'bold' ? 'selected' : ''}>Gras</option>
                <option value="italic" ${valeurs['stock.quantity_style'] === 'italic' ? 'selected' : ''}>Italique</option>
              </select>
            </label>
          </div>
          <div class="duo">
            <label class="champ"><span>Seuil « stock faible »</span>
              <input name="stock.low_threshold_default" type="number" min="0" max="100000" step="1" required
                     value="${echapper(valeurs['stock.low_threshold_default'] ?? 5)}">
              <small>Le message « stock faible » s’applique à partir de cette quantité incluse. 0 désactive ce niveau.</small>
            </label>
            <label class="champ"><span>Seuil « dernières unités »</span>
              <input name="stock.warning_threshold_default" type="number" min="0" max="100000" step="1" required
                     value="${echapper(valeurs['stock.warning_threshold_default'] ?? 2)}">
              <small>Ce seuil doit être inférieur ou égal au seuil faible. 0 désactive ce niveau.</small>
            </label>
          </div>
          <label class="interrupteur" style="display:flex;gap:10px;align-items:flex-start">
            <input name="stock.allow_custom_messages" type="checkbox" ${valeurs['stock.allow_custom_messages'] === true || valeurs['stock.allow_custom_messages'] === 'true' ? 'checked' : ''}>
            <span><strong>Autoriser les messages personnalisés des marchands</strong>
              <small>Si désactivé, le client reçoit les messages standard de la plateforme, même si le marchand a écrit un texte.</small>
            </span>
          </label>
          <div class="bloc" style="margin:0;padding:14px;border-color:var(--md-bordure-champ,#7A948A)">
            <h3 style="margin:0 0 6px">Protection du stock</h3>
            <p class="aide" style="margin:0">Une commande qui dépasse le stock restant est refusée. Le stock ne peut jamais devenir négatif :
              cette règle de sécurité reste active et n’est pas désactivable.</p>
          </div>
          <label class="interrupteur" style="display:flex;gap:10px;align-items:flex-start">
            <input name="stock.alert_staff_at_zero" type="checkbox"
              ${valeurs['stock.alert_staff_at_zero'] === true || valeurs['stock.alert_staff_at_zero'] === 'true' ? 'checked' : ''}>
            <span><strong>Notifier le personnel lorsqu’un produit suivi passe à zéro</strong>
              <small>Une alerte persistante est envoyée aux comptes actifs qui peuvent voir les notifications.
                Elle s’affiche dans leur espace marchand ou personnel et reste visible jusqu’à ce qu’ils la marquent comme vue.
                Si la personne est connectée, l’espace vérifie les nouvelles alertes toutes les 15 secondes.</small>
            </span>
          </label>
          <p class="message" id="message-stock-global" role="status"></p>
          <div><button type="submit" class="principal">Enregistrer les réglages de stock</button></div>
        </form>` : '<p class="aide">Les réglages globaux de stock sont réservés au PDG.</p>',

      securite: donnees.securityVisible ? `
        <form class="formulaire" id="formulaire-securite">
          <div class="duo">
            <label class="champ"><span>Déconnexion après inactivité (minutes)</span>
              <input name="security.session_idle_minutes" type="number" min="1" max="1440" value="${echapper(valeurs['security.session_idle_minutes'])}"></label>
            <label class="champ"><span>Durée maximale d'une session (heures)</span>
              <input name="security.session_max_hours" type="number" min="1" max="1440" value="${echapper(valeurs['security.session_max_hours'])}"></label>
          </div>
          <div class="duo">
            <label class="champ"><span>Tentatives avant blocage</span>
              <input type="number" value="3" readonly></label>
            <p class="aide">Après 3 échecs, le compte reste bloqué jusqu’à la réinitialisation autorisée de ses accès.</p>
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
          ${peutGeneral ? `<button type="button" data-onglet="directory-access" class="${onglet==='directory-access'?'actif':''}">Accès Hôtels et Résidences</button>` : ''}
          ${Admin.etat.isAdmin ? `<button type="button" data-onglet="orgevent" class="${onglet==='orgevent'?'actif':''}">OrgEvent</button>` : ''}
          ${Admin.etat.isAdmin ? `<button type="button" data-onglet="navigation" class="${onglet==='navigation'?'actif':''}">Personnalisation des couleurs des espaces</button>` : ''}
          ${peutBranding ? `<button type="button" data-onglet="apparence" class="${onglet === 'apparence' ? 'actif' : ''}">Apparence &amp; contact</button><button type="button" data-onglet="client">Interface Client</button>` : ''}
          ${peutGeneral ? `<button type="button" data-onglet="general" class="${onglet === 'general' ? 'actif' : ''}">Réglages généraux</button>` : ''}
          ${peutStock ? `<button type="button" data-onglet="dashboard" class="${onglet === 'dashboard' ? 'actif' : ''}">Tableau de bord marchand</button>` : ''}
          ${peutStock ? `<button type="button" data-onglet="stock" class="${onglet === 'stock' ? 'actif' : ''}">Stocks</button>` : ''}
          ${donnees.securityVisible ? `<button type="button" data-onglet="securite" class="${onglet === 'securite' ? 'actif' : ''}">Sécurité</button>` : ''}
        </div>
        <div id="panneau-parametres">${section[onglet] || section.apparence || section.general || section.dashboard || section.stock || section.securite}</div>
      </div>`;

    zone().querySelectorAll('[data-onglet]').forEach((bouton) => {
      bouton.addEventListener('click', () => { window.location.hash = `#/parametres/${bouton.dataset.onglet}`; });
    });

    if(onglet==='directory-access'&&peutGeneral){const root=zone(),f=root.querySelector('#directory-access-mode'),save=root.querySelector('#directory-access-save'),msg=root.querySelector('#directory-access-status'),path='/api/admin/settings/directory-access-mode';
      try{f.value=(await API.get(path)).mode;f.disabled=false;save.disabled=false;}catch(e){msg.textContent=e.message;return;}
      save.onclick=async()=>{if(f.value==='electronic_preview'&&!confirm('Ce mode suspend l’ouverture de nouveaux pass : le paiement électronique n’est pas prêt. Continuer ?'))return;save.disabled=true;try{await API.put(path,{mode:f.value});msg.textContent='Mode enregistré pour toute la plateforme.';}catch(e){msg.textContent=e.message;}finally{save.disabled=false;}};return;}
    if(onglet==='orgevent' && Admin.etat.isAdmin){const b=zone().querySelector('#orgevent-enabled'),note=zone().querySelector('#orgevent-feedback'),path='/api/admin/settings/module-ogevent';
      try{b.checked=(await API.get(path)).enabled;b.disabled=false;}catch(e){note.textContent=e.message;return;}
      b.onchange=async()=>{const next=b.checked;b.disabled=true;try{await API.put(path,{enabled:next});await window.OrgEventDisponibilite?.refresh();note.textContent=next?'OrgEvent activé.':'OrgEvent désactivé.';}catch(e){b.checked=!next;note.textContent=e.message;}finally{b.disabled=false;}};return;
    }
    if(onglet==='navigation' && Admin.etat.isAdmin){await window.NavigationParametres.monter(zone());return;}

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
    if(onglet==='general'&&peutGeneral){
      const pane=document.querySelector('#panneau-parametres'),box=document.createElement('section');box.className='carte';
      box.innerHTML='<h3>Accès client aux hôtels et résidences</h3><p>Mode test gratuit : lorsqu’il est ouvert, la liste est publique depuis les QR publics et de table et les demandes sont envoyées aux hôtels. Aucun paiement.</p><p role="status">Chargement des réglages…</p>';pane?.append(box);
      const note=box.querySelector('[role=status]');
      try{const d=await API.get('/api/admin/hotel-directory/preparation');if(box.isConnected){
        const f=document.createElement('form');f.className='formulaire';f.innerHTML=`<label><input name="enabled" type="checkbox" ${d.enabled?'checked':''}> Activer le circuit de réservation client (test gratuit)</label><label class="champ"><span>Durée du pass en minutes</span><input name="minutes" type="number" min="1" max="10080" required value="${echapper(d.pass_minutes)}"></label><label class="champ"><span>Tarif unique (F CFA)${d.canSetPrice?'':' — réglé par le PDG'}</span><input name="price" type="number" min="1" max="1000000" ${d.canSetPrice?'':'readonly'} value="${echapper(d.price_xof??'')}"></label><button class="principal">Enregistrer la préparation</button>`;box.insertBefore(f,note);
        const preview=document.createElement('a');preview.target='_blank';preview.rel='noopener';preview.textContent='Voir l’aperçu de l’écran de paiement (sans paiement)';
        const previewUrl=()=>{const n=Number(f.elements.price.value);preview.href='/annuaire-hotels/apercu-paiement.html'+(Number.isSafeInteger(n)&&n>=1&&n<=1000000?'?montant='+n:'');};
        previewUrl();f.elements.price.addEventListener('input',previewUrl);box.append(preview);note.textContent=d.enabled?'Circuit ouvert en test gratuit.':'Circuit fermé.';
        f.onsubmit=async ev=>{ev.preventDefault();if(f.elements.enabled.checked&&!d.enabled&&!confirm('Ouvrir à tous les clients des QR admissibles ? Les demandes seront réelles, sans paiement.'))return;const button=f.querySelector('button');button.disabled=true;try{const data={passMinutes:Number(f.elements.minutes.value),enabled:f.elements.enabled.checked};if(d.canSetPrice)data.priceXof=f.elements.price.value===''?null:Number(f.elements.price.value);const saved=await API.put('/api/admin/hotel-directory/preparation',data);d.enabled=saved.enabled;note.textContent=saved.enabled?'Réglages enregistrés. Circuit ouvert en test gratuit.':'Réglages enregistrés. Circuit fermé.';}catch(err){note.textContent=err.message;}finally{button.disabled=false;}};
      }}catch(err){note.textContent=err.message;}
    }
    if(onglet==='securite'&&Admin.etat.isAdmin){
      const box=document.createElement('section');box.className='carte';box.innerHTML='<h3>Appareils connectés</h3><p>Ces indications viennent du navigateur. Elles ne donnent ni le numéro de téléphone ni la position exacte de l’appareil.</p><p role="status" data-session-status></p><ul data-session-list></ul><button type="button" class="secondaire" data-session-refresh>Actualiser les sessions</button><h3>Code de secours de connexion</h3><p>Conservez ce code hors de l’application. Il est valable 90 jours, ne sert qu’une fois et remplace tout code précédent. Il faut aussi votre mot de passe actuel pour fermer des sessions depuis l’écran de connexion.</p><form data-recovery-code><label class="champ"><span>Mot de passe actuel</span><input name="password" type="password" autocomplete="current-password" required maxlength="256"></label><button class="secondaire">Générer un code de secours</button></form><p role="status" data-recovery-status></p><p data-recovery-secret hidden><strong></strong></p><button type="button" class="secondaire" data-hide-secret hidden>Masquer le code</button>';
      document.querySelector('#panneau-parametres')?.append(box);
      const status=box.querySelector('[data-session-status]'),list=box.querySelector('[data-session-list]'),refresh=box.querySelector('[data-session-refresh]');
      const fmt=s=>new Date(s).toLocaleString('fr-FR');
      async function sessionsList(){refresh.disabled=true;try{const rows=await API.get('/api/auth/admin-sessions');if(!box.isConnected)return;list.replaceChildren();
        for(const r of rows){const li=document.createElement('li'),text=document.createElement('p');text.textContent=r.device+' · '+r.reference+(r.current?' · Cet appareil':'')+' · Connexion : '+fmt(r.createdAt)+' · Dernière activité : '+fmt(r.lastSeenAt);li.append(text);
         if(!r.current){const btn=document.createElement('button');btn.type='button';btn.className='secondaire';btn.textContent='Déconnecter '+r.reference;btn.onclick=async()=>{if(!confirm('Fermer la session '+r.reference+' ?'))return;btn.disabled=true;try{await API.post('/api/auth/admin-sessions/revoke',{reference:r.reference});status.textContent='Session '+r.reference+' fermée.';await sessionsList();}catch(err){status.textContent=err.message;btn.disabled=false;}};li.append(btn);}list.append(li);}
      }catch(err){status.textContent=err.message;}finally{refresh.disabled=false;}}
      refresh.onclick=sessionsList;void sessionsList();
      const form=box.querySelector('[data-recovery-code]'),secret=box.querySelector('[data-recovery-secret]'),hide=box.querySelector('[data-hide-secret]'),note=box.querySelector('[data-recovery-status]');
      function clearSecret(){secret.firstElementChild.textContent='';secret.hidden=true;hide.hidden=true;}
      hide.onclick=clearSecret;window.addEventListener('pagehide',clearSecret,{once:true});
      form.onsubmit=async ev=>{ev.preventDefault();if(!confirm('Générer un nouveau code et invalider le précédent ?'))return;const btn=form.querySelector('button'),password=form.elements.password.value;form.reset();btn.disabled=true;clearSecret();note.textContent='';try{const data=await API.post('/api/auth/admin-sessions/recovery-code',{password});if(!box.isConnected)return;secret.firstElementChild.textContent=data.code;secret.hidden=false;hide.hidden=false;note.textContent='Code à noter maintenant, valable jusqu’au '+fmt(data.expiresAt)+'.';}catch(err){note.textContent=err.message;}finally{btn.disabled=false;}};
    }
    if(onglet==='general'&&peutGeneral){
      const pane=document.querySelector('#panneau-parametres'),box=document.createElement('section');box.className='carte';
      box.innerHTML='<h3>Connexions aux QR de table</h3><p>Une connexion par table par défaut. Une commande enregistrée ou une minute sans activité libère la place. Les QR publics généraux ne sont pas limités.</p><form class="formulaire"><label class="champ"><span>Connexions simultanées par table</span><input name="limit" type="number" min="1" max="20" required></label><button class="principal" disabled>Enregistrer la limite</button></form><p role="status"></p>';pane?.append(box);
      const f=box.querySelector('form'),btn=f.querySelector('button'),note=box.querySelector('[role=status]');
      try{const d=await API.get('/api/admin/qr-table-policy');f.elements.limit.value=d.connection_limit;btn.disabled=false;}catch(err){note.textContent=err.message;}
      f.onsubmit=async ev=>{ev.preventDefault();btn.disabled=true;try{await API.put('/api/admin/qr-table-policy',{connectionLimit:Number(f.elements.limit.value)});note.textContent='Limite enregistrée.';}catch(err){note.textContent=err.message;}finally{btn.disabled=false;}};
    }
    brancher('formulaire-general', 'message-general', ['commerce.price_style', 'commerce.currency'], 'Réglages enregistrés.');
    brancher('formulaire-securite', 'message-securite',
      ['security.session_idle_minutes', 'security.session_max_hours'],
      'Paramètres de sécurité enregistrés.');

    const formulaireDashboard = document.getElementById('formulaire-dashboard-global');
    formulaireDashboard?.addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const bouton = formulaireDashboard.querySelector('button[type=submit]');
      bouton.disabled = true;
      try {
        const visible = formulaireDashboard.querySelector('[name="dashboard.merchant_cash_visible"]').checked;
        const roles = [...formulaireDashboard.querySelectorAll('[name="dashboard.merchant_cash_roles"]:checked')].map((champ) => champ.value);
        await API.put('/api/admin/settings', {
          'dashboard.merchant_cash_visible': visible,
          'dashboard.merchant_cash_color': formulaireDashboard.querySelector('[name="dashboard.merchant_cash_color"]').value,
          'dashboard.merchant_cash_size': formulaireDashboard.querySelector('[name="dashboard.merchant_cash_size"]').value,
          'dashboard.merchant_cash_style': formulaireDashboard.querySelector('[name="dashboard.merchant_cash_style"]').value,
          'dashboard.merchant_cash_roles': roles,
        });
        message(document.getElementById('message-dashboard-global'), 'Réglages de la caisse enregistrés. Les reçus ne sont pas supprimés.', 'succes');
      } catch (erreur) {
        message(document.getElementById('message-dashboard-global'), erreur.message, 'erreur');
      } finally { bouton.disabled = false; }
    });

    const formulaireStock = document.getElementById('formulaire-stock-global');
    formulaireStock?.addEventListener('submit', async (evenement) => {
      evenement.preventDefault();
      const faible = Number(formulaireStock.elements.namedItem('stock.low_threshold_default').value);
      const critique = Number(formulaireStock.elements.namedItem('stock.warning_threshold_default').value);
      const zoneMessage = document.getElementById('message-stock-global');
      if (!Number.isInteger(faible) || faible < 0 || faible > 100000
          || !Number.isInteger(critique) || critique < 0 || critique > 100000) {
        message(zoneMessage, 'Les deux seuils doivent être des entiers entre 0 et 100 000.', 'erreur');
        return;
      }
      if (critique > faible) {
        message(zoneMessage, 'Le seuil « dernières unités » ne peut pas dépasser le seuil « stock faible ».', 'erreur');
        return;
      }
      const bouton = formulaireStock.querySelector('button[type=submit]');
      bouton.disabled = true;
      try {
        await API.put('/api/admin/settings', {
          'consignment.expiry_days': Number(formulaireStock.elements.namedItem('consignment.expiry_days').value),
          'consignment.allow_partial': formulaireStock.elements.namedItem('consignment.allow_partial').checked,
          'stock.low_threshold_default': faible,
          'stock.warning_threshold_default': critique,
          'stock.allow_custom_messages': formulaireStock.querySelector('input[name="stock.allow_custom_messages"]').checked,
          'stock.alert_staff_at_zero': formulaireStock.querySelector('input[name="stock.alert_staff_at_zero"]').checked,
          'stock.quantity_color': formulaireStock.querySelector('input[name="stock.quantity_color"]').value,
          'stock.quantity_size': formulaireStock.querySelector('select[name="stock.quantity_size"]').value,
          'stock.quantity_style': formulaireStock.querySelector('select[name="stock.quantity_style"]').value,
        });
        message(zoneMessage, 'Réglages de stock et de consignation enregistrés.', 'succes');
      } catch (erreur) {
        message(zoneMessage, erreur.message, 'erreur');
      } finally { bouton.disabled = false; }
    });
  }

  // ================================================================ MON COMPTE
  async function monCompte() {
    const [moi, donneesMoi] = await Promise.all([
      API.get('/api/auth/me'),
      API.get('/api/manager/me'),
    ]);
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

      `;
  }

  // ==========================================================================================
  // DEMANDES D'INSCRIPTION (§6 de l'intervention complémentaire)
  //
  // Le QR d'activation a été retiré : un marchand dépose lui-même son dossier depuis la page
  // d'inscription. Cette rubrique est le seul endroit où l'administration l'instruit :
  //   Valider             → le compte et son établissement s'ouvrent
  //   Refuser             → motif obligatoire, le compte reste fermé
  //   Demander une correction → motif obligatoire, le marchand peut corriger et resoumettre
  // ==========================================================================================
  // Les statuts renvoyés par l'API sont ceux du COMPTE (pending, active, activated, refused,
  // suspended, archived, correction). La table couvre les deux formes pour qu'aucun code
  // technique ne s'affiche jamais à l'écran.
  const LIBELLES_DEMANDE = {
    pending: ['En attente', 'attente'],
    correction: ['Correction demandée', 'attente'],
    active: ['Validé', 'actif'],
    activated: ['Validé', 'actif'],
    validated: ['Validé', 'actif'],
    refused: ['Refusé', 'refuse'],
    suspended: ['Suspendu', 'suspendu'],
    archived: ['Archivé', 'archive'],
  };

  /** Bandeau de résultat en haut de la vue : un simple retour visuel, sans modale. */
  function titreBandeau(texte, erreur = false) {
    let bandeau = document.getElementById('bandeau-demandes');
    if (!bandeau) {
      bandeau = document.createElement('div');
      bandeau.id = 'bandeau-demandes';
      bandeau.setAttribute('role', 'status');
      zone().prepend(bandeau);
    }
    bandeau.className = `message ${erreur ? 'erreur' : 'succes'} visible`;
    bandeau.textContent = texte;
  }

  async function demandes(filtres=new URLSearchParams(),charge=null) {
    if(!(filtres instanceof URLSearchParams))filtres=new URLSearchParams();
    const lire=()=>API.get('/api/admin/inscriptions?'+filtres);
    const [donnees,options]=charge||await Promise.all([lire(),Admin.etat.isAdmin?API.get('/api/public/registration/options'):null]);
    const { demandes: liste, compteurs } = donnees;
    const peutValider = Admin.etat.isAdmin && peut('merchants.validate');
    const peutRefuser = peut('merchants.refuse');
    const peutSuspendre = peut('merchants.suspend');

    zone().innerHTML = `
      <div class="bloc">
        <div class="bloc-entete">
          <h2>Demandes d’Inscription</h2>
          <div class="a-droite">
            <a class="secondaire bouton petit" href="/inscription" target="_blank" rel="noopener">Voir le formulaire public</a>
          </div>
        </div>
        <p class="aide">Un marchand dépose son dossier depuis la page d’inscription. Aucun QR code n’est
          nécessaire : une fois validé, il accède à son espace avec son identifiant et son mot de passe.</p>
        ${options?.countryRequired?`<form id="file-pdg" class="formulaire"><label class="champ">Pays<select name="country"><option value="">Tous les pays</option>${options.countries.map(p=>`<option value="${echapper(p.code)}"${filtres.get('country')===p.code?' selected':''}>${echapper(p.name)}</option>`).join('')}</select></label><label><input type="checkbox" name="unassigned" value="1"${filtres.has('unassigned')?' checked':''}> En attente, sans Gestionnaire</label><button class="principal" type="submit">Filtrer les demandes</button></form>`:''}
        <div class="grille-indicateurs" style="margin:14px 0">
          <div class="indicateur ${compteurs.pending ? 'accent' : ''}">
            <div class="libelle">En attente</div><div class="valeur">${compteurs.pending}</div>
            <div class="detail">À instruire</div></div>
          <div class="indicateur">
            <div class="libelle">Correction demandée</div><div class="valeur">${compteurs.correction}</div>
            <div class="detail">Attente du marchand</div></div>
          <div class="indicateur">
            <div class="libelle">Comptes ouverts</div><div class="valeur">${compteurs.validated}</div>
            <div class="detail">Ont accès à leur espace</div></div>
          <div class="indicateur">
            <div class="libelle">Refusées</div><div class="valeur">${compteurs.refused}</div>
            <div class="detail">Motif conservé</div></div>
        </div>
        ${liste.length ? `
        <table class="tableau">
          <thead><tr>
            <th>Établissement</th><th>Responsable</th><th>Contact</th><th>Déposée le</th><th>État</th><th>Actions</th>
          </tr></thead>
          <tbody>${liste.map((d) => {
            const [libelle, classe] = LIBELLES_DEMANDE[d.demande_statut] || [d.demande_statut, ''];
            const enAttente = d.demande_statut === 'pending';
            return `<tr>
              <td><strong>${echapper(d.venue_name)}</strong><br><span class="aide">${echapper(d.venue_type)} · ${echapper(d.city)}${d.countryCode?' · '+echapper(d.countryCode):''}</span></td>
              <td>${echapper(d.display_name)}<br><span class="mono aide">${echapper(d.username || '')}</span></td>
              <td>${echapper(d.phone || '—')}<br><span class="aide">${echapper(d.email || '—')}</span></td>
              <td>${dateHeure(d.created_at)}</td>
              <td><span class="etat ${classe}">${echapper(libelle)}</span>
                ${d.motif ? `<br><span class="aide">${echapper(d.motif)}</span>` : ''}</td>
              <td>
                ${enAttente && peutValider ? `<button type="button" class="principal petit" data-demande="valider" data-id="${echapper(d.id)}">Valider</button>` : ''}
                ${enAttente && peutValider ? `<button type="button" class="secondaire petit" data-demande="correction" data-id="${echapper(d.id)}">Demander une correction</button>` : ''}
                ${enAttente && peutRefuser ? `<button type="button" class="danger petit" data-demande="refuser" data-id="${echapper(d.id)}">Refuser</button>` : ''}
                ${enAttente && peutSuspendre ? `<button type="button" class="secondaire petit" data-demande="suspendre" data-id="${echapper(d.id)}">Suspendre</button>` : ''}
                ${!enAttente ? `<a class="secondaire bouton petit" href="#/marchands-fiche/${echapper(d.user_id)}">Voir la fiche</a>` : ''}
              </td></tr>`;
          }).join('')}</tbody>
        </table>` : vide('Aucune demande d’inscription pour le moment.')}
      </div>`;

    zone().querySelectorAll('[data-demande]').forEach((bouton) => {
      bouton.addEventListener('click', async () => {
        const action = bouton.dataset.demande;
        const id = bouton.dataset.id;
        const textes = {
          valider: { titre: 'Valider cette inscription ?', texte: 'Le compte et son établissement seront ouverts immédiatement. Le marchand pourra se connecter avec son mot de passe.',
            libelle: 'Valider', motif: false, danger: false, url: `/api/admin/merchants/${id}/validation` },
          refuser: { titre: 'Refuser cette inscription ?', texte: 'Le marchand ne pourra pas se connecter. Le motif est conservé et lui sera communiqué.',
            libelle: 'Refuser', motif: true, danger: true, url: `/api/admin/merchants/${id}/refus` },
          correction: { titre: 'Demander une correction ?', texte: 'Le dossier reste ouvert : le marchand peut se connecter pour lire le motif et corriger sa demande. Il repassera ensuite en validation.',
            libelle: 'Demander la correction', motif: true, danger: false, url: `/api/admin/merchants/${id}/correction` },
          suspendre: { titre: 'Suspendre cette demande ?', texte: 'Le compte et l’établissement resteront fermés. Les informations seront conservées et le motif sera visible dans le dossier.',
            libelle: 'Suspendre', motif: true, danger: true, url: `/api/admin/merchants/${id}/status` },
        };
        const configuration = textes[action];
        const accord = await confirmer(configuration);
        if (!accord) return;
        try {
          const corps = action === 'suspendre'
            ? { status: 'suspended', reason: accord.motif || '' }
            : { motif: accord.motif || '' };
          await API.post(configuration.url, corps);
          // `message` du module admin prend (élément, texte, type) : on affiche dans la zone de contenu.
          const confirmation = { valider: 'Inscription validée : le compte est ouvert.',
            refuser: 'Inscription refusée : le motif est conservé.',
            correction: 'Correction demandée : le marchand peut corriger son dossier.',
            suspendre: 'Demande suspendue : le motif est conservé.' }[action];
          titreBandeau(confirmation);
          await demandes(filtres);
        } catch (erreur) {
          titreBandeau(erreur.message, true);
        }
      });
    });
    const file=document.getElementById('file-pdg');if(file)file.onsubmit=e=>{e.preventDefault();void demandes(new URLSearchParams(new FormData(file))).catch(err=>titreBandeau(err.message,true));};
    suivreVue(zone().querySelector('.bloc-entete'),lire,donnees,next=>demandes(filtres,[next,options]));
  }

  return { tableauDeBord, listeIndicateur, marchands, ficheMarchand, demandes, gestionnaires, qr, historique, parametres, monCompte };
})();
