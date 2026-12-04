'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const {
  hashPassword,
  validatePasswordStrength,
  generateTemporaryPassword,
} = require('../lib/crypto-auth');
const { requireAuth, requirePlatformAccess, canAccessVenue } = require('../lib/permissions');
const { logAudit } = require('../lib/audit');
const { broadcastUserMessageEvent, getUnreadMessagesCount } = require('../lib/realtime');

const router = express.Router();

const STATUS_FR = { draft:'Brouillon', published:'Publiee', responses_received:'Reponses_recues', awarded:'Offre_retenue', in_delivery:'Livraison_en_cours', delivered:'Livree', closed:'Cloturee', cancelled:'Annulee' };
const STATUS_EN = Object.fromEntries(Object.entries(STATUS_FR).map(([en, fr]) => [fr,en]));

const TENDER_STATUS_LABELS = {
  draft: 'Brouillon',
  published: 'Publiée',
  responses_received: 'Réponses Reçues',
  awarded: 'Offre Retenue',
  in_delivery: 'Livraison en Cours',
  delivered: 'Livrée',
  closed: 'Clôturée',
  cancelled: 'Annulée',
};

function requireSupplier(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Session expirée.', code: 'UNAUTHORIZED' });
  if (req.user.role !== 'supplier') {
    return res.status(403).json({ error: 'Accès strictement réservé aux comptes Fournisseurs.', code: 'FORBIDDEN' });
  }
  return next();
}

async function getSupplierProfileForUser(userId) {
  const res = await query(`SELECT * FROM supplier_profiles WHERE user_id = $1 LIMIT 1`, [String(userId)]);
  return res.rows[0] || null;
}

function classifyDeliveryItemKind(unitOrCategory = '', name = '') {
  const txt = `${unitOrCategory} ${name}`.toLowerCase();
  if (txt.includes('casier')) return 'casiers';
  if (txt.includes('boisson') || txt.includes('bouteille') || txt.includes('bière') || txt.includes('biere') || txt.includes('jus') || txt.includes('soda') || txt.includes('youki') || txt.includes('eau')) {
    return 'boissons';
  }
  return 'autre';
}

/* ============================================================================================
   5A. ADMINISTRATION PDG DES FOURNISSEURS (/api/admin/suppliers*)
   ============================================================================================ */

router.get('/api/admin/suppliers', requirePlatformAccess('suppliers.view'), async (_req, res) => {
  const [supRes, venuesRes, linksRes] = await Promise.all([
    query(
      `SELECT sp.*, u.username, u.status AS user_status, u.last_login_at
       FROM supplier_profiles sp
       LEFT JOIN users u ON u.id::text = sp.user_id::text
       ORDER BY sp.created_at DESC`
    ),
    query(`SELECT id, name, city, status FROM venues ORDER BY name ASC`),
    query(
      `SELECT svl.*, v.name AS venue_name, v.city
       FROM supplier_venue_links svl
       JOIN venues v ON v.id::text = svl.venue_id::text
       WHERE svl.status = 'active'`
    ),
  ]);

  const linksMap = new Map();
  for (const l of linksRes.rows) {
    if (!linksMap.has(l.supplier_id)) linksMap.set(l.supplier_id, []);
    linksMap.get(l.supplier_id).push({
      venueId: l.venue_id,
      venueName: l.venue_name,
      city: l.city,
      shareRemainingStock: Boolean(l.share_remaining_stock),
    });
  }

  const suppliers = supRes.rows.map((s) => ({
    ...s,
    linkedVenues: linksMap.get(s.id) || [],
  }));

  res.json({ data: { suppliers, venues: venuesRes.rows } });
});

router.post('/api/admin/suppliers', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  try {
    const companyName = String(req.body?.companyName || '').trim();
    const contactName = String(req.body?.contactName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const whatsapp = String(req.body?.whatsapp || phone).trim();
    const email = String(req.body?.email || '').trim() || null;
    const address = String(req.body?.address || '').trim() || null;
    const city = String(req.body?.city || '').trim() || null;
    const commercialInfo = String(req.body?.commercialInfo || '').trim() || null;
    const categories = Array.isArray(req.body?.productCategories) && req.body.productCategories.length
      ? req.body.productCategories.map((c) => String(c).trim()).filter(Boolean)
      : ['Boissons', 'Casiers'];
    const venueIds = Array.isArray(req.body?.venueIds) ? req.body.venueIds.map(String) : [];

    if (companyName.length < 2) return res.status(400).json({ error: 'Indiquez le nom de l’entreprise fournisseur.', code: 'COMPANY_REQUIRED' });
    if (contactName.length < 2) return res.status(400).json({ error: 'Indiquez le nom du responsable.', code: 'CONTACT_REQUIRED' });
    if (phone.replace(/[^0-9]/g, '').length < 8) return res.status(400).json({ error: 'Numéro de téléphone invalide.', code: 'PHONE_INVALID' });

    const providedPass = String(req.body?.password || '').trim();
    const initialPassword = providedPass || generateTemporaryPassword();
    if (providedPass) {
      const check = validatePasswordStrength(providedPass);
      if (!check.ok) return res.status(400).json({ error: check.error, code: check.code });
    }

    const slug = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 16) || 'fournisseur';
    const username = String(req.body?.username || `${slug}.${crypto.randomInt(100, 999)}`).trim().toLowerCase();
    const passHash = await hashPassword(initialPassword);

    const created = await withTransaction(async (client) => {
      const clash = await client.query(`SELECT 1 FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1`, [username]);
      if (clash.rows.length) {
        const e = new Error('Cet identifiant est déjà utilisé.'); e.status = 409; throw e;
      }

      const userId = `usr-sup-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const supId = `sup-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

      await client.query(
        `INSERT INTO users (id, username, email, phone, whatsapp, display_name, password_hash, role, status, must_change_password)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'supplier', 'active', $8)`,
        [userId, username, email, phone, whatsapp, `${contactName} (${companyName})`, passHash, !providedPass]
      );

      const insSup = await client.query(
        `INSERT INTO supplier_profiles (
           id, user_id, company_name, contact_name, phone, whatsapp, email,
           address, city, product_categories, commercial_info, status, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, 'active', $12)
         RETURNING *`,
        [
          supId, userId, companyName, contactName, phone, whatsapp, email,
          address, city, JSON.stringify(categories), commercialInfo, String(req.user.id),
        ]
      );

      for (const vid of venueIds) {
        await client.query(
          `INSERT INTO supplier_venue_links (supplier_id, venue_id, share_remaining_stock, status, linked_by)
           VALUES ($1, $2, FALSE, 'active', $3)
           ON CONFLICT (supplier_id, venue_id) DO UPDATE SET status = 'active'`,
          [supId, vid, String(req.user.id)]
        );
      }

      await logAudit({
        client,
        actor: req.user,
        action: 'supplier.create',
        entityType: 'supplier',
        entityId: supId,
        summary: `Compte Fournisseur créé : ${companyName} (${username}) par ${req.user.display_name}`,
      });

      return {
        supplier: insSup.rows[0],
        username,
        initialPassword,
      };
    });

    return res.status(201).json({ data: { ...created, id: created.supplier.id } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: 'SUPPLIER_CREATE_ERROR' });
  }
});

