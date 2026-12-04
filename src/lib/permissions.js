'use strict';

const { query } = require('../db/pool');
const { hashSessionToken, parseCookies } = require('./crypto-auth');

const PLATFORM_PERMISSIONS = [
  { code: 'stats.view_platform', label: 'Consulter le Tableau de Bord de la Plateforme' },
  { code: 'merchants.view', label: 'Consulter les Marchands et Demandes d’Inscription' },
  { code: 'merchants.validate', label: 'Valider, Refuser ou Suspendre un Marchand' },
  { code: 'managers.view', label: 'Gérer les Gestionnaires de Plateforme' },
  { code: 'accounts.view', label: 'Contrôler Tous les Comptes et QR Publics' },
  { code: 'staff.quotas', label: 'Gérer les Quotas de Personnel' },
  { code: 'maintenance.manage', label: 'Planifier et Gérer la Maintenance' },
  { code: 'qr.view_all', label: 'Consulter les QR Codes et Scans' },
  { code: 'announcements.manage', label: 'Gérer les Annonces et Campagnes' },
  { code: 'messages.manage', label: 'Échanger par Messagerie avec les Établissements' },
  { code: 'consignments.view_all', label: 'Consulter les Consignations des Établissements' },
  { code: 'suppliers.view', label: 'Consulter les Fournisseurs' },
  { code: 'suppliers.manage', label: 'Créer, Valider et Associer les Fournisseurs' },
  { code: 'audit.view', label: 'Consulter et Exporter l’Historique des Activités' },
  { code: 'settings.branding', label: 'Personnaliser l’Apparence et l’Interface Client' },
  { code: 'settings.general', label: 'Modifier les Paramètres Généraux de la Plateforme' },
];

const STAFF_PERMISSIONS = [
  { code: 'venue.view', label: 'Accéder à l’Espace de Service' },
  { code: 'orders.view', label: 'Consulter les Commandes' },
  { code: 'orders.accept', label: 'Accepter les Nouvelles Commandes' },
  { code: 'orders.serve', label: 'Servir et Encaisser les Commandes' },
  { code: 'orders.cancel', label: 'Annuler ou Refuser une Commande' },
  { code: 'tables.view', label: 'Consulter les Tables' },
  { code: 'tables.manage', label: 'Créer, Modifier et Attribuer les Tables' },
  { code: 'tables.qr', label: 'Voir et Imprimer les QR Codes de Tables' },
  { code: 'stats.view', label: 'Consulter les Statistiques de Scans' },
  { code: 'stock.view', label: 'Consulter les Stocks et Dépenses' },
  { code: 'stock.adjust', label: 'Enregistrer des Achats, Dépenses et Transferts de Réserve' },
  { code: 'suppliers.collaborate', label: 'Gérer Mon Fournisseur, Offres et Réceptions' },
  { code: 'consignments.create', label: 'Enregistrer et Restituer une Consignation' },
  { code: 'consignments.manage', label: 'Annuler ou Corriger une Consignation avec Motif' },
  { code: 'messages.use', label: 'Utiliser la Messagerie de l’Établissement' },
  { code: 'venue.manage_staff', label: 'Gérer Mon Équipe et les Permissions' },
  { code: 'venue.service_settings', label: 'Modifier le Service des Commandes dans Paramètres' },
  { code: 'notifications.view', label: 'Recevoir les Notifications des Nouvelles Commandes et Alertes' },
];

const ROLE_DEFAULT_STAFF_PERMS = {
  merchant: STAFF_PERMISSIONS.map((p) => p.code).concat(['venue.qr_public']),
  general_manager: [
    'venue.view', 'orders.view', 'orders.accept', 'orders.serve', 'orders.cancel',
    'tables.view', 'tables.manage', 'tables.qr', 'stats.view',
    'stock.view', 'stock.adjust', 'suppliers.collaborate',
    'consignments.create', 'consignments.manage', 'messages.use',
    'venue.manage_staff', 'venue.service_settings', 'notifications.view',
  ],
  waiter: [
    'venue.view', 'orders.view', 'orders.accept', 'orders.serve',
    'tables.view', 'tables.qr', 'consignments.create', 'notifications.view',
  ],
  waitress: [
    'venue.view', 'orders.view', 'orders.accept', 'orders.serve',
    'tables.view', 'tables.qr', 'consignments.create', 'notifications.view',
  ],
  cashier: [
    'venue.view', 'orders.view', 'orders.serve', 'tables.view',
    'consignments.create', 'stock.view', 'notifications.view',
  ],
  stock_clerk: [
    'venue.view', 'stock.view', 'stock.adjust', 'suppliers.collaborate', 'notifications.view',
  ],
};

