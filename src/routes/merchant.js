'use strict';

const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const PDFDocument = require('pdfkit');
const { query, withTransaction } = require('../db/pool');
const {
  requireAuth,
  canAccessVenue,
  STAFF_PERMISSIONS,
  ROLE_LABELS,
} = require('../lib/permissions');
const {
  hashPassword,
  generateTemporaryPassword,
  validatePasswordStrength,
  generatePublicToken,
} = require('../lib/crypto-auth');
const { getAllSettingsMap } = require('../lib/settings');
const { logAudit } = require('../lib/audit');
const { executeReserveToSalesTransfer } = require('./stocks-expenses');

const router = express.Router();

function resolveBaseOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

async function getPrimaryVenueForUser(user) {
  if (!user) return null;
  if (user.venue_id) {
    const r = await query(`SELECT * FROM venues WHERE id = $1 LIMIT 1`, [String(user.venue_id)]);
    if (r.rows.length) return r.rows[0];
  }
  const byOwner = await query(`SELECT * FROM venues WHERE owner_user_id = $1 ORDER BY created_at ASC LIMIT 1`, [String(user.id)]);
  return byOwner.rows[0] || null;
}

// État d'amorçage de /espace/ et /equipe/
router.get('/api/merchant/state', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  const acces = Boolean(venue && venue.status === 'active' && req.user.status === 'active');
  res.json({
    data: {
      acces,
      compte: {
        id: req.user.id,
        nom: req.user.display_name,
        displayName: req.user.display_name,
        username: req.user.username,
        role: req.user.role,
        statut: venue ? venue.status : req.user.status,
        motif: venue?.status_reason || req.user.status_reason || null,
        motDePasseProvisoire: Boolean(req.user.must_change_password),
      },
      peut: req.peut,
      permissions: [...req.permissions],
      etablissement: venue ? {
        id: venue.id,
        name: venue.name,
        type: venue.venue_type,
        venue_type: venue.venue_type,
        city: venue.city,
        logo: venue.logo_url,
        logo_url: venue.logo_url,
        theme: venue.theme,
        status: venue.status,
        shared_table_mode: Boolean(venue.shared_table_mode),
      } : null,
    },
  });
});

router.get('/api/equipe/etat', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  res.json({
    data: {
      espace: req.user.role === 'merchant' ? 'marchand' : 'personnel',
      compte: {
        id: req.user.id,
        nom: req.user.display_name,
        displayName: req.user.display_name,
        username: req.user.username,
        role: req.user.role,
        roleLibelle: ROLE_LABELS[req.user.role] || req.user.role,
        motDePasseProvisoire: Boolean(req.user.must_change_password),
      },
      peut: req.peut,
      permissions: [...req.permissions],
      etablissement: venue ? {
        id: venue.id,
        name: venue.name,
        type: venue.venue_type,
        venue_type: venue.venue_type,
        city: venue.city,
        logo: venue.logo_url,
        logo_url: venue.logo_url,
        theme: venue.theme,
        status: venue.status,
        shared_table_mode: Boolean(venue.shared_table_mode),
      } : null,
    },
  });
});

router.get('/api/merchant/me', requireAuth, async (req, res) => {
  res.json({
    data: {
      id: req.user.id,
      username: req.user.username,
      email: req.user.email,
      phone: req.user.phone,
      display_name: req.user.display_name,
      role: req.user.role,
      status: req.user.status,
      last_login_at: req.user.last_login_at,
    },
  });
});

router.get('/api/venues', requireAuth, async (req, res) => {
  if (req.user.is_platform_admin || req.user.role === 'admin') {
    const all = await query(`SELECT * FROM venues ORDER BY created_at DESC LIMIT 200`);
    return res.json({ data: all.rows });
  }
  const venue = await getPrimaryVenueForUser(req.user);
  return res.json({ data: venue ? [venue] : [] });
});

// Tableau de Bord Marchand (Point 2B : Total Encaissé & Servi(es) à jour en temps réel)
router.get('/api/merchant/dashboard', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  if (!venue) return res.status(404).json({ error: 'Aucun établissement rattaché.', code: 'NO_VENUE' });

  const [settingsMap, prodStats, catStats, tblStats, ordStats, payStats, lastOrders, activity, expStats] = await Promise.all([
    getAllSettingsMap(),
    query(
      `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_available = TRUE)::int AS dispo
       FROM products WHERE venue_id = $1 AND archived_at IS NULL`,
      [venue.id]
    ),
    query(`SELECT COUNT(*)::int AS total FROM categories WHERE venue_id = $1 AND archived_at IS NULL`, [venue.id]),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'free')::int AS libres,
              COUNT(*) FILTER (WHERE status <> 'free')::int AS occupees
       FROM service_points WHERE venue_id = $1 AND is_active = TRUE`,
      [venue.id]
    ),
    query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int AS nouvelles,
         COUNT(*) FILTER (WHERE status IN ('served', 'completed'))::int AS servies
       FROM orders WHERE venue_id = $1`,
      [venue.id]
    ),
    query(
      `SELECT COALESCE(SUM(amount_xof), 0)::bigint AS encaisse
       FROM payments WHERE venue_id = $1 AND status = 'confirmed'`,
      [venue.id]
    ),
    query(
      `SELECT id, COALESCE(order_code, reference) AS reference, order_code, total_xof, status, created_at
       FROM orders WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 8`,
      [venue.id]
    ),
    query(
      `SELECT summary, occurred_at FROM audit_logs WHERE venue_id = $1 ORDER BY occurred_at DESC LIMIT 10`,
      [venue.id]
    ),
    query(`SELECT COALESCE(SUM(amount_xof), 0)::bigint AS total_depenses FROM venue_expenses WHERE venue_id = $1`, [venue.id]),
  ]);

  res.json({
    data: {
      etablissement: venue,
      genereLe: new Date().toISOString(),
      produits: prodStats.rows[0]?.total || 0,
      produitsDisponibles: prodStats.rows[0]?.dispo || 0,
      categories: catStats.rows[0]?.total || 0,
      tables: tblStats.rows[0]?.total || 0,
      tablesLibres: tblStats.rows[0]?.libres || 0,
      tablesOccupees: tblStats.rows[0]?.occupees || 0,
      commandesNouvelles: ordStats.rows[0]?.nouvelles || 0,
      commandesPayees: ordStats.rows[0]?.servies || 0,
      encaisse: Number(payStats.rows[0]?.encaisse || 0),
      depensesTotales: Number(expStats.rows[0]?.total_depenses || 0),
      cashVisible: settingsMap['dashboard.merchant_cash_visible'] !== false,
      cashColor: settingsMap['dashboard.merchant_cash_color'] || '#0F766E',
      cashSize: settingsMap['dashboard.merchant_cash_size'] || 'large',
      cashStyle: settingsMap['dashboard.merchant_cash_style'] || 'bold',
      dernieresCommandes: lastOrders.rows,
      activite: activity.rows,
    },
  });
});