router.patch('/api/admin/suppliers/:id', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  try {
    const supRes = await query(`SELECT * FROM supplier_profiles WHERE id = $1 LIMIT 1`, [req.params.id]);
    const s = supRes.rows[0];
    if (!s) return res.status(404).json({ error: 'Fournisseur introuvable.', code: 'NOT_FOUND' });

    const companyName = req.body?.companyName !== undefined ? String(req.body.companyName).trim() : s.company_name;
    const contactName = req.body?.contactName !== undefined ? String(req.body.contactName).trim() : s.contact_name;
    const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : s.phone;
    const whatsapp = req.body?.whatsapp !== undefined ? String(req.body.whatsapp).trim() : s.whatsapp;
    const email = req.body?.email !== undefined ? (String(req.body.email).trim() || null) : s.email;
    const address = req.body?.address !== undefined ? String(req.body.address).trim() : s.address;
    const city = req.body?.city !== undefined ? String(req.body.city).trim() : s.city;
    const commercialInfo = req.body?.commercialInfo !== undefined ? String(req.body.commercialInfo).trim() : s.commercial_info;
    const categories = Array.isArray(req.body?.productCategories) ? req.body.productCategories : s.product_categories;

    const up = await query(
      `UPDATE supplier_profiles
       SET company_name = $1, contact_name = $2, phone = $3, whatsapp = $4, email = $5,
           address = $6, city = $7, product_categories = $8::jsonb, commercial_info = $9, updated_at = NOW()
       WHERE id = $10 RETURNING *`,
      [companyName, contactName, phone, whatsapp, email, address, city, JSON.stringify(categories), commercialInfo, s.id]
    );

    if (s.user_id) {
      await query(
        `UPDATE users SET display_name = $1, phone = $2, whatsapp = $3, email = $4, updated_at = NOW() WHERE id = $5`,
        [`${contactName} (${companyName})`, phone, whatsapp, email, s.user_id]
      );
    }

    await logAudit({
      actor: req.user,
      action: 'supplier.update',
      entityType: 'supplier',
      entityId: s.id,
      summary: `Fiche fournisseur mise à jour : ${companyName}`,
    });

    return res.json({ data: { supplier: up.rows[0] } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'SUPPLIER_UPDATE_ERROR' });
  }
});

