'use strict';

// Établissements, personnel, catalogue, tables : les routes qui prouvent l'isolation.
// Chaque route commence par getVenueOr404(access, :venueId, permission) — aucune exception.

const { badRequest, notFound, conflict, forbidden } = require('../http/http');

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
    // Seuls un marchand, un gestionnaire autorisé ou le PDG peuvent créer un établissement.
    if (!access.can('platform.manage_venues') && !access.roles.includes('merchant')) {
      throw require('../http/http').forbidden('Permission manquante pour créer un établissement.', 'MISSING_PERMISSION');
    }
    const direct=access.isPlatformAdmin||(access.roles.includes('platform_manager')&&access.can('platform.manage_venues'));
    const { name, slug, venueType = 'maquis', city = 'Abidjan' } = context.body || {};
    if (!name || String(name).trim().length < 2) throw badRequest('Le nom de l’établissement est obligatoire.');
    const cleanSlug = String(slug || name).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!/^[a-z0-9][a-z0-9-]{2,60}$/.test(cleanSlug)) throw badRequest('Le lien public de l’établissement est invalide.');
    try {
      const { rows } = await context.app.pool.query(
        `INSERT INTO venues (owner_id, name, slug, venue_type, city, status) VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, name, slug, venue_type, status, city, created_at`,
        [access.userId, String(name).trim().slice(0, 160), cleanSlug, venueType, city, direct?'active':'pending']);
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
    // Les couleurs appartiennent au PDG (point 3). L'ancienne route PATCH ignorait ces champs en
    // silence : le marchand croyait avoir changé ses couleurs, rien ne changeait. On refuse
    // désormais explicitement, comme le fait déjà la modification depuis l'espace marchand.
    if (body.colors !== undefined || body.couleurs !== undefined || body.theme !== undefined) {
      throw require('../http/http').forbidden(
        'Les couleurs de la plateforme sont définies par l’administrateur général. '
        + 'Vous gardez votre logo, vos photos et les informations de votre établissement.', 'ADMIN_ONLY_COLORS');
    }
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
  // Géré par la phase 5 (src/routes/orders-staff.routes.js) : la liste complète exige
  // `venue.manage_staff`, et les autres routes (/staff/:id/…) y vivent aussi.

  // ---------------------------------------------------------------- tables
  app.post('/api/venues/:venueId/tables', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'tables.manage');
    // Décision A : la création de tables ne dépend plus d'un QR d'activation (il n'en existe plus).
    // Le contrôle des droits `tables.manage` et l'état de l'établissement restent, eux, en place.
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

  // Modifier une catégorie : indispensable pour dire « toutes les boissons sont servies direct ».
  app.patch('/api/venues/:venueId/categories/:categoryId', async (context) => {
    const venue = await venues.getVenueOr404(context.auth?.access, context.params.venueId, 'catalog.manage');
    const category = await catalog.updateCategory(venue.id, context.params.categoryId, context.body || {});
    await audit.record({ actor: actor(context), venueId: venue.id, action: 'category.updated', entityType: 'category',
      entityId: category.id, summary: `Catégorie « ${category.name} » modifiée.`, ip: context.ip, requestId: context.requestId });
    return { data: category };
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