const ROLE_LABELS = {
  admin: 'PDG — Administrateur Général',
  manager: 'Gestionnaire de Plateforme',
  merchant: 'Marchand Propriétaire',
  general_manager: 'Gérant Général',
  waiter: 'Serveur',
  waitress: 'Serveuse',
  cashier: 'Caissier',
  stock_clerk: 'Gestionnaire de Stock',
  supplier: 'Fournisseur',
};

async function computeEffectivePermissions(user) {
  if (!user) return new Set();
  if (user.is_platform_admin || user.role === 'admin') {
    const all = new Set([
      ...PLATFORM_PERMISSIONS.map((p) => p.code),
      ...STAFF_PERMISSIONS.map((p) => p.code),
      'venue.qr_public',
    ]);
    return all;
  }

  const defaults = new Set(ROLE_DEFAULT_STAFF_PERMS[user.role] || []);
  const overridesRes = await query(
    `SELECT permission_code, granted FROM user_permissions WHERE user_id = $1`,
    [String(user.id)]
  );
  for (const row of overridesRes.rows) {
    if (row.granted) defaults.add(row.permission_code);
    else defaults.delete(row.permission_code);
  }
  return defaults;
}

function buildCapabilitiesMap(user, permSet) {
  const isOwner = user.role === 'merchant';
  const has = (c) => permSet.has(c);
  return {
    commandes: has('orders.view'),
    accepter: has('orders.accept'),
    refuser: has('orders.cancel'),
    servir: has('orders.serve'),
    avancer: has('orders.serve'),
    annuler: has('orders.cancel'),
    tables: has('tables.view'),
    gererTables: has('tables.manage'),
    attribuerTables: has('tables.manage') || isOwner || user.role === 'general_manager',
    qr: has('tables.qr') || isOwner,
    qrPublic: isOwner || has('venue.qr_public'),
    stats: has('stats.view') || isOwner,
    equipe: has('venue.manage_staff') || isOwner,
    stocks: has('stock.view') || isOwner,
    ajusterStock: has('stock.adjust') || isOwner,
    acheterStock: has('stock.adjust') || isOwner,
    transfererReserve: has('stock.adjust') || isOwner,
    approvisionnement: has('suppliers.collaborate') || has('stock.view') || isOwner,
    monFournisseur: has('suppliers.collaborate') || isOwner,
    consignations: has('consignments.create') || has('consignments.manage') || isOwner,
    creerConsignation: has('consignments.create') || isOwner,
    gererConsignation: has('consignments.manage') || isOwner,
    messages: has('messages.use') || isOwner || user.role === 'general_manager' || user.role === 'admin' || user.role === 'manager' || user.role === 'supplier',
    parametres: has('venue.service_settings') || has('tables.manage') || isOwner,
    notifications: has('notifications.view') || has('orders.view') || isOwner,
  };
}

function extractSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return cookies.md_session || cookies.mikedigital_session || cookies.session || cookies.sid || null;
}