router.post('/api/admin/suppliers/:id/status', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  const status = ['active', 'suspended', 'pending'].includes(req.body?.status) ? req.body.status : 'active';
  const reason = String(req.body?.reason || req.body?.motif || '').trim() || null;

  const supRes = await query(
    `UPDATE supplier_profiles SET status = $1, status_reason = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
    [status, reason, req.params.id]
  );
  const sup = supRes.rows[0];
  if (!sup) return res.status(404).json({ error: 'Fournisseur introuvable.', code: 'NOT_FOUND' });

  if (sup.user_id) {
    await query(
      `UPDATE users SET status = $1, status_reason = $2, updated_at = NOW() WHERE id = $3`,
      [status, reason, sup.user_id]
    );
    if (status === 'suspended') {
      await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [sup.user_id]);
    }
  }

  await logAudit({
    actor: req.user,
    action: `supplier.status_${status}`,
    entityType: 'supplier',
    entityId: sup.id,
    summary: `Statut du fournisseur ${sup.company_name} passé à « ${status} » par ${req.user.display_name}`,
  });

  return res.json({ data: { supplier: sup } });
});

router.post('/api/admin/suppliers/:id/reset-access', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  const supRes = await query(`SELECT * FROM supplier_profiles WHERE id = $1 LIMIT 1`, [req.params.id]);
  const sup = supRes.rows[0];
  if (!sup || !sup.user_id) return res.status(404).json({ error: 'Compte fournisseur introuvable.', code: 'NOT_FOUND' });

  const tempPassword = generateTemporaryPassword();
  const hash = await hashPassword(tempPassword);
  await query(
    `UPDATE users SET password_hash = $1, must_change_password = TRUE, failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
     WHERE id = $2`,
    [hash, sup.user_id]
  );
  await query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [sup.user_id]);

  await logAudit({
    actor: req.user,
    action: 'supplier.reset_access',
    entityType: 'supplier',
    entityId: sup.id,
    summary: `Accès réinitialisé pour le fournisseur ${sup.company_name}`,
  });

  return res.json({ data: { temporaryPassword: tempPassword } });
});

router.post('/api/admin/suppliers/:id/venues', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  const venueIds = Array.isArray(req.body?.venueIds)
    ? req.body.venueIds.map(String)
    : (req.body?.venueId ? [String(req.body.venueId)] : []);

  for (const vid of venueIds) {
    await query(
      `INSERT INTO supplier_venue_links (supplier_id, venue_id, status, linked_by)
       VALUES ($1, $2, 'active', $3)
       ON CONFLICT (supplier_id, venue_id) DO UPDATE SET status = 'active', updated_at = NOW()`,
      [req.params.id, vid, String(req.user.id)]
    );
  }
  await logAudit({
    actor: req.user,
    action: 'supplier.link_venues',
    entityType: 'supplier',
    entityId: req.params.id,
    summary: `Association du fournisseur ${req.params.id} à ${venueIds.length} établissement(s)`,
  });
  return res.json({ data: { linked: venueIds.length } });
});

router.put('/api/admin/suppliers/:id/venues', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  if (!Array.isArray(req.body?.venueIds)) return res.status(400).json({ error: 'Liste des établissements requise.' });
  const ids = [...new Set(req.body.venueIds.map(String))];
  try {
    await withTransaction(async (client) => {
      const supplier = await client.query(`SELECT id FROM supplier_profiles WHERE id = $1`, [req.params.id]);
      if (!supplier.rows.length) { const e = new Error('Fournisseur introuvable.'); e.status = 404; throw e; }
      const venues = await client.query(`SELECT id FROM venues WHERE id = ANY($1::text[])`, [ids]);
      if (venues.rows.length !== ids.length) { const e = new Error('Établissement introuvable.'); e.status = 400; throw e; }
      await client.query(`UPDATE supplier_venue_links SET status = 'inactive', share_remaining_stock = FALSE, updated_at = NOW() WHERE supplier_id = $1 AND NOT (venue_id = ANY($2::text[]))`, [req.params.id, ids]);
      for (const id of ids) await client.query(`INSERT INTO supplier_venue_links (supplier_id, venue_id, status, linked_by) VALUES ($1,$2,'active',$3) ON CONFLICT (supplier_id, venue_id) DO UPDATE SET status = 'active', updated_at = NOW()`, [req.params.id, id, String(req.user.id)]);
      await logAudit({ client, actor: req.user, action: 'supplier.link_venues', entityType: 'supplier', entityId: req.params.id, summary: `Associations fournisseur mises à jour (${ids.length})` });
    });
    res.json({data: {linked: ids.length}});
  } catch (err) { res.status(err.status || 500).json({error: err.message}); }
});

router.delete('/api/admin/suppliers/:id/venues/:venueId', requirePlatformAccess('suppliers.manage'), async (req, res) => {
  await query(
    `UPDATE supplier_venue_links SET status = 'inactive', updated_at = NOW() WHERE supplier_id = $1 AND venue_id = $2`,
    [req.params.id, req.params.venueId]
  );
  return res.json({ data: { ok: true } });
});

router.get('/api/admin/suppliers/:id/activity', requirePlatformAccess('suppliers.view'), async (req, res) => {
  const [deliveries, bids, logs] = await Promise.all([
    query(`SELECT * FROM supply_deliveries WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 50`, [req.params.id]),
    query(
      `SELECT b.*, t.title AS tender_title, t.venue_name
       FROM supply_tender_bids b
       JOIN supply_tenders t ON t.id = b.tender_id
       WHERE b.supplier_id = $1 ORDER BY b.created_at DESC LIMIT 50`,
      [req.params.id]
    ),
    query(`SELECT * FROM audit_logs WHERE entity_id = $1 ORDER BY occurred_at DESC LIMIT 50`, [req.params.id]),
  ]);
  res.json({ data: { deliveries: deliveries.rows, bids: bids.rows, logs: logs.rows } });
});

/* ============================================================================================
   5C & 5E. ESPACE MARCHAND : « MON FOURNISSEUR », OFFRES PUBLIQUES & RÉCEPTIONS
   ============================================================================================ */

router.get('/api/venues/:venueId/mon-fournisseur', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }

    const [linksRes, tendersRes, deliveriesRes, prodsRes] = await Promise.all([
      query(
        `SELECT sp.*, svl.share_remaining_stock, svl.created_at AS linked_at,
                u.id AS supplier_user_id
         FROM supplier_venue_links svl
         JOIN supplier_profiles sp ON sp.id = svl.supplier_id
         LEFT JOIN users u ON u.id::text = sp.user_id::text
         WHERE svl.venue_id = $1 AND svl.status = 'active' AND sp.status = 'active'
         ORDER BY sp.company_name ASC`,
        [String(venueId)]
      ),
      query(
        `SELECT * FROM supply_tenders WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [String(venueId)]
      ),
      query(
        `SELECT * FROM supply_deliveries WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [String(venueId)]
      ),
      query(
        `SELECT id, name, unit_label, reserve_quantity, stock_quantity
         FROM products WHERE venue_id = $1 AND archived_at IS NULL ORDER BY name ASC`,
        [String(venueId)]
      ),
    ]);

    const tenderIds = tendersRes.rows.map((t) => t.id);
    const bidsMap = new Map();
    if (tenderIds.length) {
      const bRes = await query(
        `SELECT * FROM supply_tender_bids WHERE tender_id = ANY($1::text[]) ORDER BY created_at ASC`,
        [tenderIds]
      );
      for (const b of bRes.rows) {
        if (!bidsMap.has(b.tender_id)) bidsMap.set(b.tender_id, []);
        bidsMap.get(b.tender_id).push(b);
      }
    }

    const offres = tendersRes.rows.map((t) => ({
      ...t,
      status_label: TENDER_STATUS_LABELS[t.status] || t.status,
      reponses: bidsMap.get(t.id) || [],
    }));

    return res.json({
      data: {
        fournisseurs: linksRes.rows,
        offres,
        suppliers: linksRes.rows,
        tenders: offres.map(t => ({ ...t, status: STATUS_FR[t.status] || t.status, bids: t.reponses })),
        deliveries: deliveriesRes.rows,
        livraisons: deliveriesRes.rows,
        produits: prodsRes.rows,
        statutsOffres: TENDER_STATUS_LABELS,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'MON_FOURNISSEUR_ERROR' });
  }
});

// Autoriser ou révoquer la consultation des quantités restantes par un fournisseur associé
router.patch(['/api/venues/:venueId/mon-fournisseur/links/:supplierId', '/api/venues/:venueId/mon-fournisseur/:supplierId/settings'], requireAuth, async (req, res) => {
  const { venueId, supplierId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  if (!req.peut?.monFournisseur && !req.user.is_platform_admin) {
    return res.status(403).json({ error: 'Permission insuffisante.', code: 'FORBIDDEN' });
  }
  const share = Boolean(req.body?.shareRemainingStock ?? req.body?.shareStock);
  await query(
    `UPDATE supplier_venue_links SET share_remaining_stock = $1, updated_at = NOW()
     WHERE supplier_id = $2 AND venue_id = $3`,
    [share, supplierId, String(venueId)]
  );
  await logAudit({
    venueId,
    actor: req.user,
    action: 'supplier.toggle_stock_sharing',
    entityType: 'supplier',
    entityId: supplierId,
    summary: `Partage des stocks restants ${share ? 'accordé' : 'retiré'} au fournisseur ${supplierId}`,
  });
  return res.json({ data: { shareRemainingStock: share } });
});

// Créer ou publier une Offre Publique d'Approvisionnement (Point 5E)
router.post('/api/venues/:venueId/mon-fournisseur/tenders', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.monFournisseur && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour publier une offre.', code: 'FORBIDDEN' });
    }

    const vRes = await query(`SELECT id, name, city FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]);
    const venue = vRes.rows[0];
    if (!venue) return res.status(404).json({ error: 'Établissement introuvable.', code: 'NOT_FOUND' });

    const title = String(req.body?.title || '').trim();
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const qualitySpecs = String(req.body?.qualitySpecs || '').trim() || null;
    const desiredPriceXof = req.body?.desiredPriceXof ? Math.round(Number(req.body.desiredPriceXof)) : null;
    const deliveryLocation = String(req.body?.deliveryLocation || venue.city || 'Bouaké').trim();
    const desiredDeliveryDate = req.body?.desiredDeliveryDate ? String(req.body.desiredDeliveryDate).slice(0, 10) : null;
    const responseDeadline = req.body?.responseDeadline ? String(req.body.responseDeadline).slice(0, 10) : null;
    const specialConditions = String(req.body?.specialConditions || '').trim() || null;
    const visibility = ['linked_suppliers', 'linked'].includes(req.body?.visibility) ? 'linked_suppliers' : 'public';
    const initialStatus = ['draft', 'Brouillon'].includes(req.body?.status) ? 'draft' : 'published';

    if (title.length < 4) return res.status(400).json({ error: 'Indiquez un titre clair pour votre besoin.', code: 'TITLE_REQUIRED' });
    if (!items.length) return res.status(400).json({ error: 'Ajoutez au moins un produit recherché et sa quantité.', code: 'ITEMS_REQUIRED' });

    const normalizedItems = items.map((it) => ({
      productId: it.productId ? String(it.productId) : null,
      productName: String(it.productName || it.name || it.label || '').trim(),
      quantity: Math.max(1, Math.floor(Number(it.quantity || 1))),
      unitLabel: String(it.unitLabel || 'casier').trim() || 'unité',
      categoryKind: classifyDeliveryItemKind(it.unitLabel || '', it.productName || ''),
    })).filter((it) => it.productName);

    if (!normalizedItems.length) {
      return res.status(400).json({ error: 'Désignez les produits recherchés.', code: 'ITEMS_REQUIRED' });
    }

    const id = `tnd-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ref = `OFF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const ins = await query(
      `INSERT INTO supply_tenders (
         id, tender_ref, venue_id, venue_name, title, items_json,
         quality_specs, desired_price_xof, delivery_location,
         desired_delivery_date, response_deadline, special_conditions,
         visibility, status, created_by_user_id, created_by_name
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING *`,
      [
        id, ref, String(venueId), venue.name, title, JSON.stringify(normalizedItems),
        qualitySpecs, desiredPriceXof, deliveryLocation,
        desiredDeliveryDate, responseDeadline, specialConditions,
        visibility, initialStatus, String(req.user.id), req.user.display_name,
      ]
    );

    await logAudit({
      venueId,
      actor: req.user,
      action: `tender.${initialStatus}`,
      entityType: 'supply_tender',
      entityId: id,
      summary: `Offre d’approvisionnement ${ref} (${TENDER_STATUS_LABELS[initialStatus]}) : ${title}`,
    });

    return res.status(201).json({
      data: {
        id: ins.rows[0].id,
        tender: { ...ins.rows[0], status_label: TENDER_STATUS_LABELS[initialStatus] },
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'TENDER_CREATE_ERROR' });
  }
});

