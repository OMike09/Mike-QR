'use strict';

// Routes de la phase 5 : traitement des commandes, historique, équipe, temps réel.
//
// Deux publics, un seul code métier :
//   • l'espace marchand / gérant   (/espace/)  → toutes les rubriques autorisées ;
//   • l'espace du personnel        (/equipe/)  → commandes et tables, écran tactile.
//
// Chaque route vérifie une permission NOMMÉE (`venues.getVenueOr404(access, id, permission)`),
// jamais un rôle écrit en dur : retirer un droit prend effet à la requête suivante.

const { forbidden, unauthorized, notFound, badRequest } = require('../http/http');
const { createClientService } = require('../modules/client/service');

function registerOrdersStaffRoutes(app, { venues, orders, staff, quotas = null, audit, sessions, auth, config }) {
  // Demandes d'annulation déposées par les clients : le personnel les voit et tranche.
  const client = createClientService({ pool: app.pool, orders, qr: null });
  const access = (context) => context.auth?.access || null;
  const besoin = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (permission && !context.auth.access.can(permission)) {
      throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    }
    return context.auth.access;
  };
  const venueFor = (context, permission) => venues.getVenueOr404(access(context), context.params.venueId, permission);
  const acteur = (context) => ({ actorId: context.auth.access.userId, actorLabel: context.auth.access.displayName });

  /** Résout « identifiant technique » ou « CMD-00012 » en identifiant de commande. */
  const commandeId = async (venueId, valeur) => {
    const texte = String(valeur || '');
    if (/^[0-9a-f-]{36}$/i.test(texte)) return texte;
    if (/^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{8}$/i.test(texte)) {
      const { rows } = await app.pool.query('SELECT id FROM orders WHERE venue_id=$1 AND reference=$2', [venueId, texte.toUpperCase()]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
      return rows[0].id;
    }
    const trouve = texte.match(/^(?:CMD-)?(\d{1,9})$/i);
    if (!trouve) throw badRequest('Identifiant de commande invalide.', 'ORDER_ID');
    const { rows } = await app.pool.query(
      'SELECT id FROM orders WHERE venue_id = $1 AND order_number = $2', [venueId, Number(trouve[1])]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
    return rows[0].id;
  };

  // ------------------------------------------------------------------ listes de travail
  app.get('/api/venues/:venueId/orders/nouvelles', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    const [liste, compteurs] = await Promise.all([orders.nouvelles(venue.id), orders.compter(venue.id)]);
    return { data: { commandes: liste, compteurs, statuts: orders.STATUTS, paiements: orders.PAIEMENTS } };
  });

  app.get('/api/venues/:venueId/orders/a-encaisser', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: { commandes: await orders.aEncaisser(venue.id) } };
  });

  app.get('/api/venues/:venueId/orders/compteurs', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: await orders.compter(venue.id) };
  });

  app.get('/api/venues/:venueId/orders/validees-payees', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    const limite = context.query.get('limit');
    return { data: await orders.valideesPayees(venue.id, {
      limit: limite === null || limite === '' ? 100 : Number(limite),
      depuis: context.query.get('depuis') || null,
      jusqua: context.query.get('jusqua') || null,
    }) };
  });

  app.get('/api/venues/:venueId/orders/historique', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    const q = context.query;
    return { data: await orders.historique(venue.id, {
      q: q.get('q') || '', statut: q.get('statut') || '', paiement: q.get('paiement') || '',
      table: q.get('table') || '', date: q.get('date') || '',
      depuis: q.get('depuis') || null, jusqua: q.get('jusqua') || null,
      limite: Number(q.get('limite') || 25) || 25, page: Number(q.get('page') || 1) || 1,
    }) };
  });

  // L'ancienne route générique reste (compatibilité des phases 3-4) mais ne mélange plus rien :
  // elle renvoie la liste brute, filtrable par statut.
  app.get('/api/venues/:venueId/orders/recherche', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: await orders.historique(venue.id, {
      q: context.query.get('q') || '', statut: context.query.get('statut') || '',
      paiement: context.query.get('paiement') || '', table: context.query.get('table') || '',
      date: context.query.get('date') || '', limite: Number(context.query.get('limite') || 25) || 25,
      page: Number(context.query.get('page') || 1) || 1,
    }) };
  });

  // La route générique (phase 1) reste AVANT les chemins de la phase 5 : sans cela, « /orders/detail »
  // serait interprété comme un identifiant de commande.
  app.get('/api/venues/:venueId/orders/:orderId', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: await orders.detail(venue.id, await commandeId(venue.id, context.params.orderId)) };
  });

  // ------------------------------------------------------------------ actions de traitement
  const action = (chemin, permission, executeur) => {
    app.post(chemin, async (context) => {
      const venue = await venueFor(context, permission);
      const id = await commandeId(venue.id, context.params.orderId);
      const resultat = await executeur({ venue, id, context });
      return { data: resultat };
    });
  };

  action('/api/venues/:venueId/orders/:orderId/accepter', 'orders.accept', ({ venue, id, context }) =>
    orders.accepter(venue.id, id, acteur(context)));

  action('/api/venues/:venueId/orders/:orderId/refuser', 'orders.refuse', ({ venue, id, context }) =>
    orders.refuser(venue.id, id, { ...acteur(context), reason: context.body?.reason || context.body?.motif }));

  action('/api/venues/:venueId/orders/:orderId/preparer', 'orders.update_status', ({ venue, id, context }) =>
    orders.avancer(venue.id, id, { ...acteur(context), status: 'preparing', reason: context.body?.reason }));

  action('/api/venues/:venueId/orders/:orderId/prete', 'orders.update_status', ({ venue, id, context }) =>
    orders.avancer(venue.id, id, { ...acteur(context), status: 'ready', reason: context.body?.reason }));

  action('/api/venues/:venueId/orders/:orderId/servie', 'orders.update_status', ({ venue, id, context }) =>
    orders.avancer(venue.id, id, { ...acteur(context), status: 'served', reason: context.body?.reason }));

  action('/api/venues/:venueId/orders/:orderId/terminee', 'orders.update_status', ({ venue, id, context }) =>
    orders.avancer(venue.id, id, { ...acteur(context), status: 'completed', reason: context.body?.reason }));

  action('/api/venues/:venueId/orders/:orderId/annuler', 'orders.cancel', ({ venue, id, context }) =>
    orders.annuler(venue.id, id, { ...acteur(context), reason: context.body?.reason || context.body?.motif }));

  action('/api/venues/:venueId/orders/:orderId/items/:itemId/indisponible', 'orders.update_status',
    ({ venue, id, context }) => orders.signalerIndisponible(venue.id, id, context.params.itemId,
      { ...acteur(context), reason: context.body?.reason || context.body?.motif }));

  // Cycle de vie générique (compatibilité des phases 1 à 4 + usage direct par l'interface).
  app.post('/api/venues/:venueId/orders/:orderId/status', async (context) => {
    const statut = String(context.body?.status || '');
    const permission = ['cancelled', 'refused'].includes(statut)
      ? (statut === 'refused' ? 'orders.refuse' : 'orders.cancel') : 'orders.update_status';
    const venue = await venueFor(context, permission);
    const id = await commandeId(venue.id, context.params.orderId);
    if (statut === 'confirmed') return { data: await orders.accepter(venue.id, id, acteur(context)) };
    if (statut === 'refused') {
      return { data: await orders.refuser(venue.id, id, { ...acteur(context), reason: context.body?.reason || context.body?.motif }) };
    }
    if (statut === 'cancelled') {
      return { data: await orders.annuler(venue.id, id, { ...acteur(context), reason: context.body?.reason || context.body?.motif }) };
    }
    if (['preparing', 'ready', 'served', 'completed'].includes(statut)) {
      return { data: await orders.avancer(venue.id, id, { ...acteur(context), status: statut, reason: context.body?.reason }) };
    }
    throw badRequest(`Statut inconnu : ${statut}.`, 'STATUS_INVALID');
  });

  // ------------------------------------------------------------------ table : commandes
  app.get('/api/venues/:venueId/tables/:tableId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    const [commandes, addition] = await Promise.all([
      orders.commandesDeTable(venue.id, context.params.tableId),
      orders.additionDeTable(venue.id, context.params.tableId),
    ]);
    return { data: { commandes, addition } };
  });

  // ------------------------------------------------------------------ annulations demandées par le client
  app.get('/api/venues/:venueId/annulations', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: await client.demandesEnAttente(venue.id) };
  });

  // Accepter une demande ANNULE la commande : il faut donc le droit d'annuler (orders.cancel).
  // Refuser laisse la commande vivre : c'est un simple traitement de commande (orders.update_status),
  // qu'un serveur possède. Le droit exigé suit donc la décision, jamais un rôle écrit en dur.
  app.post('/api/venues/:venueId/annulations/:requestId', async (context) => {
    const decision = context.body?.decision;
    if (!['accepted', 'refused'].includes(decision)) {
      throw badRequest('Décision attendue : accepted ou refused.', 'DECISION_INVALID');
    }
    const venue = await venueFor(context, decision === 'accepted' ? 'orders.cancel' : 'orders.update_status');
    const result = await client.deciderDemande(venue.id, context.params.requestId, {
      decision, note: context.body?.note,
      acteurId: context.auth.access.userId, acteurLabel: context.auth.access.displayName,
    });
    return { data: result };
  });

  // ------------------------------------------------------------------ temps réel
  // Flux d'événements (SSE) : le navigateur reçoit chaque nouvelle commande sans actualiser.
  // La permission est revérifiée à chaque battement (15 s) : un droit retiré coupe le flux.
  function lectureCurseur(c){
    const since=c.query.get('since')||new Date(Date.now()-5000).toISOString(),afterId=c.query.get('after')||null;
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z$/.test(since)||!Number.isFinite(Date.parse(since))||afterId&&!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(afterId))throw badRequest('Curseur invalide.');
    return {since,afterId};
  }
  app.get('/api/venues/:venueId/order-announcements',async c=>{
    besoin(c,'orders.view');if(c.auth.access.mustChangePassword)throw forbidden();
    const venue=await venueFor(c,'orders.view');c.res.setHeader('Cache-Control','private, no-store');
    const commandes=await orders.annonces(venue.id,lectureCurseur(c));
    return {data:{commandes,compteurs:await orders.compter(venue.id)}};
  });
  app.get('/api/venues/:venueId/events', async (context) => {
    besoin(context,'orders.view');if(context.auth.access.mustChangePassword)throw forbidden();
    const venue = await venues.getVenueOr404(context.auth.access, context.params.venueId, 'orders.view');
    const { res } = context;
    const userId = context.auth.access.userId;
    let curseur=lectureCurseur(context),lecture=false;

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.write(`event: pret\ndata: ${JSON.stringify({ venueId: venue.id, depuis: curseur.since })}\n\n`);

    let ferme = false;
    const fermer = () => { ferme = true; };
    context.req.on('close', fermer);
    context.req.on('error', fermer);

    const boucle = setInterval(async () => {
      if (ferme || res.writableEnded) { clearInterval(boucle); return; }
      if(lecture)return;lecture=true;
      try {
        // Le droit est relu EN BASE : une suspension ou un droit retiré coupe le flux au
        // battement suivant, sans attendre que le navigateur se reconnecte.
        const { access: frais } = await auth.authenticate(context.cookies[sessions.COOKIE]) || {};
        const autorise = frais && frais.userId===userId && !frais.mustChangePassword
          && frais.can('orders.view') && await venues.venueAccess(frais,venue.id);
        if (!autorise) {
          res.write('event: ferme\ndata: {"raison":"permission"}\n\n');
          clearInterval(boucle); res.end(); return;
        }
        const liste = await orders.annonces(venue.id, curseur);
        if (liste.length) {
          const fin=liste.at(-1);curseur={since:fin.cursor_at,afterId:fin.order_id};
          const compteurs = await orders.compter(venue.id);
          res.write(`event: commande\ndata: ${JSON.stringify({ commandes: liste, compteurs })}\n\n`);
        } else {
          res.write(': battement\n\n');
        }
      } catch (erreur) {
        console.error('[events] flux interrompu :', erreur.message);
        clearInterval(boucle);
        try { res.end(); } catch (_) { /* déjà fermé */ }
      }finally{lecture=false;}
    }, 1500);
    // Les minuteries ne doivent pas retenir le processus si la réponse est déjà fermée
    // (c'est le cas en test, et cela évite un arrêt qui ne vient jamais).
    boucle.unref?.();
    // Durée maximale d'un flux : le navigateur en rouvre un aussitôt (EventSource).
    const minuterie = setTimeout(() => { clearInterval(boucle); try { res.end(); } catch (_) { /* ignore */ } }, 10 * 60 * 1000);
    minuterie.unref?.();
    context.res.on('close', () => clearInterval(boucle));
    // On rend la main à la couche HTTP AVANT d'entretenir le flux : sinon le gestionnaire ne
    // rend jamais son résultat et le flux n'est jamais alimenté. `streamed` lui dit de laisser
    // la réponse ouverte ; les écritures suivantes partent depuis la boucle ci-dessus.
    setTimeout(() => { if (!ferme && !res.writableEnded) res.write(': ouverture\n\n'); }, 10);
    return { streamed: true };
  });

  // ------------------------------------------------------------------ équipe (comptes)
  app.get('/api/venues/:venueId/staff', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    const donnees = await staff.lister(context.auth.access, venue.id);
    // Quotas joints à la liste : l'écran affiche « 2 Gérants sur 2 autorisés » sans second appel.
    if (quotas) donnees.quotas = await quotas.etat(venue.id);
    return { data: donnees };
  });

  // -------- quotas de personnel (PDG ou gestionnaire disposant de staff.quotas)
  app.get('/api/admin/venues/:venueId/quotas', async (context) => {
    const access=besoin(context, 'staff.quotas');
    await require('../modules/admin/merchant-scope').verifierLieu(app.pool,context.params.venueId,access);
    if (!quotas) throw forbidden('Quotas indisponibles.', 'QUOTAS_UNAVAILABLE');
    return { data: await quotas.etat(context.params.venueId) };
  });

  app.put('/api/admin/venues/:venueId/quotas', async (context) => {
    const access=besoin(context, 'staff.quotas');
    await require('../modules/admin/merchant-scope').verifierLieu(app.pool,context.params.venueId,access);
    const corps = context.body || {};
    return { data: await quotas.definir(context.params.venueId, {
      maxManagers: corps.maxManagers === undefined ? undefined : corps.maxManagers,
      maxServers: corps.maxServers === undefined ? undefined : corps.maxServers,
      maxMerchants: corps.maxMerchants === undefined ? undefined : corps.maxMerchants,
      maxHotelStaff: corps.maxHotelStaff,
    }, { actor: { userId: context.auth.access.userId, displayName: context.auth.access.displayName,
      roles: context.auth.access.roles } }) };
  });

  app.get('/api/admin/venues/:venueId/merchant-accounts', async (context) => {
    const access=besoin(context, 'staff.quotas');
    await require('../modules/admin/merchant-scope').verifierLieu(app.pool,context.params.venueId,access);
    if (!quotas) throw forbidden('Quotas indisponibles.', 'QUOTAS_UNAVAILABLE');
    await quotas.etat(context.params.venueId);
    return { data: await quotas.listerMarchands(context.params.venueId) };
  });

  app.post('/api/admin/venues/:venueId/merchant-accounts', async (context) => {
    const access=besoin(context, 'staff.quotas');
    await require('../modules/admin/merchant-scope').verifierLieu(app.pool,context.params.venueId,access);
    if (!quotas) throw forbidden('Quotas indisponibles.', 'QUOTAS_UNAVAILABLE');
    if(require('../modules/admin/merchant-scope').manager(access))await require('../modules/admin/merchant-scope').verifierMarchand(app.pool,context.body?.userId,access);
    return { data: await quotas.attacherMarchand(context.params.venueId, context.body?.userId,
      { actor: { userId: context.auth.access.userId, displayName: context.auth.access.displayName } }), status: 201 };
  });

  app.post('/api/admin/venues/:venueId/merchant-accounts/:userId/status', async (context) => {
    const access=besoin(context, 'staff.quotas');
    await require('../modules/admin/merchant-scope').verifierLieu(app.pool,context.params.venueId,access);
    if (!quotas) throw forbidden('Quotas indisponibles.', 'QUOTAS_UNAVAILABLE');
    if(require('../modules/admin/merchant-scope').manager(access))await require('../modules/admin/merchant-scope').verifierMarchand(app.pool,context.params.userId,access);
    return { data: await quotas.statutMarchand(context.params.venueId, context.params.userId, context.body?.status,
      { actor: { userId: context.auth.access.userId, displayName: context.auth.access.displayName } }) };
  });

  app.get('/api/venues/:venueId/staff/options', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    const accordables = await staff.droitsAttribuables(context.auth.access);
    const { rows } = await app.pool.query(
      `SELECT code, label, category FROM permissions WHERE code = ANY($1::text[]) ORDER BY category, label`, [accordables]);
    return { data: { roles: staff.ROLES_EQUIPE.map((code) => ({ code, libelle: staff.ROLES_LABEL[code] })),
      permissions: rows, passwordMinLength: 12 } };
  });

  app.post('/api/venues/:venueId/staff', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    const resultat = await staff.creer(context.auth.access, venue.id, context.body || {},
      { ip: context.ip, requestId: context.requestId });
    return { data: resultat, status: 201 };
  });

  app.patch('/api/venues/:venueId/staff/:memberId', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    return { data: await staff.modifier(context.auth.access, venue.id, context.params.memberId, context.body || {}) };
  });

  app.put('/api/venues/:venueId/staff/:memberId/permissions', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    return { data: await staff.attribuerPermissions(context.auth.access, venue.id, context.params.memberId, {
      permissions: context.body?.permissions || [], retirer: context.body?.retirer || [] }) };
  });

  app.post('/api/venues/:venueId/staff/:memberId/statut', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    return { data: await staff.changerStatut(context.auth.access, venue.id, context.params.memberId, {
      statut: context.body?.statut, motif: context.body?.motif }) };
  });

  app.post('/api/venues/:venueId/staff/:memberId/code-acces', async context => {
    const venue=await venueFor(context,'venue.manage_staff');
    context.res.setHeader('Cache-Control','no-store');
    return {data:await staff.emettreCodeAcces(context.auth.access,venue.id,context.params.memberId)};
  });

  app.post('/api/venues/:venueId/staff/:memberId/reinitialiser', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    return { data: await staff.reinitialiserAcces(context.auth.access, venue.id, context.params.memberId,
      { password: context.body?.password }) };
  });

  app.get('/api/venues/:venueId/staff/:memberId/activite', async (context) => {
    const venue = await venueFor(context, 'venue.manage_staff');
    return { data: await staff.activite(context.auth.access, venue.id, context.params.memberId,
      { limit: Number(context.query.get('limit') || 100) }) };
  });

  // ------------------------------------------------------------------ mon espace (personnel)
  // Ce que l'écran du serveur a le droit d'afficher : établissement + permissions effectives.
  app.get('/api/equipe/etat', async (context) => {
    const utilisateur = besoin(context);
    const venuesUtilisateur = await venues.listVenues(utilisateur);
    const etablissement = await (async () => {
      const target=utilisateur.workspaceHotelId||context.query.get('restauration');const trouve=target?venuesUtilisateur.find(v=>v.id===target&&v.status==='active'&&v.venue_type==='hotel'):(venuesUtilisateur.find((v) => v.status === 'active') || venuesUtilisateur[0] || null);
      if (!trouve) return null;
      const { rows } = await app.pool.query('SELECT owner_id FROM venues WHERE id = $1', [trouve.id]);
      return { ...trouve, owner_id: rows[0]?.owner_id || null };
    })();
    return { data: {
      compte: { id: utilisateur.userId, nom: utilisateur.displayName, roles: utilisateur.roles,
        statut: utilisateur.status,
        motDePasseProvisoire: Boolean(utilisateur.mustChangePassword) },
      etablissement: etablissement && { id: etablissement.id, name: etablissement.name, slug: etablissement.slug, type:etablissement.venue_type, typeProfile:etablissement.type_profile, typeEnabled:etablissement.type_enabled },
      permissions: [...utilisateur.permissions].sort(),
      peut: {
        commandes: utilisateur.can('orders.view'),
        accepter: utilisateur.can('orders.accept'),
        refuser: utilisateur.can('orders.refuse'),
        avancer: utilisateur.can('orders.update_status'),
        annuler: utilisateur.can('orders.cancel'),
        tables: utilisateur.can('tables.view'),
        liberer: utilisateur.can('tables.release'),
        attribuerTables: utilisateur.can('tables.assign'),
        gererTables: utilisateur.can('tables.manage'),
        qr: utilisateur.can('venue.manage_qr'),
        stats: utilisateur.can('venue.view_stats'),
        encaisser: utilisateur.can('payments.record'),
        confirmer: utilisateur.can('payments.confirm'),
        equipe: utilisateur.can('venue.manage_staff'),
        // Phase 6.5 : de quoi n'afficher que les rubriques réellement utilisables.
        stocks: utilisateur.can('stock.view'),
        ajusterStock: utilisateur.can('stock.adjust'),
        approvisionnement: utilisateur.can('stock.purchase') || utilisateur.can('stock.transfer'),
        acheterStock: utilisateur.can('stock.purchase'),
        transfererReserve: utilisateur.can('stock.transfer'),
        consignations: utilisateur.can('consignment.view'),
        creerConsignation: utilisateur.can('consignment.create'),
        gererConsignation: utilisateur.can('consignment.manage'),
        notifications: utilisateur.can('notifications.view'),
        qrPublic: Boolean(etablissement && String(etablissement.owner_id || '') === String(utilisateur.userId)),
        parametres: utilisateur.can('venue.manage_settings') || utilisateur.can('catalog.manage'),
      },
      espace: utilisateur.can('catalog.manage') || utilisateur.can('venue.update') ? 'marchand' : 'personnel',
    } };
  });
}

module.exports = { registerOrdersStaffRoutes };