// Fiche de l'établissement
router.get('/api/merchant/venue', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  if (!venue) return res.status(404).json({ error: 'Établissement introuvable.', code: 'NOT_FOUND' });
  res.json({ data: venue });
});

router.patch('/api/merchant/venue', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  if (!venue) return res.status(404).json({ error: 'Établissement introuvable.', code: 'NOT_FOUND' });
  if (req.user.role !== 'merchant' && !req.user.is_platform_admin) {
    return res.status(403).json({ error: 'Seul le Marchand propriétaire peut modifier la fiche.', code: 'FORBIDDEN' });
  }

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : venue.name;
  const venueType = req.body?.venueType !== undefined ? String(req.body.venueType).trim() : venue.venue_type;
  const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : venue.phone;
  const city = req.body?.city !== undefined ? String(req.body.city).trim() : venue.city;
  const address = req.body?.address !== undefined ? String(req.body.address).trim() : venue.address;
  const description = req.body?.description !== undefined ? String(req.body.description).trim() : venue.description;
  const logoUrl = req.body?.logo !== undefined ? req.body.logo : (req.body?.logo_url !== undefined ? req.body.logo_url : venue.logo_url);
  const coverUrl = req.body?.cover !== undefined ? req.body.cover : (req.body?.cover_url !== undefined ? req.body.cover_url : venue.cover_url);
  const orderingEnabled = req.body?.orderingEnabled !== undefined ? Boolean(req.body.orderingEnabled) : venue.ordering_enabled;
  const theme = req.body?.theme !== undefined ? String(req.body.theme) : venue.theme;
  const stockDisplay = req.body?.stockDisplay !== undefined ? String(req.body.stockDisplay) : venue.stock_display;

  const up = await query(
    `UPDATE venues
     SET name = $1, venue_type = $2, phone = $3, city = $4, address = $5, description = $6,
         logo_url = $7, cover_url = $8, ordering_enabled = $9, theme = $10, stock_display = $11, updated_at = NOW()
     WHERE id = $12 RETURNING *`,
    [name, venueType, phone, city, address, description, logoUrl, coverUrl, orderingEnabled, theme, stockDisplay, venue.id]
  );
  return res.json({ data: up.rows[0] });
});

// Catégories
router.get('/api/merchant/categories', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  if (!venue) return res.status(404).json({ error: 'Aucun établissement.', code: 'NO_VENUE' });

  const cats = await query(
    `SELECT c.*,
            (SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id AND p.archived_at IS NULL) AS produits
     FROM categories c
     WHERE c.venue_id = $1 AND c.archived_at IS NULL
     ORDER BY c.sort_order ASC, c.created_at ASC`,
    [venue.id]
  );
  res.json({ data: { categories: cats.rows, max: 30 } });
});

router.post('/api/merchant/categories', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  if (!venue) return res.status(404).json({ error: 'Aucun établissement.', code: 'NO_VENUE' });
  const name = String(req.body?.name || '').trim();
  if (name.length < 2) return res.status(400).json({ error: 'Indiquez un nom de catégorie.', code: 'NAME_REQUIRED' });

  const ordRes = await query(`SELECT COALESCE(MAX(sort_order), 0)::int + 1 AS next_ord FROM categories WHERE venue_id = $1`, [venue.id]);
  const id = `cat-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const ins = await query(
    `INSERT INTO categories (id, venue_id, name, description, image_url, sort_order, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, TRUE) RETURNING *`,
    [id, venue.id, name, req.body?.description || null, req.body?.image || req.body?.image_url || null, ordRes.rows[0]?.next_ord || 1]
  );
  res.status(201).json({ data: ins.rows[0] });
});

router.post('/api/merchant/categories/reorder', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  const order = Array.isArray(req.body?.order || req.body?.ids) ? (req.body.order || req.body.ids) : [];
  for (let i = 0; i < order.length; i += 1) {
    await query(`UPDATE categories SET sort_order = $1 WHERE id = $2 AND venue_id = $3`, [i + 1, String(order[i]), venue.id]);
  }
  res.json({ data: { ok: true } });
});

router.patch('/api/merchant/categories/:id', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  const cRes = await query(`SELECT * FROM categories WHERE id = $1 AND venue_id = $2 LIMIT 1`, [req.params.id, venue.id]);
  const c = cRes.rows[0];
  if (!c) return res.status(404).json({ error: 'Catégorie introuvable.', code: 'NOT_FOUND' });

  const name = req.body?.name !== undefined ? String(req.body.name).trim() : c.name;
  const desc = req.body?.description !== undefined ? req.body.description : c.description;
  const img = req.body?.image !== undefined ? req.body.image : (req.body?.image_url !== undefined ? req.body.image_url : c.image_url);
  const active = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : (req.body?.isActive !== undefined ? Boolean(req.body.isActive) : c.is_active);

  const up = await query(
    `UPDATE categories SET name = $1, description = $2, image_url = $3, is_active = $4, updated_at = NOW()
     WHERE id = $5 RETURNING *`,
    [name, desc, img, active, c.id]
  );
  res.json({ data: up.rows[0] });
});

router.delete('/api/merchant/categories/:id', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  await query(`UPDATE categories SET archived_at = NOW(), is_active = FALSE WHERE id = $1 AND venue_id = $2`, [req.params.id, venue.id]);
  res.json({ data: { ok: true } });
});

// Produits (« Mes Produits » — relié directement au transfert Réserve → Stock de Vente, Point 4B)
router.get('/api/merchant/products', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  if (!venue) return res.status(404).json({ error: 'Aucun établissement.', code: 'NO_VENUE' });

  const statut = String(req.query.statut || 'tous');
  const categorie = String(req.query.categorie || '').trim();
  const recherche = String(req.query.recherche || '').trim();

  const params = [venue.id];
  const clauses = [`p.venue_id = $1`, `p.archived_at IS NULL`];
  if (statut === 'actifs') clauses.push(`p.is_available = TRUE`);
  else if (statut === 'indisponibles') clauses.push(`p.is_available = FALSE`);
  if (categorie) { params.push(categorie); clauses.push(`p.category_id = $${params.length}`); }
  if (recherche) { params.push(`%${recherche}%`); clauses.push(`(p.name ILIKE $${params.length} OR COALESCE(p.description, '') ILIKE $${params.length})`); }

  const rows = await query(
    `SELECT p.*, c.name AS category_name
     FROM products p
     LEFT JOIN categories c ON c.id::text = p.category_id::text
     WHERE ${clauses.join(' AND ')}
     ORDER BY p.created_at DESC`,
    params
  );
  res.json({ data: { produits: rows.rows, max: 300 } });
});

router.post('/api/merchant/products', requireAuth, async (req, res) => {
  try {
    const venue = await getPrimaryVenueForUser(req.user);
    if (!venue) return res.status(404).json({ error: 'Aucun établissement.', code: 'NO_VENUE' });

    const name = String(req.body?.name || '').trim();
    const priceXof = Math.round(Number(req.body?.priceXof ?? req.body?.price_xof ?? req.body?.price ?? 0));
    if (name.length < 2) return res.status(400).json({ error: 'Indiquez le nom du produit.', code: 'NAME_REQUIRED' });
    if (!Number.isFinite(priceXof) || priceXof < 0) return res.status(400).json({ error: 'Prix invalide.', code: 'INVALID_PRICE' });

    const trackStock = req.body?.trackStock !== undefined ? Boolean(req.body.trackStock) : Boolean(req.body?.track_stock);
    const unitLabel = String(req.body?.unitLabel || req.body?.unit_label || 'bouteille').trim() || 'unité';
    const id = `prd-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

    // Règle Point 4B : ne jamais créer de stock de vente artificiel sans provenance en réserve
    const ins = await query(
      `INSERT INTO products (
         id, venue_id, category_id, name, description, image_url,
         price_xof, is_available, track_stock, stock_quantity, reserve_quantity, unit_label, stock_visible
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, $10, $11)
       RETURNING *`,
      [
        id,
        venue.id,
        req.body?.categoryId || req.body?.category_id || null,
        name,
        req.body?.description || null,
        req.body?.image || req.body?.image_url || null,
        priceXof,
        req.body?.isAvailable !== false && req.body?.is_available !== false,
        trackStock,
        unitLabel,
        req.body?.stockVisible !== false && req.body?.stock_visible !== false,
      ]
    );

    return res.status(201).json({ data: ins.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'PRODUCT_CREATE_ERROR' });
  }
});

