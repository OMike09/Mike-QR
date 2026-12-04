'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const {
  requirePlatformAccess,
  PLATFORM_PERMISSIONS,
  ROLE_LABELS,
  getManagerVenueIds,
} = require('../lib/permissions');
const {
  hashPassword,
  generateTemporaryPassword,
  validatePasswordStrength,
} = require('../lib/crypto-auth');
const {
  getAllSettingsMap,
  setSetting,
  buildPublicSettings,
} = require('../lib/settings');
const { logAudit } = require('../lib/audit');
const {
  adminInscriptionStreams,
  initSseResponse,
  sendSseEvent,
  getUnreadMessagesCount,
} = require('../lib/realtime');

const router = express.Router();

const APPARENCE_CATALOGUE = {
  interfaces: [
    { cle: 'connexion', titre: 'Connexion', description: 'Écran de connexion principal de la plateforme.' },
    { cle: 'client', titre: 'Interface Client (Menu QR)', description: 'Menu ouvert lors du scan d’un QR Code Client (taille de police par défaut agrandie).' },
    { cle: 'inscription', titre: 'Inscription Marchand', description: 'Formulaire public de demande d’ouverture d’établissement.' },
    { cle: 'administration', titre: 'Administration Générale', description: 'Espace PDG et Gestionnaires de Plateforme.' },
    { cle: 'marchand', titre: 'Espace Marchand', description: 'Espace de pilotage du propriétaire d’établissement.' },
    { cle: 'equipe', titre: 'Espace du Personnel', description: 'Poste de service des Gérants, Serveurs et Serveuses.' },
    { cle: 'fournisseur', titre: 'Espace Fournisseur', description: 'Espace dédié aux Fournisseurs partenaires.' },
  ],
  formes: [
    { cle: 'police', titre: 'Police d’Écriture', valeurs: { systeme: 'Système (Lisible)', arrondie: 'Arrondie', serif: 'Classique (Serif)' } },
    { cle: 'taille_texte', titre: 'Catégorie de Taille du Texte', valeurs: { normale: 'Normale (18 px)', grande: 'Grande par Défaut (20 px)', tres_grande: 'Très Grande (23 px)' } },
    { cle: 'font_size_px', titre: 'Taille Exacte de Police Client (px)', valeurs: { '16': '16 px', '18': '18 px', '20': '20 px (Par Défaut Recommandé)', '22': '22 px (Confort)', '24': '24 px (Très Large)', '26': '26 px (Accessibilité Maximale)' } },
    { cle: 'boutons', titre: 'Boutons', valeurs: { arrondis: 'Arrondis', carres: 'Angles Francs' } },
    { cle: 'cartes', titre: 'Cartes et Panneaux', valeurs: { ombrees: 'Ombrées', plates: 'Plates' } },
    { cle: 'bordures', titre: 'Bordures', valeurs: { fine: 'Fines', marquee: 'Marquées', aucune: 'Aucune' } },
    { cle: 'menu', titre: 'Menu Latéral', valeurs: { sombre: 'Sombre (Émeraude)', clair: 'Clair' } },
    { cle: 'notifications', titre: 'Notifications', valeurs: { pastille: 'Pastilles Pleines', contour: 'Contour' } },
    { cle: 'statuts', titre: 'Badges de Statut', valeurs: { pleins: 'Pleins', etiquettes: 'Étiquettes' } },
  ],
};

router.get('/api/manager/me', requirePlatformAccess(), async (req, res) => {
  const unreadMessages = await getUnreadMessagesCount(req.user.id);
  const permsDetailed = [...req.permissions].map((code) => ({
    code,
    label: PLATFORM_PERMISSIONS[code]?.label || code,
  }));
  const annRes = await query(`SELECT * FROM announcements WHERE status = 'published' ORDER BY published_at DESC LIMIT 20`);
  res.json({
    data: {
      user: req.user,
      username: req.user.username,
      last_login_at: req.user.last_login_at,
      permissions: permsDetailed,
      unreadMessages,
      announcements: annRes.rows.map((a) => ({ ...a, read: true })),
    },
  });
});

