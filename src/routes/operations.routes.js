'use strict';

// Routes d'exploitation : tables, QR, commandes, paiements. Réservées au personnel connecté.
// Le client final n'a que deux routes publiques, plus bas, et n'a jamais de session.

const { forbidden, unauthorized, notFound, badRequest } = require('../http/http');
const { withTransaction } = require('../db/pool');

function registerOperationsRoutes(app, { venues, tables, qr, orders, audit, config }) {
  const actor = (context) => ({ userId: context.auth.access.userId, displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const need = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
  };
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
    const result = await tables.release(venue.id, context.params.tableId, {
      closedBy: context.auth.access.userId, reason: context.body?.reason });
    return { data: result };
  });

  // ------------------------------------------------------------------ QR codes
  app.get('/api/venues/:venueId/qr-codes', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    return { data: await qr.list(venue.id) };
  });

  app.post('/api/venues/:venueId/tables/:tableId/qr-code', async (context) => {
    const venue = await venueFor(context, 'venue.manage_qr');
    const result = await qr.createForTable(venue.id, context.params.tableId, context.body || {});
    if (result.created) {
      await audit.record({ actor: actor(context), venueId: venue.id, action: 'qr.created', entityType: 'qr_code',
        entityId: result.id, summary: `QR code ${result.public_code} généré.`, ip: context.ip, requestId: context.requestId });
    }
    return { data: result, status: result.created ? 201 : 200 };
  });

  // ------------------------------------------------------------------ commandes
  app.get('/api/venues/:venueId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: await orders.listOrders(venue.id, { status: context.query.get('status'), limit: context.query.get('limit') }) };
  });

  app.post('/api/venues/:venueId/orders', async (context) => {
    const venue = await venueFor(context, 'orders.create');
    const result = await orders.createOrder({ venueId: venue.id, payload: context.body || {}, actorUserId: context.auth.access.userId });
    // Rejeu d'une même clé : on renvoie 200 avec la commande déjà créée, jamais un doublon.
    return { data: result, status: result.duplicated ? 200 : 201 };
  });

  app.get('/api/venues/:venueId/orders/:orderId', async (context) => {
    const venue = await venueFor(context, 'orders.view');
    return { data: await orders.getOrder(venue.id, context.params.orderId) };
  });

  app.post('/api/venues/:venueId/orders/:orderId/status', async (context) => {
    const venue = await venueFor(context, 'orders.update_status');
    const result = await orders.updateStatus(venue.id, context.params.orderId, {
      status: context.body?.status, actorUserId: context.auth.access.userId, reason: context.body?.reason });
    return { data: result };
  });

  app.post('/api/venues/:venueId/orders/:orderId/payments', async (context) => {
    const venue = await venueFor(context, 'payments.record');
    const result = await orders.recordPayment(venue.id, context.params.orderId, {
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
    const scanned = await qr.resolve(context.params.code);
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