router.patch('/api/merchant/products/:id', requireAuth, async (req, res) => {
  try {
    const venue = await getPrimaryVenueForUser(req.user);
    if (!venue) return res.status(404).json({ error: 'Aucun établissement.', code: 'NO_VENUE' });

    const pRes = await query(`SELECT * FROM products WHERE id = $1 AND venue_id = $2 LIMIT 1`, [req.params.id, venue.id]);
    const prod = pRes.rows[0];
    if (!prod) return res.status(404).json({ error: 'Produit introuvable.', code: 'NOT_FOUND' });

    // Si le personnel met à disposition des unités depuis la réserve dans « Mes Produits » (Point 4B)
    if (req.body?.transferFromReserve !== undefined && Number(req.body.transferFromReserve) > 0) {
      await executeReserveToSalesTransfer({
        venueId: venue.id,
        productId: prod.id,
        quantity: Number(req.body.transferFromReserve),
        note: 'Mise à disposition pour la vente depuis Mes Produits',
        actor: req.user,
      });
    }

    const refreshed = (await query(`SELECT * FROM products WHERE id = $1`, [prod.id])).rows[0];
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : refreshed.name;
    const catId = req.body?.categoryId !== undefined ? (req.body.categoryId || null) : (req.body?.category_id !== undefined ? req.body.category_id : refreshed.category_id);
    const desc = req.body?.description !== undefined ? req.body.description : refreshed.description;
    const img = req.body?.image !== undefined ? req.body.image : (req.body?.image_url !== undefined ? req.body.image_url : refreshed.image_url);
    const price = req.body?.priceXof !== undefined
      ? Math.round(Number(req.body.priceXof))
      : (req.body?.price_xof !== undefined ? Math.round(Number(req.body.price_xof)) : refreshed.price_xof);
    const avail = req.body?.isAvailable !== undefined
      ? Boolean(req.body.isAvailable)
      : (req.body?.is_available !== undefined ? Boolean(req.body.is_available) : refreshed.is_available);
    const track = req.body?.trackStock !== undefined
      ? Boolean(req.body.trackStock)
      : (req.body?.track_stock !== undefined ? Boolean(req.body.track_stock) : refreshed.track_stock);
    const stockVis = req.body?.stockVisible !== undefined
      ? Boolean(req.body.stockVisible)
      : (req.body?.stock_visible !== undefined ? Boolean(req.body.stock_visible) : refreshed.stock_visible);
    const unitLbl = req.body?.unitLabel !== undefined ? String(req.body.unitLabel).trim() : refreshed.unit_label;

    const up = await query(
      `UPDATE products
       SET name = $1, category_id = $2, description = $3, image_url = $4,
           price_xof = $5, is_available = $6, track_stock = $7, stock_visible = $8,
           unit_label = $9, updated_at = NOW()
       WHERE id = $10 RETURNING *`,
      [name, catId, desc, img, price, avail, track, stockVis, unitLbl, prod.id]
    );

    return res.json({ data: up.rows[0] });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'PRODUCT_UPDATE_ERROR' });
  }
});

router.delete('/api/merchant/products/:id', requireAuth, async (req, res) => {
  const venue = await getPrimaryVenueForUser(req.user);
  await query(`UPDATE products SET archived_at = NOW(), is_available = FALSE WHERE id = $1 AND venue_id = $2`, [req.params.id, venue.id]);
  res.json({ data: { ok: true } });
});

/* ============================================================================================
   6. MES TABLES, ATTRIBUTIONS MULTI-SERVEURS, MODE PARTAGÉ, QR & PLANCHE PDF
   ============================================================================================ */