// Tableau de Bord Administration PDG (structure exacte attendue par admin/vues.js + indicateurs Fournisseurs & Consignations)
router.get('/api/admin/dashboard', requirePlatformAccess('stats.view_platform'), async (req, res) => {
  const [venuesRes, mgrRes, ordersRes, qrRes, supRes, consRes, actRes, unreadMessages] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'active')::int AS active,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'suspended')::int AS suspended
       FROM venues`
    ),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'active')::int AS active
       FROM users WHERE role = 'manager'`
    ),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'pending' AND created_at >= NOW() - INTERVAL '24 hours')::int AS pending_24h,
              COUNT(*) FILTER (WHERE status IN ('served', 'completed') AND payment_status = 'paid')::int AS paid,
              COALESCE(SUM(total_xof) FILTER (WHERE status IN ('served', 'completed') AND payment_status = 'paid'), 0)::bigint AS revenue
       FROM orders`
    ),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active,
              COALESCE(SUM(unique_scans_count), 0)::int AS scans,
              COALESCE(SUM(scans_count), 0)::int AS raw_scans
       FROM qr_codes`
    ),
    query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'active')::int AS active FROM supplier_profiles`),
    query(`SELECT COUNT(*) FILTER (WHERE status IN ('active', 'partial'))::int AS open FROM consignments_v2`),
    query(`SELECT * FROM audit_logs ORDER BY occurred_at DESC LIMIT 20`),
    getUnreadMessagesCount(req.user.id),
  ]);

  const series = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400 * 1000);
    const isoDay = d.toISOString().slice(0, 10);
    const dayCnt = await query(
      `SELECT COUNT(*)::int AS commandes FROM orders WHERE created_at::date = $1::date`,
      [isoDay]
    );
    series.push({
      jour: isoDay.slice(5),
      commandes: dayCnt.rows[0]?.commandes || 0,
      scans: 0,
    });
  }

  const v = venuesRes.rows[0] || { total: 0, active: 0, pending: 0, suspended: 0 };
  const m = mgrRes.rows[0] || { total: 0, active: 0 };
  const o = ordersRes.rows[0] || { total: 0, pending: 0, pending_24h: 0, paid: 0, revenue: 0 };
  const q = qrRes.rows[0] || { total: 0, active: 0, scans: 0, raw_scans: 0 };

  res.json({
    data: {
      merchants: v,
      venues: { total: v.total },
      managers: m,
      qr: { total: q.total, active: q.active, scans: q.scans, rawScans: q.raw_scans },
      orders: {
        total: o.total,
        pending: o.pending,
        pending_24h: o.pending_24h,
        paid: o.paid,
        revenue: Number(o.revenue || 0),
      },
      suppliers: supRes.rows[0] || { total: 0, active: 0 },
      openConsignments: consRes.rows[0]?.open || 0,
      unreadMessages,
      series,
      recentActivity: actRes.rows,
      generatedAt: new Date().toISOString(),
    },
  });
});

router.get('/api/admin/dashboard/:metric', requirePlatformAccess('stats.view_platform'), async (req, res) => {
  const m = String(req.params.metric || '');
  let sql = `SELECT o.id, COALESCE(o.order_code, o.reference) AS reference, v.name AS venue_name,
                    o.status, o.payment_status, o.total_xof, o.created_at
             FROM orders o JOIN venues v ON v.id::text = o.venue_id::text`;
  if (m.includes('attente')) sql += ` WHERE o.status = 'pending'`;
  else if (m.includes('payees')) sql += ` WHERE o.status IN ('served', 'completed') AND o.payment_status = 'paid'`;
  sql += ` ORDER BY o.created_at DESC LIMIT 200`;
  const r = await query(sql);
  res.json({ data: r.rows });
});

// Demandes d'inscription & Marchands
router.get('/api/admin/inscriptions/events', requirePlatformAccess('merchants.view'), async (req, res) => {
  initSseResponse(req, res);
  adminInscriptionStreams.add(res);
  req.on('close', () => adminInscriptionStreams.delete(res));
  const cnt = await query(`SELECT COUNT(*)::int AS pending FROM registration_requests WHERE status = 'pending'`);
  sendSseEvent(res, 'inscriptions', { pending: cnt.rows[0]?.pending || 0 });
});

router.get('/api/admin/inscriptions', requirePlatformAccess('merchants.view'), async (_req, res) => {
  const rows = await query(
    `SELECT r.*, u.username
     FROM registration_requests r
     LEFT JOIN users u ON u.id::text = r.user_id::text
     ORDER BY r.created_at DESC LIMIT 200`
  );
  const demandes = rows.rows.map((r) => ({
    ...r,
    demande_statut: r.status,
    motif: r.status_reason,
  }));
  const compteurs = {
    pending: demandes.filter((d) => d.status === 'pending').length,
    correction: demandes.filter((d) => d.status === 'correction').length,
    validated: demandes.filter((d) => ['active', 'validated', 'activated'].includes(d.status)).length,
    refused: demandes.filter((d) => d.status === 'refused').length,
  };
  res.json({ data: { demandes, compteurs } });
});

router.get('/api/admin/merchants', requirePlatformAccess('merchants.view'), async (req, res) => {
  const isManagerOnly = !req.user.is_platform_admin && req.user.role === 'manager';
  const status = String(req.query.status || req.query.statut || '').trim();
  const params = [];
  const clauses = [];

  if (isManagerOnly) {
    const allowedVenues = await getManagerVenueIds(req.user.id);
    params.push(allowedVenues);
    clauses.push(`v.id = ANY($${params.length}::text[])`);
  }
  if (status && status !== 'all') {
    params.push(status);
    clauses.push(`v.status = $${params.length}`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await query(
    `SELECT v.*,
            u.id AS user_id, u.display_name AS owner_name, u.display_name, u.username,
            u.email AS owner_email, u.phone AS owner_phone, u.status AS user_status,
            m.display_name AS manager_name,
            (SELECT COUNT(*)::int FROM products p WHERE p.venue_id = v.id AND p.archived_at IS NULL) AS products_count,
            (SELECT COUNT(*)::int FROM orders o WHERE o.venue_id = v.id) AS orders_count
     FROM venues v
     LEFT JOIN users u ON u.id::text = v.owner_user_id::text
     LEFT JOIN users m ON m.id::text = v.manager_user_id::text
     ${where}
     ORDER BY v.created_at DESC
     LIMIT 200`,
    params
  );
  res.json({ data: rows.rows });
});

router.get('/api/admin/merchants/:id', requirePlatformAccess('merchants.view'), async (req, res) => {
  const vRes = await query(
    `SELECT v.*, u.id AS user_id, u.display_name AS owner_name, u.display_name, u.username,
            u.email AS owner_email, u.phone AS owner_phone
     FROM venues v
     LEFT JOIN users u ON u.id::text = v.owner_user_id::text
     WHERE v.id = $1 OR u.id = $1 OR EXISTS (SELECT 1 FROM registration_requests rr WHERE rr.id = $1 AND rr.venue_id = v.id)
     LIMIT 1`,
    [req.params.id]
  );
  if (!vRes.rows.length) return res.status(404).json({ error: 'Établissement introuvable.' });
  res.json({ data: vRes.rows[0] });
});

async function resolveVenueFromAnyMerchantId(client, id) {
  const r = await client.query(
    `SELECT v.* FROM venues v
     WHERE v.id = $1 OR v.owner_user_id = $1
        OR EXISTS (SELECT 1 FROM registration_requests rr WHERE rr.id = $1 AND rr.venue_id = v.id)
     LIMIT 1`,
    [String(id)]
  );
  return r.rows[0] || null;
}

router.post('/api/admin/merchants/:id/validation', requirePlatformAccess('merchants.validate'), async (req, res) => {
  await withTransaction(async (client) => {
    const v = await resolveVenueFromAnyMerchantId(client, req.params.id);
    if (!v) return;
    await client.query(`UPDATE venues SET status = 'active', status_reason = NULL, updated_at = NOW() WHERE id = $1`, [v.id]);
    if (v.owner_user_id) {
      await client.query(`UPDATE users SET status = 'active', status_reason = NULL, updated_at = NOW() WHERE id = $1`, [v.owner_user_id]);
    }
    await client.query(`UPDATE registration_requests SET status = 'active', reviewed_by = $1, reviewed_at = NOW() WHERE venue_id = $2 OR id = $3`, [String(req.user.id), v.id, req.params.id]);
    await logAudit({
      client,
      venueId: v.id,
      actor: req.user,
      action: 'merchant.validate',
      entityType: 'venue',
      entityId: v.id,
      summary: `Établissement ${v.name} validé par ${req.user.display_name}`,
    });
  });
  res.json({ data: { status: 'active' } });
});

router.post('/api/admin/merchants/:id/refus', requirePlatformAccess('merchants.validate'), async (req, res) => {
  const motif = String(req.body?.motif || req.body?.reason || 'Demande refusée').slice(0, 400);
  await withTransaction(async (client) => {
    const v = await resolveVenueFromAnyMerchantId(client, req.params.id);
    if (!v) return;
    await client.query(`UPDATE venues SET status = 'refused', status_reason = $1, updated_at = NOW() WHERE id = $2`, [motif, v.id]);
    if (v.owner_user_id) {
      await client.query(`UPDATE users SET status = 'refused', status_reason = $1, updated_at = NOW() WHERE id = $2`, [motif, v.owner_user_id]);
    }
    await client.query(`UPDATE registration_requests SET status = 'refused', status_reason = $1, reviewed_by = $2, reviewed_at = NOW() WHERE venue_id = $3 OR id = $4`, [motif, String(req.user.id), v.id, req.params.id]);
  });
  res.json({ data: { status: 'refused' } });
});

router.post('/api/admin/merchants/:id/correction', requirePlatformAccess('merchants.validate'), async (req, res) => {
  const motif = String(req.body?.motif || req.body?.reason || 'Correction demandée').slice(0, 400);
  await withTransaction(async (client) => {
    const v = await resolveVenueFromAnyMerchantId(client, req.params.id);
    if (!v) return;
    await client.query(`UPDATE venues SET status = 'correction', status_reason = $1, updated_at = NOW() WHERE id = $2`, [motif, v.id]);
    await client.query(`UPDATE registration_requests SET status = 'correction', status_reason = $1, reviewed_by = $2, reviewed_at = NOW() WHERE venue_id = $3 OR id = $4`, [motif, String(req.user.id), v.id, req.params.id]);
  });
  res.json({ data: { status: 'correction' } });
});

router.post('/api/admin/merchants/:id/status', requirePlatformAccess('merchants.validate'), async (req, res) => {
  const status = ['active', 'suspended', 'pending'].includes(req.body?.status) ? req.body.status : 'active';
  const motif = String(req.body?.motif || req.body?.reason || '').slice(0, 400) || null;
  await withTransaction(async (client) => {
    const v = await resolveVenueFromAnyMerchantId(client, req.params.id);
    if (!v) return;
    await client.query(`UPDATE venues SET status = $1, status_reason = $2, updated_at = NOW() WHERE id = $3`, [status, motif, v.id]);
    if (v.owner_user_id) {
      await client.query(`UPDATE users SET status = $1, status_reason = $2, updated_at = NOW() WHERE id = $3`, [status, motif, v.owner_user_id]);
    }
  });
  res.json({ data: { status } });
});

router.patch('/api/admin/merchants/:id', requirePlatformAccess('merchants.validate'), async (req, res) => {
  const managerUserId = req.body?.managerUserId !== undefined ? (req.body.managerUserId || null) : undefined;
  if (managerUserId !== undefined) {
    await query(`UPDATE venues SET manager_user_id = $1, updated_at = NOW() WHERE id = $2`, [managerUserId, req.params.id]);
    if (managerUserId) {
      await query(
        `INSERT INTO manager_venues (manager_user_id, venue_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [String(managerUserId), req.params.id, String(req.user.id)]
      );
    }
  }
  const v = (await query(`SELECT * FROM venues WHERE id = $1`, [req.params.id])).rows[0];
  res.json({ data: v });
});

