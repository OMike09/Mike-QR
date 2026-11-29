'use strict';

// Établissements, personnel, catalogue, tables : les routes qui prouvent l'isolation.
// Chaque route commence par getVenueOr404(access, :venueId, permission) — aucune exception.

const { badRequest, notFound, conflict } = require('../http/http');

function registerVenueRoutes(app, { venues, audit, catalog, tables }) {
  const actor = (context) => ({
    userId: context.auth.access.userId,
    displayName: context.auth.access.displayName,
    roles: context.auth.access.roles,
  });

  // ---------------------------------------------------------------- liste et création
  app.get('/api/venues', async (context) => {
    if (!context.auth) throw require('../http/http').unauthorized();
    return { data: await venues.listVenues(context.auth.access) };
  });

  app.post('/api/venues', async (context) => {
    const access = context.auth?.access;
    if (!access) throw require('../http/http').unauthorized();
    // Seuls un commerçant, un gestionnaire autorisé ou le PDG peuvent créer un établissement.
    if (!access.can('platform.manage_venues') && !access.roles.includes('merchant')) {
      throw require('../http/http').forbidden('Permission manquante pour créer un établissement.', 'MISSING_PERMISSION');
    }
    const { name, slug, venueType = 'maquis', city = 'Abidjan' } = context.body || {};
    if (!name || String(name).trim().length < 2) throw badRequest('Le nom de l’établissement est obligatoire.');
    const cleanSlug = String(slug || name).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!/^[a-z0-9][a-z0-9-]{2,60}$/.test(cleanSlug)) throw badRequest('Le lien public de l’établissement est invalide.');
    try {
      const { rows } = await context.app.pool.query(
        `INSERT INTO venues (owner_id, name, slug, venue_type, city) VALUES ($1,$2,$3,$4,$5)
         RETURNING id, name, slug, venue_type, status, city, created_at`,
        [access.userId, String(name).trim().slice(0, 160), cleanSlug, venueType, city]);
      await audit.record({ actor: actor(context), venueId: rows[0].id, action: 'venue.created', entityType: 'venue',
        entityId: rows[0].id, summary: `Établissement « ${rows[0].name} » créé.`, ip: context.ip, requestId: context.requestId });
      return { data: rows[0] };
    } catch (error) {
      if (error.code === '23505') throw conflict('Ce lien public est déjà utilisé par un autre établissement.', 'SLUG_TAKEN');
      throw error;
    }
  });

  // ---------------------------------------------------------------- détail
  app.get('/api/venues/:venueId', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'venue.view');
    return { data: venue };
  });

  app.patch('/api/venues/:venueId', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId);
    // Modifier un établissement exige la permission, même pour le propriétaire.
    if (!context.auth.access.can('venue.update')) throw require('../http/http').forbidden('Permission manquante : venue.update.', 'MISSING_PERMISSION');
    const body = context.body || {};
    const fields = [];
    const values = [venue.id];
    for (const [key, column] of [['name', 'name'], ['description', 'description'], ['phone', 'phone'], ['address', 'address'], ['city', 'city']]) {
      if (body[key] !== undefined) { values.push(String(body[key]).slice(0, 2000)); fields.push(`${column} = $${values.length}`); }
    }
    if (body.orderingEnabled !== undefined) { values.push(Boolean(body.orderingEnabled)); fields.push(`ordering_enabled = $${values.length}`); }
    if (!fields.length) throw badRequest('Aucun champ modifiable fourni.');
    const { rows } = await context.app.pool.query(
      `UPDATE venues SET ${fields.join(', ')} WHERE id = $1 AND deleted_at IS NULL RETURNING id, name, slug, ordering_enabled, updated_at`, values);
    if (!rows.length) throw notFound('Établissement introuvable.');
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'venue.updated', entityType: 'venue', entityId: venue.id,
      summary: `Établissement « ${rows[0].name} » modifié.`, before: { name: venue.name }, after: rows[0], ip: context.ip, requestId: context.requestId });
    return { data: rows[0] };
  });

  // ---------------------------------------------------------------- personnel
  app.get('/api/venues/:venueId/staff', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId);
    if (!context.auth.access.can('venue.manage_staff') && !context.auth.access.can('venue.view')) {
      throw require('../http/http').forbidden('Permission manquante.', 'MISSING_PERMISSION');
    }
    const { rows } = await context.app.pool.query(
      `SELECT vm.id, vm.role_code, vm.status, vm.employee_code, vm.created_at,
              u.id AS user_id, u.display_name, u.username, u.phone, u.status AS user_status
         FROM venue_members vm JOIN users u ON u.id = vm.user_id
        WHERE vm.venue_id = $1 AND vm.status <> 'removed'
        ORDER BY vm.role_code, u.display_name`, [venue.id]);
    return { data: rows };
  });

  // ---------------------------------------------------------------- tables
  app.post('/api/venues/:venueId/tables', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'tables.manage');
    const table = await tables.create(venue.id, context.body || {});
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'table.created', entityType: 'service_point',
      entityId: table.id, summary: `${table.label} créée (numéro ${table.number} fourni par le serveur).`, ip: context.ip, requestId: context.requestId });
    return { data: table, status: 201 };
  });

  // ---------------------------------------------------------------- catalogue
  app.get('/api/venues/:venueId/products', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.view');
    const data = await catalog.listProducts(venue.id, {
      categoryId: context.query.get('categoryId') || null,
      availableOnly: context.query.get('availableOnly') === 'true',
    });
    return { data };
  });

  app.post('/api/venues/:venueId/products', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.manage');
    const product = await catalog.createProduct(venue.id, context.body || {});
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'product.created', entityType: 'product',
      entityId: product.id, summary: `Produit « ${product.name} » créé à ${product.price_xof} F CFA.`, ip: context.ip, requestId: context.requestId });
    return { data: product, status: 201 };
  });

  app.patch('/api/venues/:venueId/products/:productId', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.manage');
    const product = await catalog.updateProduct(venue.id, context.params.productId, context.body || {});
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'product.updated', entityType: 'product',
      entityId: product.id, summary: `Produit « ${product.name} » modifié.`, ip: context.ip, requestId: context.requestId });
    return { data: product };
  });

  app.delete('/api/venues/:venueId/products/:productId', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.manage');
    await catalog.archiveProduct(venue.id, context.params.productId);
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'product.archived', entityType: 'product',
      entityId: context.params.productId, summary: 'Produit archivé (suppression logique, historique conservé).', ip: context.ip, requestId: context.requestId });
    return { data: { ok: true } };
  });

  app.get('/api/venues/:venueId/categories', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.view');
    return { data: await catalog.listCategories(venue.id) };
  });

  app.post('/api/venues/:venueId/categories', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.manage');
    const category = await catalog.createCategory(venue.id, context.body || {});
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'category.created', entityType: 'category',
      entityId: category.id, summary: `Catégorie « ${category.name} » créée.`, ip: context.ip, requestId: context.requestId });
    return { data: category, status: 201 };
  });
}

module.exports = { registerVenueRoutes };
