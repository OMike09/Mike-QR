'use strict';

// Routes d'exploitation : tables, QR, commandes, paiements. Réservées au personnel connecté.
// Le client final n'a que deux routes publiques, plus bas, et n'a jamais de session.

const { forbidden, unauthorized, notFound, badRequest } = require('../http/http');
const { withTransaction } = require('../db/pool');
const { encoder } = require('../modules/qr/encodeur');
const { versSvg, versPng } = require('../modules/qr/rendu');
const { planchePdf } = require('../modules/qr/planche');

function registerOperationsRoutes(app, { venues, tables, qr, orders, audit, config }) {
  const actor = (context) => ({ userId: context.auth.access.userId, displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const need = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
  };
  /** « CMD-00012 » ou identifiant technique → identifiant de la commande. */
  const resoudreCommande = async (venueId, valeur) => {
    const texte = String(valeur || '');
    if (/^[0-9a-f-]{36}$/i.test(texte)) return texte;
    const trouve = texte.match(/^(?:CMD-)?(\d{1,9})$/i);
    if (!trouve) throw badRequest('Identifiant de commande invalide.', 'ORDER_ID');
    const { rows } = await app.pool.query('SELECT id FROM orders WHERE venue_id = $1 AND order_number = $2',
      [venueId, Number(trouve[1])]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
    return rows[0].id;
  };
  // Isolation : un établissement d'autrui est traité comme inexistant (404 uniforme, règle 04.2).
  const venueFor = (context, permission) => venues.getVenueOr404(context.auth?.access, context.params.venueId, permission);

  // ------------------------------------------------------------------ tables
  app.get('/api/venues/:venueId/tables', async (context) => {
    const venue = await venueFor(context, 'tables.view');
    return { data: await tables.list(venue.id) };
  });

  app.post('/api/venues/:venueId/tables/:tableId/occupy', async (context) => {
    const venue = await venueFor(context, 'tables.occupy');
    const result = await tables.occupy(venue.id, context.params.tableId, {
      openedBy: context.auth.access.userId, guestCount: context.body?.guestCount ?? null });
    return { data: result };
  });

  app.post('/api/venues/:venueId/tables/:tableId/release', async (context) => {
    const venue = await venueFor(context, 'tables.release');
    // `force` = l'utilisateur a vu l'avertissement « commande impayée » et a confirmé.
    const result = await tables.release(venue.id, context.params.tableId, {
      closedBy: context.auth.access.userId, reason: context.body?.reason,
      force: context.body?.force === true || context.body?.force === 'true' });
    return { data: result };
  });

  app.get('/api/venues/:venueId/tables/:tableId', async (context) => {
    const venue = await venueFor(context, 'tables.view');
    return { data: await tables.detail(venue.id, context.params.tableId) };
  });

  app.post('/api/venues/:venueId/tables', async (context) => {
    const venue = await venueFor(context, 'tables.manage');
    const table = await tables.create(venue.id, {
      label: context.body?.label, number: context.body?.number, seats: context.body?.seats,
      zone: context.body?.zone, actorId: context.auth.access.userId });
    return { data: table, status: 201 };
  });

  app.patch('/api/venues/:venueId/tables/:tableId', async (context) => {
    const venue = await venueFor(context, 'tables.manage');
    const table = await tables.modifier(venue.id, context.params.tableId, {
      label: context.body?.label, number: context.body?.number, seats: context.body?.seats,
      zone: context.body?.zone, isActive: context.body?.isActive,
    }, { actorId: context.auth.access.userId });
    return { data: table };
  });

  // Suppression = archivage : rien n'est effacé, l'historique reste consultable.
  app.delete('/api/venues/:venueId/tables/:tableId', async (context) => {
    const venue = await venueFor(context, 'tables.manage');
    const table = await tables.archiver(venue.id, context.params.tableId, {
      actorId: context.auth.access.userId, motif: context.body?.motif });
    return { data: { ...table, archived: true } };
  });

  // Statistiques de scans : bruts et uniques, par table et par jour.
  app.get('/api/venues/:venueId/qr-stats', async (context) => {
    const venue = await venueFor(context, 'venue.view_stats');
    const { rows: totaux } = await app.pool.query(
      `SELECT count(*)::int AS scans_bruts,
              count(*) FILTER (WHERE scan_kind = 'unique')::int AS visiteurs_uniques,
              max(scanned_at) AS dernier_scan
         FROM qr_scans WHERE venue_id = $1`, [venue.id]);
    const { rows: parTable } = await app.pool.query(
      `SELECT sp.id, sp.label, sp.number, sp.is_active, sp.deleted_at,
              q.public_code, q.is_active AS qr_actif,
              count(s.id)::int AS scans_bruts,
              count(s.id) FILTER (WHERE s.scan_kind = 'unique')::int AS visiteurs_uniques,
              max(s.scanned_at) AS dernier_scan
         FROM service_points sp
         LEFT JOIN qr_codes q ON q.service_point_id = sp.id AND q.is_active AND q.deleted_at IS NULL
         LEFT JOIN qr_scans s ON s.qr_code_id = q.id
        WHERE sp.venue_id = $1 AND sp.kind = 'table'
        GROUP BY sp.id, q.public_code, q.is_active
        ORDER BY sp.number NULLS LAST, sp.label`, [venue.id]);
    const { rows: parJour } = await app.pool.query(
      `SELECT to_char(date_trunc('day', scanned_at), 'YYYY-MM-DD') AS jour,
              count(*)::int AS scans_bruts,
              count(*) FILTER (WHERE scan_kind = 'unique')::int AS visiteurs_uniques
         FROM qr_scans WHERE venue_id = $1 AND scanned_at > now() - interval '30 days'
        GROUP BY 1 ORDER BY 1 DESC`, [venue.id]);
    return { data: { totaux: totaux[0], parTable, parJour } };
  });

  // ------------------------------------------------------------------ QR codes
  app.get('/api/venues/:venueId/qr-codes', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    return { data: await qr.list(venue.id) };
  });

  app.post('/api/venues/:venueId/tables/:tableId/qr-code', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    const rotation = Boolean(context.body?.rotate);
    const result = await qr.createForTable(venue.id, context.params.tableId, context.body || {},
      { actorId: context.auth.access.userId });
    if (result.created) {
      await audit.record({ actor: actor(context), venueId: venue.id, action: rotation ? 'qr.rotated' : 'qr.created',
        entityType: 'qr_code', entityId: result.id,
        summary: rotation
          ? `QR code régénéré : l'ancien lien est invalidé, le nouveau code public est ${result.public_code}.`
          : `QR code ${result.public_code} généré.`,
        ip: context.ip, requestId: context.requestId });
    }
    return { data: result, status: result.created ? 201 : 200 };
  });

  /**
   * Image du QR d'une table, rendue par le serveur : le lien encodé est TOUJOURS l'URL publique
   * calculée ici (domaine mikedigital.com), jamais une adresse d'hébergement technique.
   */
  app.get('/api/venues/:venueId/tables/:tableId/qr-image', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    const code = String(context.params.tableId);
    const { rows } = await app.pool.query(
      `SELECT q.public_code, q.is_active FROM qr_codes q
        WHERE q.service_point_id = $1 AND q.venue_id = $2 AND q.is_active AND q.deleted_at IS NULL`,
      [code, venue.id]);
    if (!rows.length) throw notFound('Aucun QR actif pour cette table.', 'QR_NOT_FOUND');
    const url = qr.publicUrl(rows[0].public_code);
    const matrice = encoder(url, { niveau: 'H' });
    const format = String(context.query.get('format') || 'svg').toLowerCase();
    const largeur = Math.max(120, Math.min(2000, Number(context.query.get('taille')) || 600));
    if (format === 'png') {
      return { raw: versPng(matrice, { taillePixels: largeur }), contentType: 'image/png',
        headers: { 'Content-Disposition': `inline; filename="qr-${rows[0].public_code}.png"` } };
    }
    return { raw: Buffer.from(versSvg(matrice, { taillePixels: largeur, titre: `QR ${venue.name}` }), 'utf8'),
      contentType: 'image/svg+xml; charset=utf-8' };
  });

  /**
   * Planche PDF de tous les QR de l'établissement : une page par table, QR + numéro + consigne.
   * Le PDF est construit ici, sans bibliothèque : un QR vectoriel, net à l'impression.
   */
  app.get('/api/venues/:venueId/qr-planche.pdf', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    const { rows } = await app.pool.query(
      `SELECT sp.number, sp.label, q.public_code
         FROM service_points sp
         JOIN qr_codes q ON q.service_point_id = sp.id AND q.is_active AND q.deleted_at IS NULL
        WHERE sp.venue_id = $1 AND sp.kind = 'table' AND sp.deleted_at IS NULL
        ORDER BY sp.number NULLS LAST, sp.label`, [venue.id]);
    if (!rows.length) throw notFound('Générez au moins un QR avant d’imprimer la planche.', 'NO_QR');
    const pdf = planchePdf(venue, rows.map((ligne) => ({ ...ligne, url: qr.publicUrl(ligne.public_code) })));
    return { raw: pdf, contentType: 'application/pdf',
      headers: { 'Content-Disposition': `inline; filename="qr-tables-${venue.slug || venue.id}.pdf"` } };
  });

  // ------------------------------------------------------------------ commandes
  app.get('/api/venues/:venueId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    // `limit` absent → undefined (et non null) : sinon le SQL compare « NULL » et ne renvoie rien.
    const limite = context.query.get('limit');
    return { data: await orders.listOrders(venue.id, {
      status: context.query.get('status') || null,
      limit: limite === null || limite === '' ? 100 : Number(limite) }) };
  });

  app.post('/api/venues/:venueId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.create');
    const result = await orders.createOrder({ venueId: venue.id, payload: context.body || {}, actorUserId: context.auth.access.userId });
    // Rejeu d'une même clé : on renvoie 200 avec la commande déjà créée, jamais un doublon.
    return { data: result, status: result.duplicated ? 200 : 201 };
  });

  app.post('/api/venues/:venueId/orders/:orderId/status', async (context) => {
    const venue = await venueFor(context, 'orders.update_status');
    const result = await orders.updateStatus(venue.id, await resoudreCommande(venue.id, context.params.orderId), {
      status: context.body?.status, actorUserId: context.auth.access.userId, reason: context.body?.reason });
    return { data: result };
  });

  // Le règlement d'une commande distincte de son traitement : c'est ici que l'espèce reçue est
  // enregistrée, puis confirmée séparément (permission payments.confirm).
  app.post('/api/venues/:venueId/orders/:orderId/payments', async (context) => {
    const venue = await venueFor(context, 'payments.record');
    const result = await orders.recordPayment(venue.id, await resoudreCommande(venue.id, context.params.orderId), {
      amount: context.body?.amount, method: context.body?.method, reference: context.body?.reference,
      actorUserId: context.auth.access.userId });
    return { data: result, status: 201 };
  });

  app.post('/api/venues/:venueId/payments/:paymentId/confirm', async (context) => {
    const venue = await venueFor(context, 'payments.confirm');
    const result = await orders.confirmPayment(venue.id, context.params.paymentId, { actorUserId: context.auth.access.userId });
    return { data: result };
  });

  // ------------------------------------------------------------------ public (client, sans compte)
  // Le QR détermine la table : le client ne choisit jamais sa table, et n'a pas de session.
  app.get('/api/public/qr/:code', async (context) => {
    // Clé de visite : cookie posé une fois, réutilisé au rechargement → pas de double comptage.
    let visiteur = context.cookies['md_visitor'];
    if (!visiteur || !/^[a-f0-9]{32}$/.test(visiteur)) {
      visiteur = require('crypto').randomBytes(16).toString('hex');
      context.setCookie('md_visitor', visiteur, { maxAge: 60 * 60 * 24 * 7, sameSite: 'Lax', httpOnly: true });
    }
    const scanned = await qr.resolve(context.params.code, visiteur);
    // Un produit masqué ou archivé n'apparaît jamais ici : c'est la requête qui le garantit,
    // pas l'interface. Les catégories masquées sortent aussi du menu.
    const menu = await context.app.pool.query(
      `SELECT p.id, p.name, p.description, p.price_xof, p.image_url, c.name AS category, c.image_url AS category_image
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id AND c.is_active AND c.deleted_at IS NULL
        WHERE p.venue_id = $1 AND p.is_available AND p.deleted_at IS NULL
          AND (p.category_id IS NULL OR c.id IS NOT NULL)
        ORDER BY c.position NULLS LAST, p.position, p.name`, [scanned.venue_id]);
    return { data: {
      venue: { name: scanned.venue_name, orderingEnabled: scanned.ordering_enabled,
        logo: (await context.app.pool.query('SELECT logo_url, theme FROM venues WHERE id = $1', [scanned.venue_id])).rows[0] },
      table: { label: scanned.table_label, number: scanned.table_number },
      menu: menu.rows,
      announcements: (await qr.announcementsForVenue(scanned.venue_id)).map((a) => ({ title: a.title, body: a.body, imageUrl: a.image_url })),
    } };
  });

  app.post('/api/public/qr/:code/orders', async (context) => {
    // `compter:false` : une commande n'est pas un scan, elle ne doit pas gonfler les statistiques.
    const scanned = await qr.resolve(context.params.code, null, { compter: false });
    if (!scanned.ordering_enabled) throw forbidden('Les commandes sont momentanément fermées pour cet établissement.', 'ORDERING_CLOSED');
    const idempotencyKey = String(context.body?.idempotencyKey || '').trim() || `anon-${context.requestId}`;
    // Aucun compte : la commande est rattachée à la table du QR, créée par le QR (created_by NULL).
    const result = await withTransaction(context.app.pool, async (client) =>
      orders.createOrderWithClient(client, {
        venueId: scanned.venue_id, items: context.body?.items || [], servicePointId: scanned.service_point_id,
        qrCodeId: scanned.id, customerName: context.body?.customerName, customerPhone: context.body?.customerPhone,
        customerNote: context.body?.customerNote, createdBy: null, idempotencyKey }));
    return { data: { reference: result.order.reference, total: result.order.total_xof, duplicated: result.duplicated,
      status: result.order.status, table: scanned.table_label }, status: result.duplicated ? 200 : 201 };
  });
}

module.exports = { registerOperationsRoutes };