// Gestionnaires de Plateforme
router.get('/api/admin/managers/permissions', requirePlatformAccess('managers.view'), (_req, res) => {
  res.json({
    data: Object.entries(PLATFORM_PERMISSIONS).map(([code, meta]) => ({
      code,
      label: meta.label,
      group: meta.group,
    })),
  });
});

router.get('/api/admin/managers', requirePlatformAccess('managers.view'), async (_req, res) => {
  const [mgrs, perms, links] = await Promise.all([
    query(`SELECT id, username, email, phone, display_name, status, last_login_at, created_at FROM users WHERE role = 'manager' ORDER BY created_at DESC`),
    query(`SELECT user_id, permission_code FROM user_permissions WHERE granted = TRUE`),
    query(
      `SELECT mv.manager_user_id, mv.venue_id, v.name AS venue_name
       FROM manager_venues mv JOIN venues v ON v.id::text = mv.venue_id::text`
    ),
  ]);

  const pMap = new Map();
  for (const p of perms.rows) {
    if (!pMap.has(p.user_id)) pMap.set(p.user_id, []);
    pMap.get(p.user_id).push(p.permission_code);
  }
  const vMap = new Map();
  for (const l of links.rows) {
    if (!vMap.has(l.manager_user_id)) vMap.set(l.manager_user_id, []);
    vMap.get(l.manager_user_id).push({ id: l.venue_id, name: l.venue_name });
  }

  res.json({
    data: mgrs.rows.map((m) => ({
      ...m,
      permissions: pMap.get(m.id) || [],
      venues: vMap.get(m.id) || [],
    })),
  });
});

