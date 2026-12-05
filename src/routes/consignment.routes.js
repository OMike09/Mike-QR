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

  app.get('/api/admin/consignments', async context => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.isPlatformAdmin) throw forbidden('Vue globale réservée au PDG.');
    context.res.setHeader('Cache-Control','no-store');
    const {rows}=await app.pool.query(`SELECT d.id,d.public_code,d.party_name,d.created_at,v.name AS venue_name,
      t.name AS type_name,t.unit_label,(c.deposit_id IS NOT NULL) AS cancelled,d.quantity-COALESCE(r.quantity,0) AS remaining,
      COALESCE(u.display_name,'') AS actor_name
      FROM consignment_transactions d JOIN venues v ON v.id=d.venue_id
      JOIN consignment_types t ON t.id=d.type_id AND t.venue_id=d.venue_id
      LEFT JOIN consignment_cancellations c ON c.deposit_id=d.id
      LEFT JOIN users u ON u.id=d.actor_id
      LEFT JOIN LATERAL (SELECT sum(x.quantity) AS quantity FROM consignment_transactions x
        WHERE x.venue_id=d.venue_id AND x.source_deposit_id=d.id AND x.direction='return') r ON true
      WHERE d.direction='deposit' AND ($1::text='' OR v.name ILIKE '%'||$1||'%' OR d.public_code=$1)
      ORDER BY d.created_at DESC,d.id DESC LIMIT 100`,[String(context.query.get('q')||'').trim().slice(0,120)]);
    return {data:rows};
  });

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

  app.post('/api/venues/:venueId/consignments/lookup', async (context) => {
    const venue = await ouvrir(context, 'consignment.create');
    context.res.setHeader('Cache-Control','no-store');
    return {data:await consignment.trouverReferenceParCode(venue.id, context.body?.code, context.auth.access.userId)};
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
  app.post('/api/venues/:venueId/consignments/deposits/:depositId/cancel',async context=>{
    const venue=await ouvrir(context,'consignment.manage');
    return {data:await consignment.annulerDepot(venue.id,context.params.depositId,context.body||{},contexteAudit(context))};
  });
  app.post('/api/venues/:venueId/consignments/deposits/:depositId/renew-code',async context=>{
    const venue=await ouvrir(context,'consignment.manage');
    context.res.setHeader('Cache-Control','no-store');
    return {data:await consignment.renouvelerCode(venue.id,context.params.depositId,context.body||{},contexteAudit(context))};
  });
  app.post('/api/venues/:venueId/consignments/deposits/:depositId/returns', async (context) => {
    const venue = await ouvrir(context, 'consignment.create');
    const result = await consignment.creerRestitution(venue.id, context.params.depositId,
      context.body || {}, contexteAudit(context));
    return { data: result, status: result.duplicate ? 200 : 201 };
  });
}

module.exports = { registerConsignmentRoutes };