router.get('/api/venues/:venueId/tables', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }

  const mineOnly = req.query.mine === '1' || req.query.mesTables === '1';
  const unassignedOnly = req.query.unassigned === '1';

  const [vRes, spRes, assignRes, openOrdersRes] = await Promise.all([
    query(`SELECT shared_table_mode FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
    query(
      `SELECT sp.*,
              qr.public_code, qr.is_active AS qr_active, qr.scans_count, qr.last_scan_at
       FROM service_points sp
       LEFT JOIN qr_codes qr ON qr.service_point_id = sp.id AND qr.is_active = TRUE
       WHERE sp.venue_id = $1
       ORDER BY sp.table_number ASC NULLS LAST, sp.created_at ASC`,
      [String(venueId)]
    ),
    query(
      `SELECT * FROM table_server_assignments
       WHERE venue_id = $1 AND is_active = TRUE
       ORDER BY started_at ASC`,
      [String(venueId)]
    ),
    query(
      `SELECT service_point_id, COUNT(*)::int AS open_orders, COALESCE(SUM(total_xof), 0)::int AS montant_actif
       FROM orders
       WHERE venue_id = $1 AND status IN ('pending', 'confirmed', 'preparing', 'ready') AND service_point_id IS NOT NULL
       GROUP BY service_point_id`,
      [String(venueId)]
    ),
  ]);

  const assignMap = new Map();
  for (const a of assignRes.rows) {
    if (!assignMap.has(a.service_point_id)) assignMap.set(a.service_point_id, []);
    assignMap.get(a.service_point_id).push({
      id: a.id,
      user_id: a.user_id,
      display_name: a.user_display_name,
      role_code: a.role_code,
      started_at: a.started_at,
      note: a.note,
    });
  }

  const openMap = new Map(openOrdersRes.rows.map((r) => [r.service_point_id, r]));

  let tables = spRes.rows.map((t) => {
    const activeAssigns = assignMap.get(t.id) || [];
    const primary = activeAssigns[0] || null;
    const ord = openMap.get(t.id) || { open_orders: 0, montant_actif: 0 };
    const isMine = activeAssigns.some((a) => String(a.user_id) === String(req.user.id));
    return {
      ...t,
      status: ord.open_orders > 0 ? 'occupied' : t.status,
      open_orders: Number(ord.open_orders || 0),
      commandes_actives: Number(ord.open_orders || 0),
      montant_actif: Number(ord.montant_actif || 0),
      assigned_user_id: primary ? primary.user_id : null,
      assigned_user_name: activeAssigns.map((a) => a.display_name).join(', ') || null,
      assigned_role: primary ? primary.role_code : null,
      assigned_servers: activeAssigns,
      is_my_table: isMine,
    };
  });

  if (mineOnly) tables = tables.filter((t) => t.is_my_table);
  if (unassignedOnly) tables = tables.filter((t) => t.assigned_servers.length === 0);

  return res.json({
    data: tables,
    sharedTableMode: Boolean(vRes.rows[0]?.shared_table_mode),
  });
});

router.post('/api/venues/:venueId/tables', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  if (!req.peut?.gererTables && !req.user.is_platform_admin) {
    return res.status(403).json({ error: 'Permission insuffisante pour créer une table.', code: 'FORBIDDEN' });
  }

  const tableNumber = Math.floor(Number(req.body?.number ?? req.body?.table_number ?? 0));
  if (!Number.isFinite(tableNumber) || tableNumber <= 0) {
    return res.status(400).json({ error: 'Indiquez un numéro de table valide.', code: 'INVALID_NUMBER' });
  }
  const dup = await query(`SELECT 1 FROM service_points WHERE venue_id = $1 AND table_number = $2 LIMIT 1`, [String(venueId), tableNumber]);
  if (dup.rows.length) {
    return res.status(409).json({ error: `La table ${tableNumber} existe déjà dans votre établissement.`, code: 'DUPLICATE_TABLE' });
  }

  const customLabel = String(req.body?.label || '').trim();
  const label = customLabel
    ? (/[0-9]/.test(customLabel) ? customLabel : `${customLabel} ${String(tableNumber).padStart(2, '0')}`)
    : `TABLE ${String(tableNumber).padStart(2, '0')}`;
  const id = `tbl-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  const ins = await query(
    `INSERT INTO service_points (id, venue_id, table_number, label, zone, capacity, status, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, 'free', TRUE) RETURNING *`,
    [id, String(venueId), tableNumber, label, req.body?.zone || 'Salle', Number(req.body?.capacity || 4)]
  );
  return res.status(201).json({ data: ins.rows[0] });
});

router.patch('/api/venues/:venueId/tables/:tableId', requireAuth, async (req, res) => {
  const { venueId, tableId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const tRes = await query(`SELECT * FROM service_points WHERE id = $1 AND venue_id = $2 LIMIT 1`, [tableId, String(venueId)]);
  const t = tRes.rows[0];
  if (!t) return res.status(404).json({ error: 'Table introuvable.' });

  const label = req.body?.label !== undefined ? String(req.body.label).trim() : t.label;
  const zone = req.body?.zone !== undefined ? String(req.body.zone).trim() : t.zone;
  const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : (req.body?.isActive !== undefined ? Boolean(req.body.isActive) : t.is_active);
  const up = await query(
    `UPDATE service_points SET label = $1, zone = $2, is_active = $3, updated_at = NOW() WHERE id = $4 RETURNING *`,
    [label, zone, isActive, t.id]
  );
  return res.json({ data: up.rows[0] });
});

router.post('/api/venues/:venueId/tables/:tableId/occupy', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  await query(`UPDATE service_points SET status = 'occupied', opened_at = NOW(), updated_at = NOW() WHERE id = $1 AND venue_id = $2`, [req.params.tableId, String(req.params.venueId)]);
  res.json({ data: { status: 'occupied' } });
});

router.post('/api/venues/:venueId/tables/:tableId/release', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  await query(`UPDATE service_points SET status = 'free', opened_at = NULL, updated_at = NOW() WHERE id = $1 AND venue_id = $2`, [req.params.tableId, String(req.params.venueId)]);
  res.json({ data: { status: 'free' } });
});