router.post('/api/admin/managers', requirePlatformAccess('managers.view'), async (req, res) => {
  const displayName = String(
    req.body?.displayName || `${req.body?.lastName || ''} ${req.body?.firstName || ''}` || req.body?.name || ''
  ).trim();
  const email = String(req.body?.email || '').trim() || null;
  const phone = String(req.body?.phone || '').trim() || null;
  if (displayName.length < 2) return res.status(400).json({ error: 'Nom complet requis.' });

  const tempPassword = req.body?.password ? String(req.body.password) : generateTemporaryPassword();
  if (req.body?.password) {
    const check = validatePasswordStrength(tempPassword);
    if (!check.ok) return res.status(400).json({ error: check.error });
  }
  const username = String(req.body?.username || `gest.${crypto.randomInt(100, 999)}`).toLowerCase();
  const id = `usr-mgr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const hash = await hashPassword(tempPassword);

  await query(
    `INSERT INTO users (id, username, email, phone, display_name, password_hash, role, status, must_change_password)
     VALUES ($1, $2, $3, $4, $5, $6, 'manager', $7, TRUE)`,
    [id, username, email, phone, displayName, hash, req.body?.status || 'active']
  );

  const perms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
  for (const code of perms) {
    await query(`INSERT INTO user_permissions (user_id, permission_code, granted) VALUES ($1, $2, TRUE) ON CONFLICT DO NOTHING`, [id, code]);
  }
  if (Array.isArray(req.body?.venueIds)) {
    for (const vid of req.body.venueIds) {
      await query(`INSERT INTO manager_venues (manager_user_id, venue_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [id, String(vid), String(req.user.id)]);
    }
  }

  res.status(201).json({ data: { id, username, temporaryPassword: tempPassword } });
});

router.patch('/api/admin/managers/:id', requirePlatformAccess('managers.view'), async (req, res) => {
  const b = req.body || {};
  await query(
    `UPDATE users
     SET display_name = COALESCE($1, display_name),
         phone = COALESCE($2, phone),
         username = COALESCE($3, username),
         email = COALESCE($4, email),
         updated_at = NOW()
     WHERE id = $5 AND role = 'manager'`,
    [b.displayName || null, b.phone ?? null, b.username || null, b.email ?? null, req.params.id]
  );
  res.json({ data: { ok: true } });
});

