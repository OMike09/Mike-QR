'use strict';

// Fournisseurs, bons d'achat et réserve : toutes les opérations sont cloisonnées par établissement.
const { unauthorized, forbidden } = require('../http/http');

function registerProcurementRoutes(app, { venues, procurement }) {
  const actor = (context) => ({ userId: context.auth.access.userId,
    displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const venueFor = (context, permission) => venues.getVenueOr404(context.auth?.access,
    context.params.venueId, permission);
  const activation = async (venue, context) => {
    if (context.auth?.access?.isPlatformAdmin) return;
    const { rows } = await app.pool.query(
      `SELECT status FROM users WHERE id=$1 AND deleted_at IS NULL`, [venue.owner_id]);
    if (!rows.length || !['active','activated'].includes(rows[0].status)) {
      throw forbidden('Compte non validé : les approvisionnements ne sont pas encore ouverts.', 'MERCHANT_NOT_ACTIVATED');
    }
  };
  const ouvrir = async (context, permission) => {
    if (!context.auth) throw unauthorized();
    const venue = await venueFor(context, permission);
    await activation(venue, context);
    return venue;
  };
  const ouvrirReserve = async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    const venue = await venues.getVenueOr404(access, context.params.venueId);
    if (!['stock.view','stock.purchase','stock.transfer'].some((permission) => access.can(permission))) {
      throw forbidden('Permission manquante pour consulter la réserve.', 'MISSING_PERMISSION');
    }
    await activation(venue, context);
    return venue;
  };
  const contexteAudit = (context) => ({ actor: actor(context), requestId: context.requestId });

  app.get('/api/venues/:venueId/suppliers', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.listerFournisseurs(venue.id, { archives: context.query.get('archives') === '1' }) };
  });
  app.post('/api/venues/:venueId/suppliers', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.creerFournisseur(venue.id, context.body || {}, contexteAudit(context)), status: 201 };
  });
  app.patch('/api/venues/:venueId/suppliers/:supplierId', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.modifierFournisseur(venue.id, context.params.supplierId,
      context.body || {}, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/suppliers/:supplierId/archive', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.archiverFournisseur(venue.id, context.params.supplierId, contexteAudit(context)) };
  });

  app.get('/api/venues/:venueId/purchase-orders', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.listerBons(venue.id, { limit: context.query.get('limit') || 100 }) };
  });
  app.get('/api/venues/:venueId/purchase-orders/:orderId', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.lireBon(venue.id, context.params.orderId) };
  });
  app.post('/api/venues/:venueId/purchase-orders', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.creerBon(venue.id, context.body || {}, contexteAudit(context)), status: 201 };
  });
  app.post('/api/venues/:venueId/purchase-orders/:orderId/commander', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.marquerCommandee(venue.id, context.params.orderId, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/purchase-orders/:orderId/recevoir', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.recevoirBon(venue.id, context.params.orderId,
      context.body || {}, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/purchase-orders/:orderId/annuler', async (context) => {
    const venue = await ouvrir(context, 'stock.purchase');
    return { data: await procurement.annulerBon(venue.id, context.params.orderId, contexteAudit(context)) };
  });

  app.get('/api/venues/:venueId/reserve', async (context) => {
    const venue = await ouvrirReserve(context);
    return { data: await procurement.lireReserve(venue.id) };
  });
  app.get('/api/venues/:venueId/reserve/mouvements', async (context) => {
    const venue = await ouvrirReserve(context);
    return { data: await procurement.lireMouvementsReserve(venue.id, {
      productId: context.query.get('productId') || null, limit: context.query.get('limit') || 100,
    }) };
  });
  app.post('/api/venues/:venueId/reserve/:productId/transferts', async (context) => {
    const venue = await ouvrir(context, 'stock.transfer');
    return { data: await procurement.transfererVersVente(venue.id, context.params.productId,
      context.body || {}, contexteAudit(context)), status: 201 };
  });
}

module.exports = { registerProcurementRoutes };