// Options et gestion avancée des attributions de tables aux serveurs/serveuses (Point 6)
router.get('/api/venues/:venueId/table-assignments/options', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });

  const [vRes, staffRes, historyRes] = await Promise.all([
    query(`SELECT shared_table_mode FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
    query(
      `SELECT id, username, display_name, role, employee_code
       FROM users
       WHERE venue_id = $1 AND status = 'active'
         AND role IN ('waiter', 'waitress', 'general_manager', 'cashier', 'merchant')
       ORDER BY display_name ASC`,
      [String(venueId)]
    ),
    query(
      `SELECT tsa.*, sp.label AS table_label, sp.table_number
       FROM table_server_assignments tsa
       JOIN service_points sp ON sp.id = tsa.service_point_id
       WHERE tsa.venue_id = $1
       ORDER BY tsa.started_at DESC LIMIT 100`,
      [String(venueId)]
    ),
  ]);

  res.json({
    data: {
      sharedTableMode: Boolean(vRes.rows[0]?.shared_table_mode),
      serveurs: staffRes.rows.map((s) => ({
        ...s,
        role_label: ROLE_LABELS[s.role] || s.role,
      })),
      historiqueGlobal: historyRes.rows,
    },
  });
});

router.get('/api/venues/:venueId/table-assignments/history', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  if (!req.peut?.attribuerTables && !req.user.is_platform_admin) return res.status(403).json({ error: 'Permission insuffisante.' });
  const r = await query(`SELECT tsa.*, sp.label AS table_label, sp.table_number FROM table_server_assignments tsa JOIN service_points sp ON sp.id = tsa.service_point_id WHERE tsa.venue_id = $1 ORDER BY tsa.started_at DESC LIMIT 500`, [String(req.params.venueId)]);
  res.json({ data: r.rows });
});

// Activer / désactiver le mode de travail partagé sur les tables
router.patch('/api/venues/:venueId/table-assignments/shared-mode', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  if (!req.peut?.attribuerTables && !req.user.is_platform_admin) {
    return res.status(403).json({ error: 'Seul le Marchand ou Gérant Général peut modifier ce mode.', code: 'FORBIDDEN' });
  }
  const shared = Boolean(req.body?.sharedTableMode);
  await query(`UPDATE venues SET shared_table_mode = $1, updated_at = NOW() WHERE id = $2`, [shared, String(venueId)]);
  await logAudit({
    venueId,
    actor: req.user,
    action: 'tables.shared_mode',
    entityType: 'venue',
    entityId: venueId,
    summary: `Mode de tables partagées ${shared ? 'activé' : 'désactivé'} par ${req.user.display_name}`,
  });
  return res.json({ data: { sharedTableMode: shared } });
});

// Attribution en lot de plusieurs tables à un serveur / une serveuse (ex. Serveuse A → TABLE 01 et TABLE 04)
router.post('/api/venues/:venueId/table-assignments/bulk', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
    if (!req.peut?.attribuerTables && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour attribuer les tables.', code: 'FORBIDDEN' });
    }

    const userId = String(req.body?.userId || '').trim();
    const tableIds = Array.isArray(req.body?.tableIds) ? req.body.tableIds.map(String).filter(Boolean) : [];
    const replaceUserTables = Boolean(req.body?.replaceUserTables);
    const note = String(req.body?.note || '').trim().slice(0, 300) || null;

    if (!userId) return res.status(400).json({ error: 'Choisissez un serveur ou une serveuse.', code: 'USER_REQUIRED' });
    if (!tableIds.length && !replaceUserTables) {
      return res.status(400).json({ error: 'Sélectionnez au moins une table à attribuer.', code: 'TABLES_REQUIRED' });
    }

    const out = await withTransaction(async (client) => {
      const [uRes, vRes] = await Promise.all([
        client.query(`SELECT * FROM users WHERE id = $1 AND venue_id = $2 AND status = 'active' LIMIT 1`, [userId, String(venueId)]),
        client.query(`SELECT shared_table_mode FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
      ]);
      const targetUser = uRes.rows[0];
      if (!targetUser) { const e = new Error('Membre du personnel introuvable ou inactif.'); e.status = 404; throw e; }
      const sharedMode = Boolean(vRes.rows[0]?.shared_table_mode);

      if (replaceUserTables) {
        await client.query(
          `UPDATE table_server_assignments
           SET is_active = FALSE, ended_at = NOW(), ended_by_user_id = $1, ended_note = 'Mise à jour groupée des attributions'
           WHERE venue_id = $2 AND user_id = $3 AND is_active = TRUE AND NOT (service_point_id = ANY($4::text[]))`,
          [String(req.user.id), String(venueId), userId, tableIds]
        );
      }

      for (const tid of tableIds) {
        if (!sharedMode) {
          // Mode responsable unique : clôturer toute attribution précédente à un autre serveur
          await client.query(
            `UPDATE table_server_assignments
             SET is_active = FALSE, ended_at = NOW(), ended_by_user_id = $1, ended_note = 'Réattribuée à ' || $2
             WHERE venue_id = $3 AND service_point_id = $4 AND is_active = TRUE AND user_id <> $5`,
            [String(req.user.id), targetUser.display_name, String(venueId), tid, userId]
          );
        }

        const already = await client.query(
          `SELECT 1 FROM table_server_assignments WHERE service_point_id = $1 AND user_id = $2 AND is_active = TRUE LIMIT 1`,
          [tid, userId]
        );
        if (!already.rows.length) {
          await client.query(
            `INSERT INTO table_server_assignments (
               id, venue_id, service_point_id, user_id, user_display_name, role_code,
               note, assigned_by_user_id, assigned_by_name, is_active
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)`,
            [
              `tsa-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
              String(venueId),
              tid,
              userId,
              targetUser.display_name,
              targetUser.role,
              note,
              String(req.user.id),
              req.user.display_name,
            ]
          );
        }

        await client.query(
          `UPDATE service_points SET assigned_user_id = $1, updated_at = NOW() WHERE id = $2 AND venue_id = $3`,
          [userId, tid, String(venueId)]
        );
      }

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'tables.assign_bulk',
        entityType: 'user',
        entityId: userId,
        summary: `Attribution de ${tableIds.length} table(s) à ${targetUser.display_name} par ${req.user.display_name}`,
      });

      return { assignedCount: tableIds.length, serverName: targetUser.display_name };
    });

    return res.json({ data: out });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: 'BULK_ASSIGN_ERROR' });
  }
});

router.put('/api/venues/:venueId/tables/:tableId/assignment', requireAuth, async (req, res) => {
  try {
    const { venueId, tableId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
    if (!req.peut?.attribuerTables && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante.', code: 'FORBIDDEN' });
    }
    const userId = String(req.body?.userId || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 300) || null;

    await withTransaction(async (client) => {
      const [uRes, vRes] = await Promise.all([
        client.query(`SELECT * FROM users WHERE id = $1 AND venue_id = $2 LIMIT 1`, [userId, String(venueId)]),
        client.query(`SELECT shared_table_mode FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
      ]);
      const targetUser = uRes.rows[0];
      if (!targetUser) { const e = new Error('Serveur introuvable.'); e.status = 404; throw e; }
      const sharedMode = Boolean(vRes.rows[0]?.shared_table_mode) && Boolean(req.body?.keepExisting);

      if (!sharedMode) {
        await client.query(
          `UPDATE table_server_assignments
           SET is_active = FALSE, ended_at = NOW(), ended_by_user_id = $1, ended_note = $2
           WHERE venue_id = $3 AND service_point_id = $4 AND is_active = TRUE AND user_id <> $5`,
          [String(req.user.id), note || `Réattribuée à ${targetUser.display_name}`, String(venueId), tableId, userId]
        );
      }

      const ex = await client.query(
        `SELECT 1 FROM table_server_assignments WHERE service_point_id = $1 AND user_id = $2 AND is_active = TRUE LIMIT 1`,
        [tableId, userId]
      );
      if (!ex.rows.length) {
        await client.query(
          `INSERT INTO table_server_assignments (
             id, venue_id, service_point_id, user_id, user_display_name, role_code,
             note, assigned_by_user_id, assigned_by_name, is_active
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)`,
          [
            `tsa-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            String(venueId), tableId, userId, targetUser.display_name, targetUser.role,
            note, String(req.user.id), req.user.display_name,
          ]
        );
      }

      await client.query(
        `UPDATE service_points SET assigned_user_id = $1, updated_at = NOW() WHERE id = $2`,
        [userId, tableId]
      );
    });

    return res.json({ data: { ok: true } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: 'ASSIGN_ERROR' });
  }
});

router.delete('/api/venues/:venueId/tables/:tableId/assignment', requireAuth, async (req, res) => {
  const { venueId, tableId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const targetUserId = req.body?.userId ? String(req.body.userId) : null;
  const note = String(req.body?.note || 'Attribution retirée').slice(0, 300);

  if (targetUserId) {
    await query(
      `UPDATE table_server_assignments
       SET is_active = FALSE, ended_at = NOW(), ended_by_user_id = $1, ended_note = $2
       WHERE venue_id = $3 AND service_point_id = $4 AND user_id = $5 AND is_active = TRUE`,
      [String(req.user.id), note, String(venueId), tableId, targetUserId]
    );
  } else {
    await query(
      `UPDATE table_server_assignments
       SET is_active = FALSE, ended_at = NOW(), ended_by_user_id = $1, ended_note = $2
       WHERE venue_id = $3 AND service_point_id = $4 AND is_active = TRUE`,
      [String(req.user.id), note, String(venueId), tableId]
    );
  }

  const rem = await query(
    `SELECT user_id FROM table_server_assignments WHERE service_point_id = $1 AND is_active = TRUE ORDER BY started_at ASC LIMIT 1`,
    [tableId]
  );
  await query(
    `UPDATE service_points SET assigned_user_id = $1, updated_at = NOW() WHERE id = $2`,
    [rem.rows[0]?.user_id || null, tableId]
  );
  return res.json({ data: { ok: true } });
});

router.get('/api/venues/:venueId/tables/:tableId/assignment-history', requireAuth, async (req, res) => {
  const { venueId, tableId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const rows = await query(
    `SELECT user_display_name AS display_name, role_code, started_at, ended_at, note, assigned_by_name
     FROM table_server_assignments
     WHERE venue_id = $1 AND service_point_id = $2
     ORDER BY started_at DESC LIMIT 100`,
    [String(venueId), tableId]
  );
  return res.json({ data: rows.rows });
});

// QR codes de tables, QR public, images PNG/SVG & planche PDF
router.get('/api/venues/:venueId/qr-codes', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const origin = resolveBaseOrigin(req);
  const rows = await query(`SELECT * FROM qr_codes WHERE venue_id = $1 ORDER BY created_at DESC`, [String(venueId)]);
  res.json({
    data: rows.rows.map((q) => ({
      ...q,
      url: `${origin}/q/${encodeURIComponent(q.public_code)}`,
    })),
  });
});

router.post('/api/venues/:venueId/tables/:tableId/qr-code', requireAuth, async (req, res) => {
  const { venueId, tableId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });

  const rotate = Boolean(req.body?.rotate);
  if (rotate) {
    await query(
      `UPDATE qr_codes SET is_active = FALSE, revoked_at = NOW(), revoked_by = $1 WHERE venue_id = $2 AND service_point_id = $3 AND is_active = TRUE`,
      [String(req.user.id), String(venueId), tableId]
    );
  } else {
    const existing = await query(
      `SELECT * FROM qr_codes WHERE venue_id = $1 AND service_point_id = $2 AND is_active = TRUE LIMIT 1`,
      [String(venueId), tableId]
    );
    if (existing.rows.length) {
      const origin = resolveBaseOrigin(req);
      return res.json({ data: { ...existing.rows[0], url: `${origin}/q/${encodeURIComponent(existing.rows[0].public_code)}` } });
    }
  }

  const publicCode = `TBL-${generatePublicToken(8).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)}`;
  const id = `qr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const ins = await query(
    `INSERT INTO qr_codes (id, venue_id, service_point_id, kind, public_code, is_active, created_by)
     VALUES ($1, $2, $3, 'table', $4, TRUE, $5) RETURNING *`,
    [id, String(venueId), tableId, publicCode, String(req.user.id)]
  );
  const origin = resolveBaseOrigin(req);
  return res.status(201).json({ data: { ...ins.rows[0], url: `${origin}/q/${encodeURIComponent(publicCode)}` } });
});

router.get('/api/venues/:venueId/tables/:tableId/qr-image', requireAuth, async (req, res) => {
  const { venueId, tableId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).send('Interdit');
  const qrRes = await query(
    `SELECT public_code FROM qr_codes WHERE venue_id = $1 AND service_point_id = $2 AND is_active = TRUE LIMIT 1`,
    [String(venueId), tableId]
  );
  if (!qrRes.rows.length) return res.status(404).send('Aucun QR actif');
  const url = `${resolveBaseOrigin(req)}/q/${encodeURIComponent(qrRes.rows[0].public_code)}`;
  const size = Math.max(120, Math.min(1600, Number(req.query.taille) || 320));
  if (req.query.format === 'svg') {
    const svg = await QRCode.toString(url, { type: 'svg', width: size, margin: 1 });
    res.setHeader('Content-Type', 'image/svg+xml');
    return res.send(svg);
  }
  const buf = await QRCode.toBuffer(url, { type: 'png', width: size, margin: 1 });
  res.setHeader('Content-Type', 'image/png');
  return res.send(buf);
});

router.get('/api/venues/:venueId/qr-planche.pdf', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).send('Interdit');

  const [vRes, qrsRes] = await Promise.all([
    query(`SELECT name FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
    query(
      `SELECT sp.label, qr.public_code
       FROM service_points sp
       JOIN qr_codes qr ON qr.service_point_id = sp.id AND qr.is_active = TRUE
       WHERE sp.venue_id = $1
       ORDER BY sp.table_number ASC NULLS LAST`,
      [String(venueId)]
    ),
  ]);

  const venueName = vRes.rows[0]?.name || 'MikeDigital';
  const origin = resolveBaseOrigin(req);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="planche-qr-${venueId}.pdf"`);

  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  doc.pipe(res);
  doc.fontSize(20).text(`Planche des QR Codes — ${venueName}`, { align: 'center' });
  doc.moveDown(1);

  if (!qrsRes.rows.length) {
    doc.fontSize(13).text('Aucun QR code actif sur vos tables pour le moment.', { align: 'center' });
  } else {
    for (const row of qrsRes.rows) {
      const targetUrl = `${origin}/q/${encodeURIComponent(row.public_code)}`;
      const pngBuffer = await QRCode.toBuffer(targetUrl, { type: 'png', width: 220, margin: 1 });
      if (doc.y > 620) doc.addPage();
      doc.fontSize(16).text(row.label, { align: 'center' });
      doc.fontSize(11).fillColor('#4b5563').text('Scannez pour consulter le menu et commander', { align: 'center' });
      doc.image(pngBuffer, (doc.page.width - 160) / 2, doc.y + 8, { width: 160 });
      doc.moveDown(9);
      doc.fontSize(9).fillColor('#6b7280').text(targetUrl, { align: 'center' });
      doc.fillColor('#111827').moveDown(1.5);
    }
  }
  doc.end();
});

router.get('/api/venues/:venueId/qr-stats', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });

  const [parTableRes, parJourRes, totRes] = await Promise.all([
    query(
      `SELECT sp.id AS service_point_id, sp.label, sp.table_number,
              BOOL_OR(COALESCE(qr.is_active, FALSE)) AS qr_actif,
              COUNT(sc.id)::int AS scans_bruts,
              COUNT(DISTINCT sc.visitor_hash)::int AS visiteurs_uniques,
              MAX(sc.scanned_at) AS dernier_scan
       FROM service_points sp
       LEFT JOIN qr_codes qr ON qr.service_point_id = sp.id
       LEFT JOIN qr_scans sc ON sc.service_point_id = sp.id
       WHERE sp.venue_id = $1
       GROUP BY sp.id, sp.label, sp.table_number
       ORDER BY sp.table_number ASC NULLS LAST`,
      [String(venueId)]
    ),
    query(
      `SELECT TO_CHAR(scanned_at::date, 'YYYY-MM-DD') AS jour,
              COUNT(*)::int AS scans_bruts,
              COUNT(DISTINCT visitor_hash)::int AS visiteurs_uniques
       FROM qr_scans
       WHERE venue_id = $1 AND scanned_at >= NOW() - INTERVAL '30 days'
       GROUP BY scanned_at::date
       ORDER BY scanned_at::date DESC`,
      [String(venueId)]
    ),
    query(
      `SELECT COUNT(*)::int AS scans_bruts,
              COUNT(DISTINCT visitor_hash)::int AS visiteurs_uniques,
              MAX(scanned_at) AS dernier_scan
       FROM qr_scans WHERE venue_id = $1`,
      [String(venueId)]
    ),
  ]);

  res.json({
    data: {
      totaux: totRes.rows[0] || { scans_bruts: 0, visiteurs_uniques: 0, dernier_scan: null },
      parTable: parTableRes.rows,
      parJour: parJourRes.rows,
    },
  });
});

