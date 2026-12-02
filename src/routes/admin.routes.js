'use strict';

// Routes d'administration de la plateforme.
// Séparation stricte des espaces :
//   /api/admin/*        → PDG et gestionnaires de plateforme, chaque route exigeant SA permission ;
//   /api/manager/*      → espace gestionnaire : uniquement son propre compte, jamais les réglages PDG.
// Aucune route ne teste un rôle « en dur » : tout passe par les permissions de la phase 1.

const { badRequest, forbidden, notFound, unauthorized, conflict } = require('../http/http');

function registerAdminRoutes(app, { merchants, managers, announcements, settings, activity, stats, qrDirectory, audit, config,
  publicQr = null, stock = null, apparence = null }) {
  // Changement de mot de passe imposé : tant qu'il n'a pas eu lieu, seul l'accès à son propre
  // compte (et la déconnexion) reste possible. Le contrôle est ici, côté serveur : l'interface
  // ne peut pas le contourner.
  const changerMotDePasseDAbord = (context) => {
    if (context.auth && context.auth.access.mustChangePassword) {
      throw forbidden('Votre mot de passe doit être changé avant de continuer.', 'PASSWORD_CHANGE_REQUIRED');
    }
  };
  const actor = (context) => ({ userId: context.auth.access.userId, displayName: context.auth.access.displayName, roles: context.auth.access.roles });
  const need = (context, permission) => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    return context.auth.access;
  };
  const adminOnly = (context, message = 'Action réservée à l’administrateur général.') => {
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.isPlatformAdmin) throw forbidden(message, 'ADMIN_ONLY');
  };

  // ------------------------------------------------------------------ tableau de bord
  app.get('/api/admin/dashboard', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'stats.view_platform');
    const [tableau, serie] = await Promise.all([stats.dashboard(), stats.dailySeries(Number(context.query.get('days') || 7))]);
    return { data: { ...tableau, series: serie } };
  });

  // ------------------------------------------------------------------ détail d'un indicateur
  // Chaque indicateur du tableau de bord mène à sa liste réelle (aucune liste inventée).
  app.get('/api/admin/dashboard/:metric', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'stats.view_platform');
    const { metric } = context.params;
    const limite = Math.min(200, Number(context.query.get('limit') || 50));
    const requetes = {
      'merchants': `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.created_at, u.last_login_at
                      FROM users u WHERE EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
                     ORDER BY u.created_at DESC LIMIT $1`,
      'merchants-pending': `SELECT u.id, u.display_name, u.email, u.phone, u.created_at FROM users u
                      WHERE u.status = 'pending' AND u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
                     ORDER BY u.created_at LIMIT $1`,
      'merchants-active': `SELECT u.id, u.display_name, u.email, u.phone, u.last_login_at FROM users u
                      WHERE u.status = 'active' AND u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
                     ORDER BY u.display_name LIMIT $1`,
      'merchants-suspended': `SELECT u.id, u.display_name, u.email, u.status_reason, u.updated_at FROM users u
                      WHERE u.status = 'suspended' AND u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'merchant')
                     ORDER BY u.updated_at DESC LIMIT $1`,
      'managers': `SELECT u.id, u.display_name, u.username, u.status, u.last_login_at FROM users u
                      WHERE u.deleted_at IS NULL
                        AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role_code = 'platform_manager')
                     ORDER BY u.display_name LIMIT $1`,
      'qr': `SELECT q.id, q.public_code, q.label, q.is_active, q.scan_count, v.name AS venue_name
               FROM qr_codes q JOIN venues v ON v.id = q.venue_id
              WHERE q.deleted_at IS NULL ORDER BY q.created_at DESC LIMIT $1`,
      'orders': `SELECT o.id, o.reference, o.status, o.payment_status, o.total_xof, o.created_at, v.name AS venue_name
                   FROM orders o JOIN venues v ON v.id = o.venue_id ORDER BY o.created_at DESC LIMIT $1`,
      'orders-open': `SELECT o.id, o.reference, o.status, o.total_xof, o.created_at, v.name AS venue_name
                   FROM orders o JOIN venues v ON v.id = o.venue_id
                  WHERE o.status NOT IN ('completed','cancelled') ORDER BY o.created_at DESC LIMIT $1`,
      'orders-paid': `SELECT o.id, o.reference, o.total_xof, o.payment_status, o.created_at, v.name AS venue_name
                   FROM orders o JOIN venues v ON v.id = o.venue_id
                  WHERE o.payment_status = 'paid' AND o.status <> 'cancelled' ORDER BY o.created_at DESC LIMIT $1`,
    };
    const sql = requetes[metric];
    if (!sql) throw notFound('Indicateur inconnu.');
    if (metric.startsWith('qr') && !access.can('qr.view_all')) throw forbidden('Permission manquante : qr.view_all.', 'MISSING_PERMISSION');
    if (metric.startsWith('orders') && !access.can('stats.view_platform')) throw forbidden('Permission manquante.', 'MISSING_PERMISSION');
    const { rows } = await app.pool.query(sql, [limite]);
    return { data: rows, metric };
  });

  // ------------------------------------------------------------------ marchands
  app.get('/api/admin/merchants', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'merchants.view');
    return { data: await merchants.list({
      search: context.query.get('search') || '', status: context.query.get('status') || 'all',
      city: context.query.get('city') || '', venueId: context.query.get('venueId') || '',
      limit: context.query.get('limit') || 50, offset: context.query.get('offset') || 0,
    }) };
  });

  /**
   * Création d'un marchand par l'administration (PDG ou gestionnaire autorisé).
   * Le compte naît « en attente » ; l'étape suivante est la génération de son QR d'activation.
   */
  app.post('/api/admin/merchants', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'merchants.validate');
    const corps = context.body || {};
    const { validatePassword, hashPassword } = require('../modules/security/passwords');
    const nom = String(corps.displayName || '').trim();
    if (nom.length < 3) throw badRequest('Indiquez le nom du responsable (3 caractères minimum).', 'NAME_REQUIRED');
    const username = String(corps.username || '').trim().toLowerCase().replace(/\s+/g, '.');
    const email = String(corps.email || '').trim().toLowerCase();
    if (!username && !email) throw badRequest('Un identifiant ou un e-mail est obligatoire.', 'IDENTIFIER_REQUIRED');
    if (email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) throw badRequest('Adresse e-mail invalide.', 'EMAIL_INVALID');
    const mdp = String(corps.password || '');
    const controle = validatePassword(mdp);
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');
    try {
      const resultat = await merchants.create({
        displayName: nom, email, username, phone: String(corps.phone || '').slice(0, 30),
        passwordHash: await hashPassword(mdp), city: String(corps.city || 'Abidjan').slice(0, 60),
        venueName: String(corps.venueName || '').trim().slice(0, 120),
        actor: { userId: access.userId, displayName: access.displayName, roles: [...access.roles] },
        requestId: context.requestId,
      });
      return { data: resultat, status: 201 };
    } catch (erreur) {
      if (erreur.code === '23505') throw conflict('Cet identifiant ou cet e-mail est déjà utilisé.', 'IDENTIFIER_TAKEN');
      throw erreur;
    }
  });

  app.get('/api/admin/merchants/:merchantId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'merchants.view');
    return { data: await merchants.detail(context.params.merchantId) };
  });

  app.post('/api/admin/merchants/:merchantId/status', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'merchants.view');
    const cible = context.body?.status;
    // `correction` : demander une précision au marchand. C'est un geste de validation (on ne
    // refuse pas), donc la même permission que la validation.
    const permission = { active: 'merchants.validate', refused: 'merchants.refuse', suspended: 'merchants.suspend',
      pending: 'merchants.validate', correction: 'merchants.validate' }[cible];
    if (!permission) throw badRequest('Statut invalide.');
    if (!access.can(permission)) throw forbidden(`Permission manquante : ${permission}.`, 'MISSING_PERMISSION');
    const resultat = await merchants.changeStatus({
      merchantId: context.params.merchantId, status: cible, reason: context.body?.reason || '',
      actor: actor(context), requestId: context.requestId, ip: context.ip });
    return { data: resultat };
  });

  app.delete('/api/admin/merchants/:merchantId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'merchants.archive');
    const resultat = await merchants.archive({
      merchantId: context.params.merchantId, reason: context.body?.reason || '',
      actor: actor(context), requestId: context.requestId });
    return { data: resultat };
  });

  // ------------------------------------------------------------------ gestionnaires
  app.get('/api/admin/managers', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'managers.view');
    return { data: await managers.list({
      search: context.query.get('search') || '', status: context.query.get('status') || 'all',
      callerId: access.userId, includeAll: access.can('managers.view') }) };
  });

  app.get('/api/admin/managers/permissions', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.view');
    return { data: await managers.delegablePermissions() };
  });

  app.get('/api/admin/managers/:managerId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.view');
    return { data: await managers.detail(context.params.managerId) };
  });

  app.post('/api/admin/managers', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'managers.create');
    // Créer un gestionnaire avec des droits que l'on n'a pas soi-même serait une élévation
    // de privilèges : chaque permission demandée doit être détenue par le créateur.
    for (const permission of context.body?.permissions || []) {
      if (!access.can(permission)) throw forbidden(`Vous ne pouvez pas déléguer ${permission} : vous ne la détenez pas.`, 'PRIVILEGE_ESCALATION');
    }
    return { data: await managers.create({ ...(context.body || {}), actor: actor(context), requestId: context.requestId }), status: 201 };
  });

  app.patch('/api/admin/managers/:managerId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.edit');
    return { data: await managers.update({ managerId: context.params.managerId, fields: context.body || {},
      actor: actor(context), requestId: context.requestId }) };
  });

  app.post('/api/admin/managers/:managerId/status', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'managers.suspend');
    return { data: await managers.changeStatus({ managerId: context.params.managerId, status: context.body?.status,
      reason: context.body?.reason || '', actor: actor(context), requestId: context.requestId }) };
  });

  app.post('/api/admin/managers/:managerId/reset-access', async (context) => {
    changerMotDePasseDAbord(context);
    adminOnly(context, 'La réinitialisation d’accès est réservée à l’administrateur général.');
    return { data: await managers.resetAccess({ managerId: context.params.managerId, newPassword: context.body?.password,
      actor: actor(context), requestId: context.requestId }) };
  });

  app.put('/api/admin/managers/:managerId/permissions', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'managers.permissions');
    for (const permission of context.body?.permissions || []) {
      if (!access.can(permission)) throw forbidden(`Vous ne pouvez pas accorder ${permission} : vous ne la détenez pas.`, 'PRIVILEGE_ESCALATION');
    }
    return { data: await managers.setPermissions({ managerId: context.params.managerId, permissions: context.body?.permissions || [],
      actor: actor(context), requestId: context.requestId }) };
  });

  // ------------------------------------------------------------------ annonces et campagnes
  app.get('/api/admin/announcement-campaigns', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.campagneList() };
  });
  app.post('/api/admin/announcement-campaigns', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.saveCampaign({ fields: context.body || {}, actor: actor(context), requestId: context.requestId }), status: 201 };
  });
  app.patch('/api/admin/announcement-campaigns/:id', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.saveCampaign({ id: context.params.id, fields: context.body || {}, actor: actor(context), requestId: context.requestId }) };
  });
  app.get('/api/admin/announcement-campaigns/:id/stats', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.campaignStats(context.params.id) };
  });
  app.get('/api/admin/announcement-venues', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    const { rows } = await app.pool.query(
      `SELECT id, name, city, status FROM venues WHERE deleted_at IS NULL ORDER BY name LIMIT 500`);
    return { data: rows };
  });
  app.get('/api/admin/announcements', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.list({ status: context.query.get('status') || 'all',
      search: context.query.get('search') || '', campaignId: context.query.get('campaignId') || '' }) };
  });
  app.get('/api/admin/announcements/:id', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.detail(context.params.id) };
  });
  app.post('/api/admin/announcements', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.save({ fields: context.body || {}, actor: actor(context), requestId: context.requestId }), status: 201 };
  });
  app.patch('/api/admin/announcements/:id', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.save({ id: context.params.id, fields: context.body || {}, actor: actor(context), requestId: context.requestId }) };
  });
  app.post('/api/admin/announcements/:id/publish', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.publish(context.params.id, { actor: actor(context), requestId: context.requestId }) };
  });
  app.post('/api/admin/announcements/:id/pause', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.pause(context.params.id, { actor: actor(context), requestId: context.requestId }) };
  });
  app.post('/api/admin/announcements/:id/archive', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'announcements.manage');
    return { data: await announcements.archive(context.params.id, { actor: actor(context), requestId: context.requestId }) };
  });

  // ------------------------------------------------------------------ QR et scans
  app.get('/api/admin/qr', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'qr.view_all');
    return { data: await qrDirectory.list({
      venueId: context.query.get('venueId') || null, status: context.query.get('status') || 'all',
      search: context.query.get('search') || '', limit: context.query.get('limit') || 100, offset: context.query.get('offset') || 0 }) };
  });

  // -------- PHASE 6.5 : QR PUBLICS D'ÉTABLISSEMENT — consultation et contrôle seulement.
  // La GÉNÉRATION appartient au marchand (routes /api/venues/:id/qr-public). L'administration ne
  // peut pas créer d'affiche à sa place : elle peut constater, suspendre et révoquer.
  if (publicQr) {
    app.get('/api/admin/qr-publics', async (context) => {
      changerMotDePasseDAbord(context);
      need(context, 'accounts.view');
      return { data: await publicQr.listerPourAdministration({
        recherche: context.query.get('recherche') || context.query.get('search') || '',
        statut: context.query.get('statut') || context.query.get('status') || 'all',
        limite: context.query.get('limite') || context.query.get('limit') || 100 }) };
    });

    app.post('/api/admin/qr-publics/:qrId/revoquer', async (context) => {
      changerMotDePasseDAbord(context);
      need(context, 'qr.public_revoke');
      const { rows } = await app.pool.query('SELECT venue_id FROM qr_codes WHERE id = $1 AND kind = \'venue\'', [context.params.qrId]);
      if (!rows.length) throw notFound('QR public introuvable.', 'PUBLIC_QR_NOT_FOUND');
      return { data: await publicQr.revoquer({ venueId: rows[0].venue_id, qrId: context.params.qrId,
        motif: context.body?.motif || '', by: 'admin', actor: actor(context), requestId: context.requestId }) };
    });
  }

  // -------- PHASE 6.5 : STOCKS, vue d'ensemble réservée à l'administration.
  if (stock) {
    app.get('/api/admin/venues/:venueId/stocks', async (context) => {
      changerMotDePasseDAbord(context);
      need(context, 'stock.view');
      return { data: await stock.tableau(context.params.venueId, { limite: context.query.get('limit') || 200 }) };
    });
  }

  // ------------------------------------------------------------------ historique
  app.get('/api/admin/activity', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'audit.view');
    return { data: await activity.list({
      actorId: context.query.get('actorId') || null, action: context.query.get('action') || '',
      venueId: context.query.get('venueId') || null, search: context.query.get('search') || '',
      from: context.query.get('from') || null, to: context.query.get('to') || null,
      result: context.query.get('result') || '', limit: context.query.get('limit') || 100, offset: context.query.get('offset') || 0 }) };
  });

  app.get('/api/admin/activity/export.csv', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'audit.view');
    const csv = await activity.exportCsv({
      actorId: context.query.get('actorId') || null, action: context.query.get('action') || '',
      venueId: context.query.get('venueId') || null, search: context.query.get('search') || '' });
    return { data: { csv, filename: `activite-${new Date().toISOString().slice(0, 10)}.csv` } };
  });

  // ------------------------------------------------------------------ paramètres
  app.get('/api/admin/settings', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.can('settings.branding') && !context.auth.access.can('settings.general') && !context.auth.access.isPlatformAdmin) {
      throw forbidden('Permission manquante.', 'MISSING_PERMISSION');
    }
    const { values, meta } = await settings.all();
    const estPdg = context.auth.access.isPlatformAdmin;
    // Les paramètres sensibles ne sont pas simplement cachés dans l'interface : leur valeur
    // n'est pas renvoyée non plus à un gestionnaire. Les écritures sont vérifiées séparément
    // par le service de réglages.
    const clesReserveesPdg = [...settings.FAMILLES.security, ...(settings.FAMILLES.stock || []),
      ...(settings.FAMILLES.dashboard || []), 'stock.block_order_at_zero', 'stock.alert_staff_at_zero'];
    const masquer = Object.fromEntries(clesReserveesPdg.map((cle) => [cle, null]));
    const metaVisible = estPdg ? meta : meta.map((ligne) => clesReserveesPdg.includes(ligne.key)
      ? { ...ligne, value: null } : ligne);
    return { data: {
      values: estPdg ? values : { ...values, ...masquer },
      families: settings.FAMILLES, securityVisible: estPdg, meta: metaVisible } };
  });

  app.put('/api/admin/settings', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    // Deux formes acceptées : { "brand.name": "…" } ou { values: { … } } (celle qu'envoie l'interface).
    const corps = context.body || {};
    const changes = corps.values && typeof corps.values === 'object' ? corps.values : corps;
    return { data: await settings.update({ changes, access: context.auth.access,
      actor: actor(context), requestId: context.requestId }) };
  });

  // ------------------------------------------------------------------ apparence par interface (point 3)
  // Le PDG seul personnalise : les permissions « settings.branding » ne suffisent pas à changer
  // l'apparence d'une autre interface que celle qu'il administre.
  const peutApparence = (context) => Boolean(context.auth && (context.auth.access.isPlatformAdmin
    || context.auth.access.can('settings.branding')));

  app.get('/api/admin/apparence', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    if (!peutApparence(context)) throw forbidden('Permission manquante : personnaliser l’application.', 'MISSING_PERMISSION');
    return { data: {
      catalogue: apparence.catalogue(),
      interfaces: await apparence.publiques(),
      // Valeurs par défaut de la charte : « Annuler » et « Rétablir » y reviennent.
      globales: await settings.publicSettings(),
    } };
  });

  app.put('/api/admin/apparence/:interface', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    // Les couleurs de la plateforme sont une décision du PDG (règle déjà tenue par les
    // paramètres). Un gestionnaire peut CONSULTER l'apparence, pas la modifier.
    if (!context.auth.access.isPlatformAdmin) {
      throw forbidden('Seul le PDG définit l’apparence de la plateforme.', 'ADMIN_ONLY_APPEARANCE');
    }
    const corps = context.body || {};
    // `portee` : 'interface' (défaut) ou 'toutes'. Rien n'est appliqué avant cet appel : l'écran
    // ne fait que prévisualiser.
    const portee = corps.portee === 'toutes' ? 'toutes' : 'interface';
    const resultat = await apparence.enregistrer({
      interfaceCle: context.params.interface, changements: corps.changements || {},
      portee, actor: actor(context),
    });
    await audit.record({ actor: actor(context), action: 'appearance.applied', entityType: 'apparence',
      entityId: null, summary: portee === 'toutes'
        ? 'Apparence appliquée à toute l’application.'
        : `Apparence appliquée à l’interface « ${context.params.interface} ».`,
      after: corps.changements || {}, ip: context.ip, requestId: context.requestId });
    return { data: resultat };
  });

  app.delete('/api/admin/apparence/:interface', async (context) => {
    changerMotDePasseDAbord(context);
    if (!context.auth) throw unauthorized();
    if (!context.auth.access.isPlatformAdmin) {
      throw forbidden('Seul le PDG définit l’apparence de la plateforme.', 'ADMIN_ONLY_APPEARANCE');
    }
    return { data: await apparence.retablir({ interfaceCle: context.params.interface, actor: actor(context) }) };
  });

  // ------------------------------------------------------------------ comptes et sessions (phase 1 conservée)
  app.get('/api/admin/users', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'platform.manage_users');
    const search = String(context.query.get('search') || '').trim();
    const { rows } = await app.pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.is_platform_admin, u.created_at, u.last_login_at,
              ARRAY(SELECT DISTINCT ur.role_code::text FROM user_roles ur WHERE ur.user_id = u.id) AS roles
         FROM users u
        WHERE u.deleted_at IS NULL AND ($1 = '' OR u.display_name ILIKE '%'||$1||'%' OR u.email ILIKE '%'||$1||'%' OR u.username ILIKE '%'||$1||'%')
        ORDER BY u.created_at DESC LIMIT 200`, [search]);
    return { data: rows };
  });

  app.get('/api/admin/audit', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'platform.view_audit');
    return { data: await audit.list({ limit: Math.min(500, Number(context.query.get('limit') || 100)) }) };
  });

  app.get('/api/admin/sessions', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'platform.manage_users');
    const { rows } = await app.pool.query(
      `SELECT s.id, s.user_id, u.display_name, s.created_at, s.last_seen_at, s.absolute_expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND s.absolute_expires_at > now() ORDER BY s.last_seen_at DESC LIMIT 200`);
    return { data: rows };
  });

  app.delete('/api/admin/sessions/:sessionId', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'platform.manage_users');
    const { rowCount } = await app.pool.query(
      "UPDATE sessions SET revoked_at = now(), revoked_reason = 'admin_revoke' WHERE id = $1 AND revoked_at IS NULL", [context.params.sessionId]);
    if (!rowCount) throw notFound('Session introuvable ou déjà fermée.');
    await audit.record({ actor: actor(context), action: 'session.revoked', entityType: 'session',
      entityId: context.params.sessionId, summary: 'Session révoquée par l’administration.', ip: context.ip, requestId: context.requestId });
    return { data: { ok: true } };
  });


  // ------------------------------------------------------------------ établissements (vue PDG)
  app.get('/api/admin/venues', async (context) => {
    changerMotDePasseDAbord(context);
    need(context, 'platform.manage_venues');
    const { rows } = await app.pool.query(
      `SELECT v.id, v.name, v.slug, v.venue_type, v.status, v.city, v.created_at,
              u.display_name AS owner_name, u.email AS owner_email
         FROM venues v JOIN users u ON u.id = v.owner_id
        WHERE v.deleted_at IS NULL ORDER BY v.created_at DESC`);
    return { data: rows };
  });

  // ------------------------------------------------------------------ comptes : création et surcharges (phase 1 conservée)
  app.post('/api/admin/users', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'platform.manage_users');
    const { hashPassword: hacher, validatePassword: valider } = require('../modules/security/passwords');
    const corps = context.body || {};
    const controle = valider(corps.password);
    if (!controle.ok) throw badRequest(controle.message, 'WEAK_PASSWORD');
    if (!corps.displayName) throw badRequest('Le nom affiché est obligatoire.');
    const roles = Array.isArray(corps.roles) ? corps.roles : [];
    // Seul un administrateur général peut créer un autre administrateur général : la règle est
    // ici ET dans la base (un gestionnaire ne peut pas s'auto-promouvoir).
    if (roles.includes('platform_admin') && !access.isPlatformAdmin) {
      throw forbidden('Seul l’administrateur général peut créer un autre administrateur général.', 'ADMIN_ONLY');
    }
    const inconnus = roles.filter((role) => !['platform_manager', 'merchant', 'venue_manager', 'waiter', 'waitress', 'customer', 'platform_admin'].includes(role));
    if (inconnus.length) throw badRequest(`Rôle inconnu ou interdit : ${inconnus.join(', ')}.`);
    const hash = await hacher(corps.password);
    try {
      const client = await app.pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `INSERT INTO users (email, username, display_name, phone, password_hash, status, must_change_password, is_platform_admin)
           VALUES ($1,$2,$3,$4,$5,'active',true,$6) RETURNING id, display_name, email, username, created_at`,
          [corps.email || null, corps.username || null, String(corps.displayName).slice(0, 160), corps.phone || '',
            hash, roles.includes('platform_admin')]);
        for (const role of roles) {
          await client.query('INSERT INTO user_roles (user_id, role_code, granted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
            [rows[0].id, role, access.userId]);
        }
        await client.query(
          `INSERT INTO audit_log (actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, request_id)
           VALUES ($1,$2,$3,'user.created','user',$4,$5,$6)`,
          [access.userId, access.displayName, (access.roles || []).join(''), rows[0].id,
            `Compte « ${rows[0].display_name} » créé avec les rôles : ${roles.join(', ') || 'aucun'}.`, context.requestId]);
        await client.query('COMMIT');
        return { data: rows[0], status: 201 };
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch (_) { /* connexion perdue */ }
        throw error;
      } finally { client.release(); }
    } catch (error) {
      if (error.code === '23505') throw require('../http/http').conflict('Cet e-mail ou cet identifiant est déjà utilisé.', 'IDENTIFIER_TAKEN');
      throw error;
    }
  });

  app.put('/api/admin/users/:userId/permissions/:permission', async (context) => {
    changerMotDePasseDAbord(context);
    const access = need(context, 'platform.manage_users');
    const { userId, permission } = context.params;
    if (userId === access.userId) throw forbidden('Vous ne pouvez pas modifier vos propres permissions.', 'SELF_PERMISSION');
    const allowed = Boolean(context.body?.allowed);
    const connu = await app.pool.query('SELECT 1 FROM permissions WHERE code = $1', [permission]);
    if (!connu.rowCount) throw badRequest(`Permission inconnue : ${permission}.`);
    const existe = await app.pool.query('SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL', [userId]);
    if (!existe.rowCount) throw notFound('Utilisateur introuvable.');
    await app.pool.query(
      `INSERT INTO user_permissions (user_id, permission_code, allowed, reason, granted_by) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (user_id, permission_code) DO UPDATE SET allowed = EXCLUDED.allowed, reason = EXCLUDED.reason, granted_at = now()`,
      [userId, permission, allowed, String(context.body?.reason || '').slice(0, 500), access.userId]);
    await audit.record({ actor: actor(context), action: allowed ? 'permission.granted' : 'permission.revoked',
      entityType: 'user', entityId: userId, summary: `Permission ${permission} ${allowed ? 'accordée' : 'retirée'} explicitement.`,
      ip: context.ip, requestId: context.requestId });
    return { data: { userId, permission, allowed } };
  });

  // ------------------------------------------------------------------ espace gestionnaire (soi-même)
  // Un gestionnaire n'a ici accès QU'À son propre compte. Aucune route ne permet de modifier
  // ses propres permissions ni les paramètres de sécurité.
  app.get('/api/manager/me', async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    const { rows } = await app.pool.query(
      `SELECT u.id, u.display_name, u.email, u.username, u.phone, u.status, u.created_at, u.last_login_at, u.must_change_password
         FROM users u WHERE u.id = $1`, [access.userId]);
    const permissions = (await app.pool.query(
      `SELECT p.code, p.label, p.category FROM permissions p
        WHERE p.code = ANY($1::text[]) ORDER BY p.category, p.code`, [[...access.permissions]])).rows;
    return { data: { ...rows[0], isPlatformAdmin: access.isPlatformAdmin, permissions,
      announcements: await announcements.forUser(access.userId) } };
  });

  app.patch('/api/manager/me', async (context) => {
    if (!context.auth) throw unauthorized();
    const access = context.auth.access;
    // Champs modifiables par soi-même : identité de contact uniquement. Ni statut, ni permissions.
    const champs = {};
    for (const cle of ['displayName', 'email', 'phone']) if (context.body?.[cle] !== undefined) champs[cle] = context.body[cle];
    if (!Object.keys(champs).length) throw badRequest('Aucune modification fournie.');
    const resultat = await managers.update({ managerId: access.userId, fields: champs, actor: actor(context), requestId: context.requestId });
    return { data: resultat };
  });

  app.post('/api/manager/announcements/:id/read', async (context) => {
    if (!context.auth) throw unauthorized();
    return { data: await announcements.markRead(context.params.id, context.auth.access.userId) };
  });
}

module.exports = { registerAdminRoutes };