// Changer le statut d'une offre (publier un brouillon, clôturer, annuler)
router.all('/api/venues/:venueId/mon-fournisseur/tenders/:tenderId/status', requireAuth, async (req, res) => {
  if (!['PATCH', 'POST'].includes(req.method)) return res.sendStatus(405);
  const { venueId, tenderId } = req.params;
  if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  if (!req.peut?.monFournisseur && !req.user.is_platform_admin) return res.status(403).json({error:'Permission insuffisante.'});
  const nextStatus = STATUS_EN[req.body?.status] || String(req.body?.status || '').trim();
  if (!['published', 'closed', 'cancelled'].includes(nextStatus)) {
    return res.status(400).json({ error: 'Transition de statut non autorisée.', code: 'INVALID_STATUS' });
  }
  const up = await query(
    `UPDATE supply_tenders SET status = $1, updated_at = NOW() WHERE id = $2 AND venue_id = $3 RETURNING *`,
    [nextStatus, tenderId, String(venueId)]
  );
  if (!up.rows.length) return res.status(404).json({ error: 'Offre introuvable.', code: 'NOT_FOUND' });
  return res.json({ data: { tender: { ...up.rows[0], status_label: TENDER_STATUS_LABELS[nextStatus] } } });
});

// Accepter une proposition fournisseur → Offre retenue + Commande d'approvisionnement en suivi de livraison (sans modifier les stocks !)
router.post(['/api/venues/:venueId/mon-fournisseur/tenders/:tenderId/award', '/api/venues/:venueId/mon-fournisseur/tenders/:tenderId/bids/:bidId/select'], requireAuth, async (req, res) => {
  try {
    const { venueId, tenderId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.monFournisseur && !req.user.is_platform_admin) return res.status(403).json({error:'Permission insuffisante.'});
    const bidId = String(req.params.bidId || req.body?.bidId || '').trim();
    if (!bidId) return res.status(400).json({ error: 'Sélectionnez une proposition fournisseur.', code: 'BID_REQUIRED' });

    const out = await withTransaction(async (client) => {
      const tRes = await client.query(
        `SELECT * FROM supply_tenders WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
        [tenderId, String(venueId)]
      );
      const tender = tRes.rows[0];
      if (!tender) { const e = new Error('Offre introuvable.'); e.status = 404; throw e; }
      if (['awarded', 'in_delivery', 'delivered', 'closed', 'cancelled'].includes(tender.status)) {
        const e = new Error('Une proposition a déjà été retenue ou l’offre est clôturée.'); e.status = 409; throw e;
      }

      const bRes = await client.query(
        `SELECT * FROM supply_tender_bids WHERE id = $1 AND tender_id = $2 FOR UPDATE`,
        [bidId, tender.id]
      );
      const bid = bRes.rows[0];
      if (!bid) { const e = new Error('Proposition introuvable.'); e.status = 404; throw e; }

      await client.query(`UPDATE supply_tender_bids SET status = 'accepted' WHERE id = $1`, [bid.id]);
      await client.query(`UPDATE supply_tender_bids SET status = 'rejected' WHERE tender_id = $1 AND id <> $2`, [tender.id, bid.id]);

      // Associer automatiquement le fournisseur retenu à l'établissement s'il ne l'était pas encore
      await client.query(
        `INSERT INTO supplier_venue_links (supplier_id, venue_id, share_remaining_stock, status, linked_by)
         VALUES ($1, $2, FALSE, 'active', $3)
         ON CONFLICT (supplier_id, venue_id) DO UPDATE SET status = 'active'`,
        [bid.supplier_id, String(venueId), String(req.user.id)]
      );

      // Créer la commande d'approvisionnement avec suivi de livraison (in_delivery)
      const deliveryId = `dlv-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const deliveryRef = `LIV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const deliveryItems = Array.isArray(bid.proposed_items_json) && bid.proposed_items_json.length
        ? bid.proposed_items_json
        : tender.items_json;

      const insDel = await client.query(
        `INSERT INTO supply_deliveries (
           id, delivery_ref, venue_id, venue_name, supplier_id, supplier_company_name,
           tender_id, bid_id, items_json, total_amount_xof, status, notes
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, 'in_delivery', $11)
         RETURNING *`,
        [
          deliveryId,
          deliveryRef,
          String(venueId),
          tender.venue_name,
          bid.supplier_id,
          bid.supplier_company_name,
          tender.id,
          bid.id,
          JSON.stringify(deliveryItems),
          Number(bid.proposed_total_xof || 0),
          `Commande d’approvisionnement issue de l’offre ${tender.tender_ref} — Délai annoncé : ${bid.delivery_lead_time}`,
        ]
      );

      const upTender = await client.query(
        `UPDATE supply_tenders
         SET status = 'in_delivery',
             selected_bid_id = $1,
             selected_supplier_id = $2,
             updated_at = NOW()
         WHERE id = $3 RETURNING *`,
        [bid.id, bid.supplier_id, tender.id]
      );

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'tender.award',
        entityType: 'supply_tender',
        entityId: tender.id,
        summary: `Proposition de ${bid.supplier_company_name} retenue sur ${tender.tender_ref} → Livraison ${deliveryRef} créée (aucune modification de stock avant réception)`,
      });

      return { tender: upTender.rows[0], delivery: insDel.rows[0], supplierId: bid.supplier_id };
    });

    return res.json({ data: { ...out, deliveryId: out.delivery.id } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: 'TENDER_AWARD_ERROR' });
  }
});

// Validation par le Marchand d'une réception fournisseur → Augmentation atomique de la Réserve + Historique Fournisseur (Point 5C)
router.post('/api/venues/:venueId/mon-fournisseur/deliveries/:deliveryId/confirm', requireAuth, async (req, res) => {
  try {
    const { venueId, deliveryId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.ajusterStock && !req.peut?.monFournisseur && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour valider une réception.', code: 'FORBIDDEN' });
    }

    const result = await withTransaction(async (client) => {
      const dRes = await client.query(
        `SELECT * FROM supply_deliveries WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
        [deliveryId, String(venueId)]
      );
      const delivery = dRes.rows[0];
      if (!delivery) { const e = new Error('Livraison introuvable.'); e.status = 404; throw e; }
      if (delivery.status === 'delivered') {
        const e = new Error('Cette livraison a déjà été réceptionnée et ajoutée en réserve.');
        e.status = 409; e.code = 'ALREADY_CONFIRMED'; throw e;
      }
      if (delivery.status === 'cancelled') {
        const e = new Error('Cette livraison est annulée.'); e.status = 409; throw e;
      }

      let items = Array.isArray(delivery.items_json) ? delivery.items_json : [];
      if (req.body?.receivedItems !== undefined) {
        if (!Array.isArray(req.body.receivedItems) || !req.body.receivedItems.length || req.body.receivedItems.length !== items.length) { const e = new Error('Articles reçus invalides.'); e.status = 400; throw e; }
        items = items.map((original, i) => {
          const received = req.body.receivedItems[i];
          const qty = Number(received.quantity);
          if ((original.productId && String(received.productId || '') !== String(original.productId)) || (!original.productId && String(received.label || received.productName || '').trim().toLowerCase() !== String(original.productName || '').trim().toLowerCase()) || !Number.isSafeInteger(qty) || qty <= 0 || qty > 1000000) { const e = new Error('Article ou quantité reçue invalide.'); e.status = 400; throw e; }
          return { ...original, productId: original.productId || received.productId || null, quantity: qty, unitLabel: String(received.unitLabel || original.unitLabel), categoryKind: original.categoryKind };
        });
      }
      const updatedProducts = [];

      for (const line of items) {
        const qty = Math.max(1, Math.floor(Number(line.quantity || 0)));
        const unitLabel = String(line.unitLabel || line.unit_label || 'bouteille').trim();
        const unitPrice = Math.max(0, Math.round(Number(line.unitPriceXof ?? line.unit_price_xof ?? 0)));
        let prod = null;

        if (line.productId || line.product_id) {
          const pRes = await client.query(
            `SELECT * FROM products WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
            [String(line.productId || line.product_id), String(venueId)]
          );
          prod = pRes.rows[0];
          if (!prod || (line.productName && prod.name.toLowerCase() !== line.productName.toLowerCase())) { const e = new Error('Produit reçu invalide.'); e.status = 400; throw e; }
        }
        if (!prod && (line.productName || line.product_name)) {
          const byName = await client.query(
            `SELECT * FROM products WHERE venue_id = $1 AND LOWER(name) = LOWER($2) AND archived_at IS NULL FOR UPDATE LIMIT 1`,
            [String(venueId), String(line.productName || line.product_name).trim()]
          );
          prod = byName.rows[0];
        }
        if (!prod) {
          const newPid = `prd-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
          const pName = String(line.productName || line.product_name || 'Article Livré').trim();
          const insP = await client.query(
            `INSERT INTO products (id, venue_id, name, price_xof, is_available, track_stock, stock_quantity, reserve_quantity, unit_label)
             VALUES ($1, $2, $3, $4, TRUE, TRUE, 0, 0, $5) RETURNING *`,
            [newPid, String(venueId), pName, unitPrice || 1000, unitLabel]
          );
          prod = insP.rows[0];
        }

        const reserveBefore = Number(prod.reserve_quantity || 0);
        const reserveAfter = reserveBefore + qty;
        const salesBefore = Number(prod.stock_quantity || 0);

        await client.query(
          `UPDATE products SET reserve_quantity = $1, track_stock = TRUE, updated_at = NOW() WHERE id = $2`,
          [reserveAfter, prod.id]
        );

        await client.query(
          `INSERT INTO stock_ledger_v2 (
             id, venue_id, product_id, product_name, movement_type,
             delta_reserve, reserve_before, reserve_after,
             delta_sales, sales_before, sales_after,
             reference_type, reference_id, reason, actor_user_id, actor_name
           )
           VALUES ($1, $2, $3, $4, 'delivery_to_reserve', $5, $6, $7, 0, $8, $8, 'delivery', $9, $10, $11, $12)`,
          [
            `slg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            String(venueId),
            prod.id,
            prod.name,
            qty,
            reserveBefore,
            reserveAfter,
            salesBefore,
            delivery.delivery_ref,
            `Réception fournisseur validée (${delivery.supplier_company_name})`,
            String(req.user.id),
            req.user.display_name,
          ]
        );

        // Enregistrer également l'achat et sa dépense reliée si le montant est renseigné
        const lineTotal = unitPrice * qty;
        const purchaseId = `ach-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        const purchaseRef = `ACH-${delivery.delivery_ref}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const kind = classifyDeliveryItemKind(unitLabel, prod.name);

        await client.query(
          `INSERT INTO stock_purchases (
             id, purchase_ref, venue_id, supplier_id, supplier_name,
             product_id, product_name, merchandise_kind, quantity, unit_label,
             unit_price_xof, total_amount_xof, actor_user_id, actor_name, note
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            purchaseId, purchaseRef, String(venueId), delivery.supplier_id, delivery.supplier_company_name,
            prod.id, prod.name, kind, qty, unitLabel, unitPrice, lineTotal,
            String(req.user.id), req.user.display_name, `Livraison confirmée ${delivery.delivery_ref}`,
          ]
        );

        if (lineTotal > 0) {
          await client.query(
            `INSERT INTO venue_expenses (
               id, expense_ref, venue_id, category, amount_xof, motif,
               beneficiary_or_supplier, supplier_id, linked_purchase_id, actor_user_id, actor_name
             )
             VALUES ($1, $2, $3, 'achat_boissons', $4, $5, $6, $7, $8, $9, $10)`,
            [
              `dep-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
              `DEP-${delivery.delivery_ref}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
              String(venueId),
              lineTotal,
              `Livraison fournisseur ${delivery.delivery_ref} (${qty} ${unitLabel} × ${prod.name})`,
              delivery.supplier_company_name,
              delivery.supplier_id,
              purchaseId,
              String(req.user.id),
              req.user.display_name,
            ]
          );
        }

        updatedProducts.push({ id: prod.id, name: prod.name, reserveBefore, reserveAfter });
      }

      const upDel = await client.query(
        `UPDATE supply_deliveries
         SET status = 'delivered',
             items_json = $4::jsonb,
             confirmed_at = NOW(),
             confirmed_by_user_id = $1,
             confirmed_by_name = $2
         WHERE id = $3 RETURNING *`,
        [String(req.user.id), req.user.display_name, delivery.id, JSON.stringify(items)]
      );

      if (delivery.tender_id) {
        await client.query(
          `UPDATE supply_tenders SET status = 'delivered', updated_at = NOW() WHERE id = $1`,
          [delivery.tender_id]
        );
      }

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'delivery.confirm',
        entityType: 'supply_delivery',
        entityId: delivery.id,
        summary: `Réception de la livraison ${delivery.delivery_ref} (${delivery.supplier_company_name}) validée par ${req.user.display_name}`,
      });

      const supUserRes = await client.query(
        `SELECT user_id FROM supplier_profiles WHERE id = $1 LIMIT 1`,
        [delivery.supplier_id]
      );

      return {
        delivery: upDel.rows[0],
        updatedProducts,
        supplierUserId: supUserRes.rows[0]?.user_id || null,
      };
    });

    if (result.supplierUserId) {
      broadcastUserMessageEvent(result.supplierUserId, 'livraison_confirmee', {
        deliveryId: result.delivery.id,
        deliveryRef: result.delivery.delivery_ref,
        venueName: result.delivery.venue_name,
        confirmedAt: result.delivery.confirmed_at,
      });
    }

    return res.json({ data: result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: 'DELIVERY_CONFIRM_ERROR' });
  }
});