async function attachAuth(req, _res, next) {
  req.user = null;
  req.session = null;
  req.permissions = new Set();
  const rawToken = extractSessionToken(req);
  if (!rawToken) return next();

  try {
    const tokenHash = hashSessionToken(rawToken);
    const sesRes = await query(
      `SELECT s.*, u.username, u.email, u.phone, u.whatsapp, u.display_name, u.role,
              u.is_platform_admin, u.status AS user_status, u.status_reason, u.must_change_password,
              u.employee_code, u.venue_id, u.managed_by_user_id, u.last_login_at
       FROM sessions s
       JOIN users u ON u.id::text = s.user_id::text
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW()
       LIMIT 1`,
      [tokenHash]
    );
    if (!sesRes.rows.length) return next();
    const row = sesRes.rows[0];
    if (row.user_status === 'suspended' || row.user_status === 'disabled') {
      return next();
    }

    await query(`UPDATE sessions SET last_seen_at = NOW() WHERE id = $1`, [row.id]).catch(() => {});

    req.session = { id: row.id, tokenHash };
    req.user = {
      id: row.user_id,
      username: row.username,
      email: row.email,
      phone: row.phone,
      whatsapp: row.whatsapp,
      display_name: row.display_name,
      displayName: row.display_name,
      role: row.role,
      is_platform_admin: Boolean(row.is_platform_admin),
      isPlatformAdmin: Boolean(row.is_platform_admin),
      status: row.user_status,
      status_reason: row.status_reason,
      must_change_password: Boolean(row.must_change_password),
      mustChangePassword: Boolean(row.must_change_password),
      employee_code: row.employee_code,
      venue_id: row.venue_id,
      last_login_at: row.last_login_at,
    };
    req.permissions = await computeEffectivePermissions(req.user);
    req.peut = buildCapabilitiesMap(req.user, req.permissions);
  } catch (err) {
    console.error('[auth] erreur de lecture de session :', err.message);
  }
  return next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Session expirée ou non authentifiée. Veuillez vous connecter.', code: 'UNAUTHORIZED' });
  }
  if (req.user.must_change_password && !req.path.startsWith('/api/auth/') && req.path !== '/api/equipe/etat' && req.path !== '/api/merchant/me') {
    return res.status(403).json({ error: 'Vous devez modifier votre mot de passe provisoire avant de continuer.', code: 'PASSWORD_CHANGE_REQUIRED' });
  }
  return next();
}

function requirePlatformAccess(permissionCode = null) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Session expirée.', code: 'UNAUTHORIZED' });
    }
    if (!req.user.is_platform_admin && req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({ error: 'Accès réservé à l’administration.', code: 'FORBIDDEN' });
    }
    if (permissionCode && !req.user.is_platform_admin && req.user.role !== 'admin' && !req.permissions.has(permissionCode)) {
      return res.status(403).json({ error: 'Votre compte ne détient pas la permission requise.', code: 'PERMISSION_DENIED' });
    }
    return next();
  };
}

async function canAccessVenue(user, venueId, permissions = new Set()) {
  if (!user || !venueId) return false;
  if (user.is_platform_admin || user.role === 'admin') return true;
  if (user.role === 'manager') {
    const res = await query(
      `SELECT 1 FROM manager_venues WHERE manager_user_id = $1 AND venue_id = $2
       UNION
       SELECT 1 FROM venues WHERE id::text = $2 AND manager_user_id::text = $1
       LIMIT 1`,
      [String(user.id), String(venueId)]
    );
    return res.rows.length > 0 || permissions.has('merchants.view');
  }
  if (user.role === 'supplier') return false; // Un fournisseur n'accède JAMAIS aux routes internes d'établissement
  if (String(user.venue_id || '') === String(venueId)) return true;
  const ownerRes = await query(
    `SELECT 1 FROM venues WHERE id::text = $1 AND owner_user_id::text = $2 LIMIT 1`,
    [String(venueId), String(user.id)]
  );
  return ownerRes.rows.length > 0;
}

/** Liste les identifiants d'établissements sous la responsabilité d'un Gestionnaire. */
async function getManagerVenueIds(managerUserId) {
  const res = await query(
    `SELECT venue_id AS id FROM manager_venues WHERE manager_user_id = $1
     UNION
     SELECT id FROM venues WHERE manager_user_id = $1`,
    [String(managerUserId)]
  );
  return res.rows.map((r) => String(r.id));
}

module.exports = {
  PLATFORM_PERMISSIONS,
  STAFF_PERMISSIONS,
  ROLE_DEFAULT_STAFF_PERMS,
  ROLE_LABELS,
  computeEffectivePermissions,
  buildCapabilitiesMap,
  extractSessionToken,
  attachAuth,
  requireAuth,
  requirePlatformAccess,
  canAccessVenue,
  getManagerVenueIds,
};