// QR Public de l'Établissement
router.get('/api/venues/:venueId/qr-public', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });

  const qrRes = await query(
    `SELECT * FROM qr_codes WHERE venue_id = $1 AND kind = 'venue_public' ORDER BY created_at DESC LIMIT 1`,
    [String(venueId)]
  );
  const qr = qrRes.rows[0];
  if (!qr) return res.json({ data: { actif: null } });

  const uniqRes = await query(
    `SELECT COUNT(DISTINCT visitor_hash)::int AS uniq FROM qr_scans WHERE qr_code_id = $1`,
    [qr.id]
  );
  const origin = resolveBaseOrigin(req);
  return res.json({
    data: {
      actif: {
        id: qr.id,
        publicCode: qr.public_code,
        isActive: Boolean(qr.is_active),
        url: `${origin}/q/${encodeURIComponent(qr.public_code)}`,
        scans: Number(qr.scans_count || 0),
        sessionsUniques: Number(uniqRes.rows[0]?.uniq || 0),
        creeLe: qr.created_at,
        revoqueLe: qr.revoked_at,
      },
    },
  });
});

router.post('/api/venues/:venueId/qr-public', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  if (!req.peut?.qrPublic && !req.user.is_platform_admin) {
    return res.status(403).json({ error: 'Seul le Marchand propriétaire peut générer le QR Public du Menu.', code: 'FORBIDDEN' });
  }
  await query(
    `UPDATE qr_codes SET is_active = FALSE, revoked_at = NOW(), revoked_by = $1 WHERE venue_id = $2 AND kind = 'venue_public' AND is_active = TRUE`,
    [String(req.user.id), String(venueId)]
  );
  const code = `MENU-${generatePublicToken(8).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)}`;
  const id = `qrp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  await query(
    `INSERT INTO qr_codes (id, venue_id, service_point_id, kind, public_code, is_active, created_by)
     VALUES ($1, $2, NULL, 'venue_public', $3, TRUE, $4)`,
    [id, String(venueId), code, String(req.user.id)]
  );
  return res.status(201).json({ data: { id, publicCode: code } });
});

router.post('/api/venues/:venueId/qr-public/revoquer', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const motif = String(req.body?.motif || 'Révoqué par le marchand').slice(0, 300);
  await query(
    `UPDATE qr_codes SET is_active = FALSE, revoked_at = NOW(), revoked_by = $1, revoke_reason = $2
     WHERE venue_id = $3 AND kind = 'venue_public' AND is_active = TRUE`,
    [String(req.user.id), motif, String(venueId)]
  );
  return res.json({ data: { ok: true } });
});

// Réglages « Service des Commandes » déplacé dans « Paramètres » (Point 1A)
router.get('/api/venues/:venueId/service-settings', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });

  const [vRes, settingsMap] = await Promise.all([
    query(`SELECT * FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
    getAllSettingsMap(),
  ]);
  const v = vRes.rows[0];
  if (!v) return res.status(404).json({ error: 'Établissement introuvable.' });

  const peutRegler = Boolean(req.peut?.parametres || req.user.role === 'merchant' || req.user.is_platform_admin);
  res.json({
    data: {
      peutRegler,
      stockVisible: Boolean(v.stock_visible),
      stockVisibleDefaut: Boolean(v.stock_visible_default),
      phoneRequired: Boolean(v.phone_required),
      soundEnabled: Boolean(v.sound_enabled),
      realtime: Boolean(v.realtime_orders),
      allowBerthTable: Boolean(v.allow_berth_table),
      sharedTableMode: Boolean(v.shared_table_mode),
      valeursGlobales: {
        'features.stock_visible': settingsMap['features.stock_visible'] !== false,
        'orders.stock_visible_default': settingsMap['orders.stock_visible_default'] !== false,
        'orders.phone_required': settingsMap['orders.phone_required'] !== false,
        'orders.sound_enabled': settingsMap['orders.sound_enabled'] !== false,
        'features.realtime_orders': settingsMap['features.realtime_orders'] !== false,
        'orders.allow_berth_table': settingsMap['orders.allow_berth_table'] !== false,
      },
    },
  });
});