/* ============================================================================================
   5B. ESPACE FOURNISSEUR STRICTEMENT ISOLÉ (/api/supplier/*)
   ============================================================================================ */

router.get('/api/supplier/dashboard', requireSupplier, async (req, res) => {
  try {
    const profile = await getSupplierProfileForUser(req.user.id);
    if (!profile) {
      return res.status(404).json({ error: 'Profil fournisseur introuvable.', code: 'PROFILE_NOT_FOUND' });
    }

    const [linksRes, deliveriesRes, bidsRes, tendersRes, unreadMessages] = await Promise.all([
      query(
        `SELECT svl.venue_id, svl.share_remaining_stock, v.name AS venue_name, v.city, v.phone
         FROM supplier_venue_links svl
         JOIN venues v ON v.id::text = svl.venue_id::text
         WHERE svl.supplier_id = $1 AND svl.status = 'active' AND v.status = 'active'
         ORDER BY v.name ASC`,
        [profile.id]
      ),
      query(
        `SELECT * FROM supply_deliveries WHERE supplier_id = $1 ORDER BY created_at DESC LIMIT 150`,
        [profile.id]
      ),
      query(
        `SELECT * FROM supply_tender_bids WHERE supplier_id = $1 ORDER BY created_at DESC`,
        [profile.id]
      ),
      query(
        `SELECT t.*
         FROM supply_tenders t
         WHERE t.status IN ('published', 'responses_received', 'awarded', 'in_delivery', 'delivered')
           AND (
             t.visibility = 'public'
             OR EXISTS (
               SELECT 1 FROM supplier_venue_links svl
               WHERE svl.supplier_id = $1 AND svl.venue_id = t.venue_id AND svl.status = 'active'
             )
           )
         ORDER BY t.created_at DESC LIMIT 100`,
        [profile.id]
      ),
      getUnreadMessagesCount(req.user.id),
    ]);

    // Calcul exact des quantités livrées (boissons, casiers, autres marchandises) sur livraisons confirmées
    let boissonsDelivered = 0;
    let casiersDelivered = 0;
    let autresDelivered = 0;
    let deliveriesInProgress = 0;
    let deliveriesCompleted = 0;

    for (const d of deliveriesRes.rows) {
      if (d.status === 'in_delivery') deliveriesInProgress += 1;
      if (d.status === 'delivered') {
        deliveriesCompleted += 1;
        const items = Array.isArray(d.items_json) ? d.items_json : [];
        for (const it of items) {
          const qty = Number(it.quantity || 0);
          const kind = it.categoryKind || classifyDeliveryItemKind(it.unitLabel || it.unit_label, it.productName || it.product_name);
          if (kind === 'casiers') casiersDelivered += qty;
          else if (kind === 'boissons') boissonsDelivered += qty;
          else autresDelivered += qty;
        }
      }
    }

    // Quantités restantes chez les établissements UNIQUEMENT si share_remaining_stock === TRUE (Point 5B & 5C)
    const sharedVenueIds = linksRes.rows.filter((l) => l.share_remaining_stock).map((l) => String(l.venue_id));
    const sharedStocksMap = new Map();
    if (sharedVenueIds.length) {
      const stRes = await query(
        `SELECT venue_id, id AS product_id, name, unit_label,
                (COALESCE(reserve_quantity, 0) + COALESCE(stock_quantity, 0))::int AS remaining_total,
                COALESCE(reserve_quantity, 0)::int AS reserve_quantity,
                COALESCE(stock_quantity, 0)::int AS sales_quantity
         FROM products
         WHERE venue_id = ANY($1::text[]) AND track_stock = TRUE AND archived_at IS NULL
         ORDER BY name ASC`,
        [sharedVenueIds]
      );
      for (const row of stRes.rows) {
        if (!sharedStocksMap.has(row.venue_id)) sharedStocksMap.set(row.venue_id, []);
        sharedStocksMap.get(row.venue_id).push({
          productId: row.product_id,
          name: row.name,
          unitLabel: row.unit_label,
          remainingTotal: row.remaining_total,
        });
      }
    }

    const myBidsByTender = new Map(bidsRes.rows.map((b) => [b.tender_id, b]));
    const offres = tendersRes.rows.map((t) => ({
      ...t,
      status_label: TENDER_STATUS_LABELS[t.status] || t.status,
      maReponse: myBidsByTender.get(t.id) || null,
    }));

    const venues = linksRes.rows.map((l) => ({
      venueId: l.venue_id,
      venueName: l.venue_name,
      city: l.city,
      phone: l.phone,
      shareRemainingStock: Boolean(l.share_remaining_stock),
      sharedStocks: l.share_remaining_stock ? (sharedStocksMap.get(l.venue_id) || []) : null,
    }));

    return res.json({
      data: {
        profile,
        kpis: {
          boissonsDelivered,
          casiersDelivered,
          autresDelivered,
          deliveriesInProgress,
          deliveriesCompleted,
          deliveredCount: deliveriesCompleted,
          deliveredCrates: casiersDelivered,
          linkedVenuesCount: venues.length,
          tendersReceivedCount: offres.length,
          bidsAcceptedCount: bidsRes.rows.filter((b) => b.status === 'accepted').length,
          unreadMessagesCount: unreadMessages,
        },
        venues,
        sharedVenueStocks: Object.fromEntries(venues.filter(v => v.shareRemainingStock).map(v => [v.venueId, v.sharedStocks])),
        offres,
        livraisons: deliveriesRes.rows,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'SUPPLIER_DASHBOARD_ERROR' });
  }
});

// Répondre à une offre d'approvisionnement (accepter ou contre-proposer prix / quantité / délai)
router.post('/api/supplier/tenders/:tenderId/bids', requireSupplier, async (req, res) => {
  try {
    const profile = await getSupplierProfileForUser(req.user.id);
    if (!profile || profile.status !== 'active') {
      return res.status(403).json({ error: 'Profil fournisseur non actif.', code: 'FORBIDDEN' });
    }

    const tRes = await query(`SELECT * FROM supply_tenders WHERE id = $1 LIMIT 1`, [req.params.tenderId]);
    const tender = tRes.rows[0];
    if (!tender || !['published', 'responses_received'].includes(tender.status)) {
      return res.status(409).json({ error: 'Cette offre n’accepte plus de nouvelles propositions.', code: 'TENDER_CLOSED' });
    }

    if (tender.visibility === 'linked_suppliers') {
      const link = await query(
        `SELECT 1 FROM supplier_venue_links WHERE supplier_id = $1 AND venue_id = $2 AND status = 'active' LIMIT 1`,
        [profile.id, tender.venue_id]
      );
      if (!link.rows.length) {
        return res.status(403).json({ error: 'Cette offre est réservée aux fournisseurs associés à cet établissement.', code: 'FORBIDDEN' });
      }
    }

    const responseType = req.body?.responseType === 'counter_offer' ? 'counter_offer' : 'accept';
    const proposedTotalXof = Math.max(0, Math.round(Number(req.body?.proposedTotalXof ?? req.body?.totalAmountXof ?? tender.desired_price_xof ?? 0)));
    const deliveryLeadTime = String(req.body?.deliveryLeadTime || req.body?.deliveryEta || 'Sous 24 heures').trim().slice(0, 120);
    const message = String(req.body?.message || req.body?.note || '').trim().slice(0, 800) || null;
    const proposedItems = Array.isArray(req.body?.proposedItems) && req.body.proposedItems.length
      ? req.body.proposedItems
      : tender.items_json;

    const bidId = `bid-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ins = await withTransaction(async (client) => {
      const upBid = await client.query(
        `INSERT INTO supply_tender_bids (
           id, tender_id, supplier_id, supplier_company_name,
           response_type, proposed_items_json, proposed_total_xof, delivery_lead_time, message, status
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, 'submitted')
         ON CONFLICT (tender_id, supplier_id) DO UPDATE SET
           response_type = EXCLUDED.response_type,
           proposed_items_json = EXCLUDED.proposed_items_json,
           proposed_total_xof = EXCLUDED.proposed_total_xof,
           delivery_lead_time = EXCLUDED.delivery_lead_time,
           message = EXCLUDED.message
         RETURNING *`,
        [
          bidId, tender.id, profile.id, profile.company_name,
          responseType, JSON.stringify(proposedItems), proposedTotalXof, deliveryLeadTime, message,
        ]
      );

      if (tender.status === 'published') {
        await client.query(
          `UPDATE supply_tenders SET status = 'responses_received', updated_at = NOW() WHERE id = $1`,
          [tender.id]
        );
      }

      await logAudit({
        client,
        venueId: tender.venue_id,
        actor: req.user,
        action: 'tender.bid_submit',
        entityType: 'supply_tender',
        entityId: tender.id,
        summary: `Réponse du fournisseur ${profile.company_name} sur ${tender.tender_ref} (${proposedTotalXof.toLocaleString('fr-FR')} FCFA · ${deliveryLeadTime})`,
      });

      return upBid.rows[0];
    });

    return res.status(201).json({ data: { id: ins.id, bid: ins } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'BID_SUBMIT_ERROR' });
  }
});

// Enregistrer l'expédition d'une livraison vers un établissement desservi (en attente de validation Marchand)
router.post('/api/supplier/deliveries', requireSupplier, async (req, res) => {
  try {
    const profile = await getSupplierProfileForUser(req.user.id);
    if (!profile || profile.status !== 'active') {
      return res.status(403).json({ error: 'Profil fournisseur inactif.', code: 'FORBIDDEN' });
    }

    const venueId = String(req.body?.venueId || '').trim();
    const link = await query(
      `SELECT v.id, v.name FROM supplier_venue_links svl
       JOIN venues v ON v.id::text = svl.venue_id::text
       WHERE svl.supplier_id = $1 AND svl.venue_id = $2 AND svl.status = 'active' LIMIT 1`,
      [profile.id, venueId]
    );
    if (!link.rows.length) {
      return res.status(403).json({ error: 'Vous n’êtes pas associé à cet établissement.', code: 'UNLINKED_VENUE' });
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const items = rawItems.map((it) => ({
      productId: it.productId ? String(it.productId) : null,
      productName: String(it.productName || it.name || it.label || '').trim(),
      quantity: Math.max(1, Math.floor(Number(it.quantity || 1))),
      unitLabel: String(it.unitLabel || 'bouteille').trim(),
      unitPriceXof: Math.max(0, Math.round(Number(it.unitPriceXof || 0))),
      categoryKind: classifyDeliveryItemKind(it.unitLabel || '', it.productName || ''),
    })).filter((it) => it.productName);

    if (!items.length) {
      return res.status(400).json({ error: 'Ajoutez au moins un article livré.', code: 'ITEMS_REQUIRED' });
    }

    const totalAmountXof = items.reduce((s, i) => s + (i.quantity * i.unitPriceXof), 0);
    const id = `dlv-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ref = `LIV-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const ins = await query(
      `INSERT INTO supply_deliveries (
         id, delivery_ref, venue_id, venue_name, supplier_id, supplier_company_name,
         items_json, total_amount_xof, status, delivery_note_url, invoice_url, notes
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'in_delivery', $9, $10, $11)
       RETURNING *`,
      [
        id, ref, venueId, link.rows[0].name, profile.id, profile.company_name,
        JSON.stringify(items), totalAmountXof,
        req.body?.deliveryNoteUrl || null,
        req.body?.invoiceUrl || null,
        String(req.body?.notes || '').trim().slice(0, 500) || null,
      ]
    );

    await logAudit({
      venueId,
      actor: req.user,
      action: 'delivery.dispatch',
      entityType: 'supply_delivery',
      entityId: id,
      summary: `Livraison ${ref} déclarée par ${profile.company_name} vers ${link.rows[0].name} (en attente de validation Marchand)`,
    });

    return res.status(201).json({ data: { id: ins.rows[0].id, delivery: ins.rows[0] } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'DELIVERY_DISPATCH_ERROR' });
  }
});

module.exports = router;
