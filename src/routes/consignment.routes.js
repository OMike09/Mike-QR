'use strict';

// Consignations : chaque opération est isolée par établissement et réautorisée à chaque requête.
const { unauthorized, forbidden } = require('../http/http');

function registerConsignmentRoutes(app, { venues, consignment }) {
  const actor = (context) => ({ userId: context.auth.access.userId,
    displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const venueFor = (context, permission) => venues.getVenueOr404(context.auth?.access,
    context.params.venueId, permission);
  const activation = async (venue, context) => {
    if (context.auth?.access?.isPlatformAdmin) return;
    const { rows } = await app.pool.query(
      'SELECT status FROM users WHERE id=$1 AND deleted_at IS NULL', [venue.owner_id]);
    if (!rows.length || !['active','activated'].includes(rows[0].status)) {
      throw forbidden('Compte non validé : la consignation n’est pas encore ouverte.', 'MERCHANT_NOT_ACTIVATED');
    }
  };
  const ouvrir = async (context, permission) => {
    if (!context.auth) throw unauthorized();
    const venue = await venueFor(context, permission);
    await activation(venue, context);
    return venue;
  };
  const contexteAudit = (context) => ({ actor: actor(context), requestId: context.requestId });

  app.get('/api/venues/:venueId/consignments/types', async (context) => {
    const venue = await ouvrir(context, 'consignment.view');
    const archives = context.query.get('archives') === '1';
    if (archives && !context.auth.access.can('consignment.manage')) {
      throw forbidden('Permission manquante : consignment.manage.', 'MISSING_PERMISSION');
    }
    return { data: await consignment.listerTypes(venue.id, { archives }) };
  });
  app.post('/api/venues/:venueId/consignments/types', async (context) => {
    const venue = await ouvrir(context, 'consignment.manage');
    return { data: await consignment.creerType(venue.id, context.body || {}, contexteAudit(context)), status: 201 };
  });
  app.patch('/api/venues/:venueId/consignments/types/:typeId', async (context) => {
    const venue = await ouvrir(context, 'consignment.manage');
    return { data: await consignment.modifierType(venue.id, context.params.typeId,
      context.body || {}, contexteAudit(context)) };
  });
  app.post('/api/venues/:venueId/consignments/types/:typeId/archive', async (context) => {
    const venue = await ouvrir(context, 'consignment.manage');
    return { data: await consignment.archiverType(venue.id, context.params.typeId, contexteAudit(context)) };
  });

  app.get('/api/venues/:venueId/consignments/balances', async (context) => {
    const venue = await ouvrir(context, 'consignment.view');
    return { data: await consignment.listerSoldes(venue.id, {
      search: context.query.get('q') || '', typeId: context.query.get('typeId') || null,
      includeClosed: context.query.get('closed') === '1', limit: context.query.get('limit') || 100,
    }) };
  });
  app.get('/api/venues/:venueId/consignments/transactions', async (context) => {
    const venue = await ouvrir(context, 'consignment.view');
    return { data: await consignment.listerTransactions(venue.id, {
      search: context.query.get('q') || '', typeId: context.query.get('typeId') || null,
      direction: context.query.get('direction') || '', limit: context.query.get('limit') || 100,
    }) };
  });
  app.post('/api/venues/:venueId/consignments/deposits', async (context) => {
    const venue = await ouvrir(context, 'consignment.create');
    const result = await consignment.creerDepot(venue.id, context.body || {}, contexteAudit(context));
    return { data: result, status: result.duplicate ? 200 : 201 };
  });
  app.post('/api/venues/:venueId/consignments/deposits/:depositId/returns', async (context) => {
    const venue = await ouvrir(context, 'consignment.create');
    const result = await consignment.creerRestitution(venue.id, context.params.depositId,
      context.body || {}, contexteAudit(context));
    return { data: result, status: result.duplicate ? 200 : 201 };
  });
}

module.exports = { registerConsignmentRoutes };