async function updateVenueServiceSettings(req, res) {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  if (!req.peut?.parametres && req.user.role !== 'merchant' && !req.user.is_platform_admin) {
    return res.status(403).json({ error: 'Seuls les utilisateurs autorisés peuvent modifier le Service des Commandes.', code: 'FORBIDDEN' });
  }

  const vRes = await query(`SELECT * FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]);
  const v = vRes.rows[0];
  if (!v) return res.status(404).json({ error: 'Établissement introuvable.' });

  const up = await query(
    `UPDATE venues
     SET stock_visible = $1,
         stock_visible_default = $2,
         phone_required = $3,
         sound_enabled = $4,
         realtime_orders = $5,
         allow_berth_table = $6,
         shared_table_mode = $7,
         updated_at = NOW()
     WHERE id = $8 RETURNING *`,
    [
      req.body?.stockVisible !== undefined ? Boolean(req.body.stockVisible) : v.stock_visible,
      req.body?.stockVisibleDefaut !== undefined ? Boolean(req.body.stockVisibleDefaut) : v.stock_visible_default,
      req.body?.phoneRequired !== undefined ? Boolean(req.body.phoneRequired) : v.phone_required,
      req.body?.soundEnabled !== undefined ? Boolean(req.body.soundEnabled) : v.sound_enabled,
      req.body?.realtime !== undefined ? Boolean(req.body.realtime) : v.realtime_orders,
      req.body?.allowBerthTable !== undefined ? Boolean(req.body.allowBerthTable) : v.allow_berth_table,
      req.body?.sharedTableMode !== undefined ? Boolean(req.body.sharedTableMode) : v.shared_table_mode,
      v.id,
    ]
  );

  const row = up.rows[0];
  await logAudit({
    venueId,
    actor: req.user,
    action: 'venue.service_settings',
    entityType: 'venue',
    entityId: venueId,
    summary: `Réglages « Service des Commandes » mis à jour par ${req.user.display_name}`,
  });

  return res.json({
    data: {
      ...row,
      stockVisible: Boolean(row.stock_visible),
      stockVisibleDefaut: Boolean(row.stock_visible_default),
      phoneRequired: Boolean(row.phone_required),
      soundEnabled: Boolean(row.sound_enabled),
      realtime: Boolean(row.realtime_orders),
      allowBerthTable: Boolean(row.allow_berth_table),
      sharedTableMode: Boolean(row.shared_table_mode),
    },
  });
}

router.patch('/api/venues/:venueId/service-settings', requireAuth, updateVenueServiceSettings);
router.put('/api/venues/:venueId/service-settings', requireAuth, updateVenueServiceSettings);

// Notifications de stock persistantes
router.get('/api/venues/:venueId/notifications', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const rows = await query(
    `SELECT * FROM venue_notifications
     WHERE venue_id = $1 AND is_read = FALSE
     ORDER BY created_at DESC LIMIT 30`,
    [String(venueId)]
  );
  res.json({ data: { notifications: rows.rows } });
});

router.post('/api/venues/:venueId/notifications/:id/lire', requireAuth, async (req, res) => {
  await query(`UPDATE venue_notifications SET is_read = TRUE WHERE id = $1 AND venue_id = $2`, [req.params.id, String(req.params.venueId)]);
  res.json({ data: { ok: true } });
});

// Gestion de « Mon Équipe »
router.get('/api/venues/:venueId/staff', requireAuth, async (req, res) => {
  const { venueId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });

  const [vRes, staffRes, permsRes] = await Promise.all([
    query(`SELECT staff_quota FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
    query(
      `SELECT id, username, email, phone, display_name, role, status, employee_code, last_login_at, created_at
       FROM users
       WHERE venue_id = $1 AND role <> 'merchant'
       ORDER BY created_at DESC`,
      [String(venueId)]
    ),
    query(
      `SELECT up.user_id, up.permission_code, up.granted
       FROM user_permissions up
       JOIN users u ON u.id::text = up.user_id::text
       WHERE u.venue_id = $1`,
      [String(venueId)]
    ),
  ]);

  const pMap = new Map();
  for (const r of permsRes.rows) {
    if (!pMap.has(r.user_id)) pMap.set(r.user_id, {});
    pMap.get(r.user_id)[r.permission_code] = r.granted;
  }

  res.json({
    data: {
      quota: Number(vRes.rows[0]?.staff_quota || 15),
      accordables: STAFF_PERMISSIONS,
      membres: staffRes.rows.map((m) => ({
        ...m,
        role_code: m.role,
        role_libelle: ROLE_LABELS[m.role] || m.role,
        overrides: pMap.get(m.id) || {},
      })),
    },
  });
});