router.put('/api/admin/managers/:id/permissions', requirePlatformAccess('managers.view'), async (req, res) => {
  const perms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
  await query(`DELETE FROM user_permissions WHERE user_id = $1`, [req.params.id]);
  for (const code of perms) {
    await query(`INSERT INTO user_permissions (user_id, permission_code, granted, updated_by) VALUES ($1, $2, TRUE, $3)`, [req.params.id, code, String(req.user.id)]);
  }
  if (Array.isArray(req.body?.venueIds)) {
    await query(`DELETE FROM manager_venues WHERE manager_user_id = $1`, [req.params.id]);
    for (const vid of req.body.venueIds) {
      await query(`INSERT INTO manager_venues (manager_user_id, venue_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [req.params.id, String(vid), String(req.user.id)]);
    }
  }
  res.json({ data: { ok: true } });
});

router.post('/api/admin/managers/:id/status', requirePlatformAccess('managers.view'), async (req, res) => {
  const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
  await query(`UPDATE users SET status = $1, status_reason = $2, updated_at = NOW() WHERE id = $3 AND role = 'manager'`, [status, req.body?.reason || null, req.params.id]);
  res.json({ data: { status } });
});

router.post('/api/admin/managers/:id/reset-access', requirePlatformAccess('managers.view'), async (req, res) => {
  const temp = req.body?.password || generateTemporaryPassword();
  const hash = await hashPassword(temp);
  await query(`UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2 AND role = 'manager'`, [hash, req.params.id]);
  res.json({ data: { temporaryPassword: temp } });
});

// Tous les Comptes (format exact attendu par admin/comptes.js + rôle Fournisseur)
function mapLegacyRoleCode(role, isAdmin) {
  if (isAdmin || role === 'admin') return 'platform_admin';
  if (role === 'manager') return 'platform_manager';
  if (role === 'general_manager') return 'venue_manager';
  if (role === 'staff') return 'waiter';
  if (role === 'supplier') return 'supplier';
  return role;
}

router.get('/api/admin/accounts', requirePlatformAccess('accounts.view'), async (req, res) => {
  const roleFilter = String(req.query.role || '').trim();
  const statutFilter = String(req.query.statut || req.query.status || '').trim();
  const q = String(req.query.recherche || req.query.q || '').trim();
  const params = [];
  const clauses = [];
  if (statutFilter) { params.push(statutFilter); clauses.push(`u.status = $${params.length}`); }
  if (q) { params.push(`%${q}%`); clauses.push(`(u.display_name ILIKE $${params.length} OR COALESCE(u.username,'') ILIKE $${params.length} OR COALESCE(u.email,'') ILIKE $${params.length} OR COALESCE(u.phone,'') ILIKE $${params.length})`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = await query(
    `SELECT u.id, u.username, u.email, u.phone, u.display_name, u.role, u.is_platform_admin,
            u.status, u.last_login_at, u.created_at, v.name AS venue_name, sp.company_name AS supplier_company
     FROM users u
     LEFT JOIN venues v ON v.id::text = u.venue_id::text
     LEFT JOIN supplier_profiles sp ON sp.user_id::text = u.id::text
     ${where}
     ORDER BY u.created_at DESC LIMIT 300`,
    params
  );

  let comptes = rows.rows.map((u) => {
    const codeRole = mapLegacyRoleCode(u.role, u.is_platform_admin);
    return {
      ...u,
      protege: Boolean(u.is_platform_admin),
      roles: [codeRole],
      role_libelle: ROLE_LABELS[u.role] || u.role,
      etablissements: [u.venue_name || u.supplier_company].filter(Boolean),
    };
  });

  if (roleFilter) {
    comptes = comptes.filter((c) => c.roles.includes(roleFilter) || c.role === roleFilter);
  }

  res.json({ data: { comptes } });
});

router.get('/api/admin/accounts/:id', requirePlatformAccess('accounts.view'), async (req, res) => {
  const r = await query(
    `SELECT u.id, u.username, u.email, u.phone, u.display_name, u.role, u.is_platform_admin,
            u.status, u.venue_id, u.last_login_at, u.created_at, v.name AS venue_name
     FROM users u LEFT JOIN venues v ON v.id::text = u.venue_id::text
     WHERE u.id = $1 LIMIT 1`,
    [req.params.id]
  );
  if (!r.rows.length) return res.status(404).json({ error: 'Compte introuvable.' });
  const u = r.rows[0];
  res.json({
    data: {
      ...u,
      protege: Boolean(u.is_platform_admin),
      roles: [mapLegacyRoleCode(u.role, u.is_platform_admin)],
      etablissements: u.venue_name ? [u.venue_name] : [],
    },
  });
});

router.patch('/api/admin/accounts/:id', requirePlatformAccess('accounts.view'), async (req, res) => {
  const b = req.body || {};
  await query(
    `UPDATE users
     SET display_name = COALESCE($1, display_name),
         username = COALESCE($2, username),
         email = COALESCE($3, email),
         phone = COALESCE($4, phone),
         updated_at = NOW()
     WHERE id = $5 AND is_platform_admin = FALSE`,
    [b.display_name || b.displayName || null, b.username || null, b.email ?? null, b.phone ?? null, req.params.id]
  );
  res.json({ data: { ok: true } });
});

router.post('/api/admin/accounts/:id/statut', requirePlatformAccess('accounts.view'), async (req, res) => {
  const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
  await query(`UPDATE users SET status = $1, status_reason = $2, updated_at = NOW() WHERE id = $3 AND is_platform_admin = FALSE`, [status, req.body?.motif || null, req.params.id]);
  if (status === 'suspended') {
    await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [req.params.id]);
  }
  res.json({ data: { status } });
});

router.post('/api/admin/accounts/:id/reinitialiser', requirePlatformAccess('accounts.view'), async (req, res) => {
  const temp = generateTemporaryPassword();
  const hash = await hashPassword(temp);
  await query(`UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2 AND is_platform_admin = FALSE`, [hash, req.params.id]);
  await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [req.params.id]);
  res.json({ data: { mot_de_passe_initial: temp, temporaryPassword: temp } });
});

router.post('/api/admin/accounts/:id/sessions/revoquer', requirePlatformAccess('accounts.view'), async (req, res) => {
  await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [req.params.id]);
  res.json({ data: { ok: true } });
});

router.get('/api/admin/accounts/:id/historique', requirePlatformAccess('accounts.view'), async (req, res) => {
  const rows = await query(`SELECT * FROM audit_logs WHERE actor_user_id = $1 OR entity_id = $1 ORDER BY occurred_at DESC LIMIT 100`, [req.params.id]);
  res.json({ data: rows.rows });
});

// Quotas de personnel
router.get('/api/admin/quotas', requirePlatformAccess('staff.quotas'), async (_req, res) => {
  const rows = await query(
    `SELECT v.id, v.name, v.city, v.staff_quota,
            (SELECT COUNT(*)::int FROM venue_staff vs WHERE vs.venue_id = v.id AND vs.status = 'active') AS staff_count
     FROM venues v ORDER BY v.name ASC`
  );
  res.json({ data: rows.rows });
});

router.patch('/api/admin/venues/:id/quotas', requirePlatformAccess('staff.quotas'), async (req, res) => {
  const quota = Math.max(1, Math.min(200, Number(req.body?.staffQuota ?? req.body?.quota ?? 15)));
  await query(`UPDATE venues SET staff_quota = $1, updated_at = NOW() WHERE id = $2`, [quota, req.params.id]);
  res.json({ data: { staff_quota: quota } });
});

// QR Publics & QR Scans (format exact attendu par admin/vues.js & admin/comptes.js)
router.get('/api/admin/qr-publics', requirePlatformAccess('accounts.view'), async (_req, res) => {
  const rows = await query(
    `SELECT qr.*, v.name AS venue_name, v.city
     FROM qr_codes qr
     JOIN venues v ON v.id::text = qr.venue_id::text
     WHERE qr.kind = 'venue_public'
     ORDER BY qr.created_at DESC`
  );
  res.json({ data: { qr: rows.rows } });
});

router.post('/api/admin/qr-publics/:id/revoquer', requirePlatformAccess('accounts.view'), async (req, res) => {
  await query(
    `UPDATE qr_codes SET is_active = FALSE, revoked_at = NOW(), revoked_by = $1, revoke_reason = $2 WHERE id = $3`,
    [String(req.user.id), req.body?.motif || 'Révoqué par l’administration', req.params.id]
  );
  res.json({ data: { ok: true } });
});

router.get('/api/admin/qr', requirePlatformAccess('qr.view_all'), async (req, res) => {
  const venueId = String(req.query.venueId || '').trim();
  const params = [];
  const where = venueId ? (params.push(venueId), `WHERE qr.venue_id = $1`) : '';
  const [rows, totalsRes, venuesRes, rankRes] = await Promise.all([
    query(
      `SELECT qr.*, qr.unique_scans_count AS unique_visitors, qr.scans_count AS raw_scans,
              v.name AS venue_name, u.display_name AS owner_name, sp.label AS table_label
       FROM qr_codes qr
       JOIN venues v ON v.id::text = qr.venue_id::text
       LEFT JOIN users u ON u.id::text = v.owner_user_id::text
       LEFT JOIN service_points sp ON sp.id::text = qr.service_point_id::text
       ${where}
       ORDER BY qr.created_at DESC LIMIT 200`,
      params
    ),
    query(
      `SELECT COUNT(*)::int AS qr_total,
              COUNT(*) FILTER (WHERE is_active = TRUE)::int AS qr_actifs,
              COALESCE(SUM(unique_scans_count), 0)::int AS visiteurs_uniques,
              COALESCE(SUM(scans_count), 0)::int AS scans_bruts
       FROM qr_codes`
    ),
    query(`SELECT id, name FROM venues ORDER BY name ASC`),
    query(
      `SELECT v.id, v.name, v.city, u.display_name AS owner_name,
              COUNT(qr.id) FILTER (WHERE qr.is_active = TRUE)::int AS qr_actifs,
              COALESCE(SUM(qr.unique_scans_count), 0)::int AS visiteurs_uniques,
              COALESCE(SUM(qr.scans_count), 0)::int AS scans_bruts
       FROM venues v
       LEFT JOIN users u ON u.id::text = v.owner_user_id::text
       LEFT JOIN qr_codes qr ON qr.venue_id = v.id
       GROUP BY v.id, u.display_name
       ORDER BY visiteurs_uniques DESC LIMIT 20`
    ),
  ]);

  res.json({
    data: {
      totals: totalsRes.rows[0] || { qr_total: 0, qr_actifs: 0, visiteurs_uniques: 0, scans_bruts: 0 },
      venues: venuesRes.rows,
      data: rows.rows,
      ranking: rankRes.rows,
    },
  });
});

// Maintenance ciblée
router.get('/api/admin/maintenance/options', requirePlatformAccess('maintenance.manage'), async (_req, res) => {
  const users = await query(`SELECT id, display_name, role FROM users WHERE status = 'active' ORDER BY display_name ASC LIMIT 200`);
  res.json({
    data: {
      functions: ['all', 'orders', 'payments', 'stock', 'catalog', 'service', 'registration', 'admin'],
      users: users.rows,
    },
  });
});

router.get('/api/admin/maintenance', requirePlatformAccess('maintenance.manage'), async (_req, res) => {
  const rows = await query(`SELECT * FROM maintenance_windows ORDER BY created_at DESC LIMIT 100`);
  res.json({ data: rows.rows });
});

router.post('/api/admin/maintenance', requirePlatformAccess('maintenance.manage'), async (req, res) => {
  const id = `mnt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const ins = await query(
    `INSERT INTO maintenance_windows (id, title, message, target_functions, blocking, status, starts_at, ends_at, created_by)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, COALESCE($7::timestamptz, NOW()), $8::timestamptz, $9)
     RETURNING *`,
    [
      id,
      String(req.body?.title || 'Maintenance Planifiée').trim(),
      String(req.body?.message || 'Opération de maintenance en cours.').trim(),
      JSON.stringify(req.body?.targetFunctions || ['all']),
      Boolean(req.body?.blocking),
      req.body?.status || 'active',
      req.body?.startsAt || null,
      req.body?.endsAt || null,
      String(req.user.id),
    ]
  );
  res.status(201).json({ data: ins.rows[0] });
});

router.post('/api/admin/maintenance/:id/complete', requirePlatformAccess('maintenance.manage'), async (req, res) => {
  await query(`UPDATE maintenance_windows SET status = 'completed', ends_at = NOW(), updated_at = NOW() WHERE id = $1`, [req.params.id]);
  res.json({ data: { ok: true } });
});

router.post('/api/admin/maintenance/:id/cancel', requirePlatformAccess('maintenance.manage'), async (req, res) => {
  await query(`UPDATE maintenance_windows SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [req.params.id]);
  res.json({ data: { ok: true } });
});

// Annonces & Campagnes officielles
router.get('/api/admin/announcements', requirePlatformAccess('announcements.manage'), async (_req, res) => {
  const rows = await query(`SELECT * FROM announcements ORDER BY created_at DESC LIMIT 100`);
  res.json({ data: rows.rows });
});

router.post('/api/admin/announcements', requirePlatformAccess('announcements.manage'), async (req, res) => {
  const id = `ann-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const ins = await query(
    `INSERT INTO announcements (id, title, body, audience, status, published_at, created_by)
     VALUES ($1, $2, $3, $4, 'published', NOW(), $5) RETURNING *`,
    [id, String(req.body?.title || 'Annonce').trim(), String(req.body?.body || '').trim(), req.body?.audience || 'merchants', String(req.user.id)]
  );
  res.status(201).json({ data: ins.rows[0] });
});

router.get('/api/admin/announcement-campaigns', requirePlatformAccess('announcements.manage'), async (_req, res) => {
  const rows = await query(`SELECT * FROM announcement_campaigns ORDER BY created_at DESC`);
  res.json({ data: rows.rows });
});

router.get('/api/admin/announcement-venues', requirePlatformAccess('announcements.manage'), async (_req, res) => {
  const rows = await query(`SELECT id, name, city FROM venues WHERE status = 'active' ORDER BY name ASC`);
  res.json({ data: rows.rows });
});

router.get('/api/admin/ticker', requirePlatformAccess('announcements.manage'), async (_req, res) => {
  const row = await query(`SELECT value FROM settings WHERE key = 'public.ticker' LIMIT 1`);
  res.json({ data: row.rows[0]?.value || null });
});

router.put('/api/admin/ticker', requirePlatformAccess('announcements.manage'), async (req, res) => {
  await setSetting('public.ticker', req.body || null, req.user.id);
  res.json({ data: { ok: true } });
});

// Historique d'audit & export CSV
router.get('/api/admin/activity', requirePlatformAccess('audit.view'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const params = [];
  const where = q ? (params.push(`%${q}%`), `WHERE summary ILIKE $1 OR action ILIKE $1 OR COALESCE(actor_label,'') ILIKE $1`) : '';
  const rows = await query(`SELECT * FROM audit_logs ${where} ORDER BY occurred_at DESC LIMIT 300`, params);
  res.json({ data: rows.rows });
});

router.get('/api/admin/activity/export.csv', requirePlatformAccess('audit.view'), async (req, res) => {
  const rows = await query(`SELECT * FROM audit_logs ORDER BY occurred_at DESC LIMIT 1000`);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['Date,Acteur,Role,Action,Resume'];
  for (const r of rows.rows) {
    lines.push([esc(r.occurred_at), esc(r.actor_label), esc(r.actor_role), esc(r.action), esc(r.summary)].join(','));
  }
  const csv = lines.join('\n');
  if (req.query.raw === '1') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="historique-activites.csv"');
    return res.send(csv);
  }
  return res.json({ data: { csv, filename: 'historique-activites.csv' } });
});

/* ============================================================================================
   9. PARAMÈTRES DE LA PLATEFORME, APPARENCE & TAILLE DE POLICE INTERFACE CLIENT
   ============================================================================================ */

router.get('/api/admin/settings', requirePlatformAccess(), async (req, res) => {
  const map = await getAllSettingsMap();
  res.json({
    data: {
      values: map,
      valeurs: map,
      securityVisible: Boolean(req.user.is_platform_admin || req.user.role === 'admin'),
    },
  });
});

async function handleSettingsUpdate(req, res) {
  const updates = req.body?.values || req.body || {};
  for (const [key, val] of Object.entries(updates)) {
    if (key.startsWith('security.') && !req.user.is_platform_admin && req.user.role !== 'admin') continue;
    if (key === 'client.font_size_px') {
      const clamped = Math.max(16, Math.min(28, Math.round(Number(val) || 20)));
      await setSetting('client.font_size_px', clamped, req.user.id);
      const currentInterfaces = (await getAllSettingsMap())['interfaces.apparence'] || {};
      currentInterfaces.client = {
        ...(currentInterfaces.client || {}),
        formes: {
          ...(currentInterfaces.client?.formes || {}),
          font_size_px: String(clamped),
          taille_texte: clamped >= 22 ? 'tres_grande' : (clamped >= 19 ? 'grande' : 'normale'),
        },
      };
      await setSetting('interfaces.apparence', currentInterfaces, req.user.id);
      continue;
    }
    await setSetting(key, val, req.user.id);
  }

  const mapAfter = await getAllSettingsMap();
  await setSetting('brand.charte_version', (Number(mapAfter['brand.charte_version']) || 9) + 1, req.user.id);

  await logAudit({
    actor: req.user,
    action: 'admin.settings_update',
    entityType: 'settings',
    summary: `Paramètres de la plateforme mis à jour par ${req.user.display_name}`,
    details: { keys: Object.keys(updates) },
  });

  res.json({ data: await buildPublicSettings() });
}

router.patch('/api/admin/settings', requirePlatformAccess(), handleSettingsUpdate);
router.put('/api/admin/settings', requirePlatformAccess(), handleSettingsUpdate);

// Réinitialisation dédiée de la taille de police Client aux valeurs par défaut (Point 9 : 20 px)
router.post('/api/admin/settings/client-font/reset', requirePlatformAccess('settings.branding'), async (req, res) => {
  const defaultPx = 20;
  await setSetting('client.font_size_px', defaultPx, req.user.id);
  const map = await getAllSettingsMap();
  const currentInterfaces = map['interfaces.apparence'] || {};
  currentInterfaces.client = {
    ...(currentInterfaces.client || {}),
    formes: {
      ...(currentInterfaces.client?.formes || {}),
      font_size_px: String(defaultPx),
      taille_texte: 'grande',
    },
  };
  await setSetting('interfaces.apparence', currentInterfaces, req.user.id);
  await setSetting('brand.charte_version', (Number(map['brand.charte_version']) || 9) + 1, req.user.id);

  await logAudit({
    actor: req.user,
    action: 'admin.client_font_reset',
    entityType: 'settings',
    summary: `Police de l’Interface Client réinitialisée à la valeur par défaut (${defaultPx} px)`,
  });

  res.json({ data: await buildPublicSettings() });
});

router.get('/api/admin/apparence', requirePlatformAccess('settings.branding'), async (_req, res) => {
  const pub = await buildPublicSettings();
  res.json({
    data: {
      ...pub,
      catalogue: APPARENCE_CATALOGUE,
    },
  });
});

router.put('/api/admin/apparence/:interfaceKey', requirePlatformAccess('settings.branding'), async (req, res) => {
  const iface = String(req.params.interfaceKey || 'global');
  const map = await getAllSettingsMap();
  const current = map['interfaces.apparence'] || {};
  const portee = req.body?.portee || (req.body?.applyToAll ? 'toutes' : 'interface');
  const rawChanges = req.body?.changements || {};

  const COLOR_KEYS = new Set([
    'accent_color', 'background_color', 'price_color',
    'surface_color', 'text_color', 'heading_color', 'notification_color',
  ]);
  const couleurs = { ...(req.body?.couleurs || {}) };
  const formes = { ...(req.body?.formes || {}) };
  for (const [k, v] of Object.entries(rawChanges)) {
    if (COLOR_KEYS.has(k)) couleurs[k] = v;
    else formes[k] = v;
  }

  // Synchronisation automatique entre taille_texte et font_size_px sur l'Interface Client
  if (iface === 'client' || portee === 'toutes') {
    let targetPx = null;
    if (formes.font_size_px !== undefined) {
      targetPx = Math.max(16, Math.min(28, Math.round(Number(formes.font_size_px) || 20)));
    } else if (formes.taille_texte) {
      targetPx = formes.taille_texte === 'tres_grande' ? 23 : (formes.taille_texte === 'grande' ? 20 : 18);
    }
    if (targetPx !== null) {
      formes.font_size_px = String(targetPx);
      formes.taille_texte = targetPx >= 22 ? 'tres_grande' : (targetPx >= 19 ? 'grande' : 'normale');
      await setSetting('client.font_size_px', targetPx, req.user.id);
    }
  }

  if (iface === 'global' || portee === 'toutes') {
    if (couleurs.accent_color) await setSetting('brand.accent_color', couleurs.accent_color, req.user.id);
    if (couleurs.background_color) await setSetting('brand.background_color', couleurs.background_color, req.user.id);
    if (couleurs.price_color) await setSetting('brand.price_color', couleurs.price_color, req.user.id);
    if (couleurs.surface_color) await setSetting('brand.surface_color', couleurs.surface_color, req.user.id);
    if (couleurs.text_color) await setSetting('brand.text_color', couleurs.text_color, req.user.id);
    if (couleurs.heading_color) await setSetting('brand.heading_color', couleurs.heading_color, req.user.id);
    if (couleurs.notification_color) await setSetting('brand.notification_color', couleurs.notification_color, req.user.id);
  }

  const targetKeys = portee === 'toutes'
    ? ['global', 'connexion', 'client', 'inscription', 'administration', 'marchand', 'equipe', 'fournisseur']
    : [iface];

  for (const key of targetKeys) {
    current[key] = {
      couleurs: { ...(current[key]?.couleurs || {}), ...couleurs },
      formes: { ...(current[key]?.formes || {}), ...formes },
      forcees: [...new Set([...(current[key]?.forcees || []), ...Object.keys(couleurs), ...Object.keys(formes)])],
    };
  }

  await setSetting('interfaces.apparence', current, req.user.id);
  await setSetting('brand.charte_version', (Number(map['brand.charte_version']) || 9) + 1, req.user.id);

  await logAudit({
    actor: req.user,
    action: `admin.apparence_${iface}`,
    entityType: 'settings',
    summary: `Apparence de l’interface « ${iface} » enregistrée par ${req.user.display_name}`,
  });

  const pub = await buildPublicSettings();
  res.json({
    data: {
      ...pub,
      apparence: pub.interfaces[iface] || pub.interfaces.global,
    },
  });
});

router.delete('/api/admin/apparence/:interfaceKey', requirePlatformAccess('settings.branding'), async (req, res) => {
  const iface = String(req.params.interfaceKey || '');
  const map = await getAllSettingsMap();
  const current = map['interfaces.apparence'] || {};
  delete current[iface];
  if (iface === 'client') {
    await setSetting('client.font_size_px', 20, req.user.id);
  }
  await setSetting('interfaces.apparence', current, req.user.id);
  await setSetting('brand.charte_version', (Number(map['brand.charte_version']) || 9) + 1, req.user.id);
  res.json({ data: await buildPublicSettings() });
});

module.exports = router;