router.post('/api/venues/:venueId/staff', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
    if (!req.peut?.equipe && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour gérer l’équipe.', code: 'FORBIDDEN' });
    }

    const displayName = String(req.body?.displayName || req.body?.display_name || req.body?.name || '').trim();
    const role = String(req.body?.role || 'waiter').trim();
    const phone = String(req.body?.phone || '').trim() || null;
    const email = String(req.body?.email || '').trim() || null;

    if (displayName.length < 2) return res.status(400).json({ error: 'Indiquez le nom du collaborateur.', code: 'NAME_REQUIRED' });
    if (!['general_manager', 'waiter', 'waitress', 'cashier', 'stock_clerk'].includes(role)) {
      return res.status(400).json({ error: 'Rôle invalide.', code: 'INVALID_ROLE' });
    }

    const [vRes, cntRes] = await Promise.all([
      query(`SELECT staff_quota FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
      query(`SELECT COUNT(*)::int AS cnt FROM users WHERE venue_id = $1 AND role <> 'merchant' AND status = 'active'`, [String(venueId)]),
    ]);
    const quota = Number(vRes.rows[0]?.staff_quota || 15);
    if ((cntRes.rows[0]?.cnt || 0) >= quota) {
      return res.status(409).json({ error: `Quota de personnel atteint (${quota} membres actifs).`, code: 'QUOTA_EXCEEDED' });
    }

    const tempPassword = req.body?.password ? String(req.body.password) : generateTemporaryPassword();
    if (req.body?.password) {
      const check = validatePasswordStrength(tempPassword);
      if (!check.ok) return res.status(400).json({ error: check.error, code: check.code });
    }

    const baseSlug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 14) || 'staff';
    const username = `${baseSlug}.${crypto.randomInt(100, 999)}`;
    const hash = await hashPassword(tempPassword);
    const id = `usr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const empCode = `EMP-${crypto.randomInt(10, 99)}`;

    const ins = await query(
      `INSERT INTO users (id, username, email, phone, display_name, password_hash, role, status, must_change_password, employee_code, venue_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8, $9, $10)
       RETURNING id, username, display_name, role, status, employee_code`,
      [id, username, email, phone, displayName, hash, role, !req.body?.password, empCode, String(venueId)]
    );

    await logAudit({
      venueId,
      actor: req.user,
      action: 'staff.create',
      entityType: 'user',
      entityId: id,
      summary: `Membre d’équipe créé : ${displayName} (${ROLE_LABELS[role] || role})`,
    });

    return res.status(201).json({
      data: {
        membre: ins.rows[0],
        username,
        mot_de_passe_initial: tempPassword,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'STAFF_CREATE_ERROR' });
  }
});

router.post('/api/venues/:venueId/staff/:memberId/statut', requireAuth, async (req, res) => {
  const { venueId, memberId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
  await query(`UPDATE users SET status = $1, updated_at = NOW() WHERE id = $2 AND venue_id = $3`, [status, memberId, String(venueId)]);
  if (status === 'suspended') {
    await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [memberId]);
  }
  res.json({ data: { status } });
});

router.put('/api/venues/:venueId/staff/:memberId/permissions', requireAuth, async (req, res) => {
  const { venueId, memberId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const grants = req.body?.permissions || {};
  for (const [code, granted] of Object.entries(grants)) {
    await query(
      `INSERT INTO user_permissions (user_id, permission_code, granted, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, permission_code) DO UPDATE SET granted = EXCLUDED.granted, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [memberId, code, Boolean(granted), String(req.user.id)]
    );
  }
  res.json({ data: { ok: true } });
});

router.post('/api/venues/:venueId/staff/:memberId/reinitialiser', requireAuth, async (req, res) => {
  const { venueId, memberId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) return res.status(403).json({ error: 'Accès non autorisé.' });
  const tempPassword = generateTemporaryPassword();
  const hash = await hashPassword(tempPassword);
  await query(
    `UPDATE users SET password_hash = $1, must_change_password = TRUE, updated_at = NOW() WHERE id = $2 AND venue_id = $3`,
    [hash, memberId, String(venueId)]
  );
  await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [memberId]);
  res.json({ data: { mot_de_passe_initial: tempPassword } });
});

router.get('/api/venues/:venueId/staff/:memberId/activite', requireAuth, async (req, res) => {
  const rows = await query(
    `SELECT * FROM audit_logs WHERE venue_id = $1 AND actor_user_id = $2 ORDER BY occurred_at DESC LIMIT 50`,
    [String(req.params.venueId), String(req.params.memberId)]
  );
  res.json({ data: rows.rows });
});

module.exports = router;
