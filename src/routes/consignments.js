'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const {
  generateConsignmentCode,
  hashConsignmentCode,
  normalizeConsignmentCode,
} = require('../lib/crypto-auth');
const { requireAuth, requirePlatformAccess, canAccessVenue } = require('../lib/permissions');
const { getAllSettingsMap, setSetting } = require('../lib/settings');
const { logAudit } = require('../lib/audit');

const router = express.Router();

function buildWhatsappShareUrl(phoneRaw, messageText) {
  let digits = String(phoneRaw || '').replace(/[^0-9]/g, '');
  if (digits.length === 10 && digits.startsWith('0')) {
    digits = `225${digits}`;
  }
  const encoded = encodeURIComponent(messageText);
  return digits ? `https://wa.me/${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function buildShareMessage({ venueName, kind, summaryLine, code, expiresAt, isPartialNew = false }) {
  const expText = expiresAt ? new Date(expiresAt).toLocaleDateString('fr-FR') : 'selon règlement';
  const intro = isPartialNew
    ? `Suite à votre retrait partiel chez *${venueName}*, voici votre *NOUVEAU code unique* pour votre solde restant`
    : `Bonjour, votre consignation (${kind === 'money' ? 'Monnaie' : 'Produits'}) a bien été enregistrée chez *${venueName}*`;
  return `${intro} :\n• Détail : ${summaryLine}\n• Code de Retrait : *${code}*\n• Validité : jusqu'au ${expText}\nPrésentez ce code personnellement lors du retrait. Ne le communiquez à personne.`;
}

async function checkAndRecordAttempt(venueId, scopeActorKey, succeeded) {
  const settings = await getAllSettingsMap();
  const maxAttempts = Math.max(3, Number(settings['consignments.max_attempts']) || 5);
  const lockMinutes = Math.max(1, Number(settings['consignments.lock_minutes']) || 15);
  const scopeKey = `${venueId}:${scopeActorKey}`;

  const lockRes = await query(`SELECT * FROM consignment_attempt_locks WHERE scope_key = $1 LIMIT 1`, [scopeKey]);
  const current = lockRes.rows[0];
  if (current?.locked_until && new Date(current.locked_until) > new Date()) {
    const remainingSec = Math.ceil((new Date(current.locked_until).getTime() - Date.now()) / 1000);
    const err = new Error(
      `Saisie temporairement bloquée après trop d’échecs consécutifs. Réessayez dans ${Math.ceil(remainingSec / 60)} minute(s).`
    );
    err.status = 429;
    err.code = 'CODE_ATTEMPTS_LOCKED';
    throw err;
  }

  if (succeeded) {
    await query(`DELETE FROM consignment_attempt_locks WHERE scope_key = $1`, [scopeKey]);
    return;
  }

  const nextFails = (current ? Number(current.failed_attempts || 0) : 0) + 1;
  const shouldLock = nextFails >= maxAttempts;
  await query(
    `INSERT INTO consignment_attempt_locks (scope_key, venue_id, failed_attempts, locked_until, last_attempt_at)
     VALUES ($1, $2, $3, CASE WHEN $4 THEN NOW() + ($5 || ' minutes')::interval ELSE NULL END, NOW())
     ON CONFLICT (scope_key) DO UPDATE SET
       failed_attempts = EXCLUDED.failed_attempts,
       locked_until = EXCLUDED.locked_until,
       last_attempt_at = NOW()`,
    [scopeKey, String(venueId), shouldLock ? 0 : nextFails, shouldLock, String(lockMinutes)]
  );

  return { attemptsLeft: Math.max(0, maxAttempts - nextFails), locked: shouldLock, lockMinutes };
}

// Liste, résumé et historique des consignations d'un établissement
router.get('/api/venues/:venueId/consignments', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    const q = String(req.query.q || '').trim();
    const statusFilter = String(req.query.status || 'tous').trim();
    const params = [String(venueId)];
    const clauses = [`c.venue_id = $1`];

    if (statusFilter === 'ouverts') {
      clauses.push(`c.status IN ('active', 'partial')`);
    } else if (statusFilter && statusFilter !== 'tous') {
      params.push(statusFilter);
      clauses.push(`c.status = $${params.length}`);
    }

    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      clauses.push(`(c.consignment_ref ILIKE $${idx} OR c.customer_name ILIKE $${idx} OR c.customer_whatsapp ILIKE $${idx} OR COALESCE(c.product_type, '') ILIKE $${idx})`);
    }

    const [settingsMap, listRes, withdrawalsRes, statsRes] = await Promise.all([
      getAllSettingsMap(),
      query(
        `SELECT c.* FROM consignments_v2 c
         WHERE ${clauses.join(' AND ')}
         ORDER BY c.created_at DESC
         LIMIT 200`,
        params
      ),
      query(
        `SELECT w.*, c.consignment_ref, c.kind, c.customer_name, c.product_type, c.unit_label, c.currency
         FROM consignment_withdrawals w
         JOIN consignments_v2 c ON c.id = w.consignment_id
         WHERE w.venue_id = $1
         ORDER BY w.created_at DESC
         LIMIT 150`,
        [String(venueId)]
      ),
      query(
        `SELECT
           COUNT(*) FILTER (WHERE status IN ('active', 'partial'))::int AS open_count,
           COUNT(*) FILTER (WHERE status IN ('active', 'partial') AND kind = 'products')::int AS open_products_dossiers,
           COALESCE(SUM(remaining_quantity) FILTER (WHERE status IN ('active', 'partial') AND kind = 'products'), 0)::int AS remaining_units,
           COALESCE(SUM(remaining_amount) FILTER (WHERE status IN ('active', 'partial') AND kind = 'money' AND currency = 'XOF'), 0)::numeric AS remaining_xof,
           COUNT(*) FILTER (WHERE status = 'redeemed')::int AS redeemed_count
         FROM consignments_v2
         WHERE venue_id = $1`,
        [String(venueId)]
      ),
    ]);

    const s = statsRes.rows[0] || {};
    return res.json({
      data: {
        allowPartialWithdrawal: settingsMap['consignments.allow_partial_withdrawal'] !== false,
        defaultExpiryDays: Number(settingsMap['consignments.default_expiry_days']) || 30,
        summary: {
          openCount: Number(s.open_count || 0),
          remainingUnits: Number(s.remaining_units || 0),
          remainingXof: Number(s.remaining_xof || 0),
          redeemedCount: Number(s.redeemed_count || 0),
        },
        consignments: listRes.rows,
        withdrawals: withdrawalsRes.rows,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'CONSIGNMENTS_LIST_ERROR' });
  }
});

// Enregistrer une nouvelle consignation (Produits ou Monnaie) — Point 3A & 3B
router.post('/api/venues/:venueId/consignments', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.creerConsignation && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Votre compte ne peut pas créer de consignation.', code: 'FORBIDDEN' });
    }

    const kind = req.body?.kind === 'money' ? 'money' : 'products';
    const customerName = String(req.body?.customerName || '').trim();
    const customerWhatsapp = String(req.body?.customerWhatsapp || '').trim();
    const observation = String(req.body?.observation || '').trim().slice(0, 600) || null;

    if (customerName.length < 2) {
      return res.status(400).json({ error: 'Indiquez le nom du client.', code: 'CUSTOMER_NAME_REQUIRED' });
    }
    if (customerWhatsapp.replace(/[^0-9]/g, '').length < 8) {
      return res.status(400).json({ error: 'Indiquez un numéro WhatsApp valide (au moins 8 chiffres).', code: 'WHATSAPP_REQUIRED' });
    }

    let productType = null;
    let quantity = null;
    let unitLabel = 'bouteille';
    let productDescription = null;
    let amount = null;
    let currency = 'XOF';

    if (kind === 'products') {
      productType = String(req.body?.productType || '').trim();
      quantity = Math.floor(Number(req.body?.quantity || 0));
      unitLabel = String(req.body?.unitLabel || 'bouteille').trim().slice(0, 40) || 'unité';
      productDescription = String(req.body?.productDescription || '').trim().slice(0, 400) || null;
      if (!productType) return res.status(400).json({ error: 'Indiquez le type de produit consigné.', code: 'PRODUCT_TYPE_REQUIRED' });
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) {
        return res.status(400).json({ error: 'La quantité doit être supérieure à zéro.', code: 'INVALID_QUANTITY' });
      }
    } else {
      amount = Number(req.body?.amount || 0);
      currency = String(req.body?.currency || 'XOF').toUpperCase().slice(0, 8);
      if (!['XOF', 'FCFA', 'EUR', 'USD'].includes(currency)) currency = 'XOF';
      if (currency === 'FCFA') currency = 'XOF';
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
        return res.status(400).json({ error: 'Le montant confié doit être supérieur à zéro.', code: 'INVALID_AMOUNT' });
      }
    }

    const [venueRes, settingsMap] = await Promise.all([
      query(`SELECT id, name FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
      getAllSettingsMap(),
    ]);
    const venueName = venueRes.rows[0]?.name || 'Établissement';
    const expiryDays = Math.max(1, Number(req.body?.expiryDays || settingsMap['consignments.default_expiry_days']) || 30);
    const conditionsText = `Retrait uniquement sur présentation du code unique valide avant expiration (${expiryDays} jours).`;

    const created = await withTransaction(async (client) => {
      let generated = null;
      for (let i = 0; i < 10; i += 1) {
        const cand = generateConsignmentCode();
        const exists = await client.query(`SELECT 1 FROM consignment_code_history WHERE code_hash = $1 LIMIT 1`, [cand.hash]);
        if (!exists.rows.length) {
          generated = cand;
          break;
        }
      }
      if (!generated) throw new Error('Échec de génération d’un code de retrait unique.');

      const id = `csg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const ref = `CONS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const ins = await client.query(
        `INSERT INTO consignments_v2 (
           id, consignment_ref, venue_id, kind, customer_name, customer_whatsapp,
           product_type, initial_quantity, remaining_quantity, unit_label, product_description,
           initial_amount, remaining_amount, currency,
           active_code_hash, active_code_hint, observation, conditions_text,
           status, expires_at, created_by_user_id, created_by_name
         )
         VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $8, $9, $10,
           $11, $11, $12,
           $13, $14, $15, $16,
           'active', NOW() + ($17 || ' days')::interval, $18, $19
         )
         RETURNING *`,
        [
          id,
          ref,
          String(venueId),
          kind,
          customerName,
          customerWhatsapp,
          productType,
          quantity,
          unitLabel,
          productDescription,
          amount,
          currency,
          generated.hash,
          generated.hint,
          observation,
          conditionsText,
          String(expiryDays),
          String(req.user.id),
          req.user.display_name,
        ]
      );

      await client.query(
        `INSERT INTO consignment_code_history (id, consignment_id, code_hash, code_hint, state, issued_by_user_id)
         VALUES ($1, $2, $3, $4, 'active', $5)`,
        [`cch-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, id, generated.hash, generated.hint, String(req.user.id)]
      );

      const row = ins.rows[0];
      const summaryLine = kind === 'products'
        ? `${quantity} ${unitLabel} — ${productType}`
        : `${Number(amount).toLocaleString('fr-FR')} ${currency === 'XOF' ? 'FCFA' : currency}`;

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'consignment.create',
        entityType: 'consignment',
        entityId: id,
        summary: `Consignation ${ref} enregistrée pour ${customerName} (${summaryLine}) par ${req.user.display_name}`,
      });

      const shareText = buildShareMessage({
        venueName,
        kind,
        summaryLine,
        code: generated.code,
        expiresAt: row.expires_at,
      });

      return {
        consignment: row,
        withdrawalCode: generated.code, // Retourné une seule fois à la création ; jamais stocké en clair en base
        whatsappShareUrl: buildWhatsappShareUrl(customerWhatsapp, shareText),
        whatsappUrl: buildWhatsappShareUrl(customerWhatsapp, shareText),
        shareText,
        receipt: {
          venueName,
          consignmentRef: ref,
          kind,
          kindLabel: kind === 'money' ? 'Consignation de Monnaie' : 'Consignation de Produits',
          customerName,
          customerWhatsapp,
          summaryLine,
          withdrawalCode: generated.code,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
          actorName: req.user.display_name,
          conditionsText,
        },
      };
    });

    return res.status(201).json({ data: created });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'CONSIGNMENT_CREATE_ERROR' });
  }
});

// Vérifier un code présenté par le client avant restitution — Point 3C
router.post('/api/venues/:venueId/consignments/verify-code', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    const normalized = normalizeConsignmentCode(req.body?.code || '');
    if (normalized.length < 6) {
      return res.status(400).json({ error: 'Saisissez un code de retrait complet.', code: 'CODE_REQUIRED' });
    }

    const scopeActorKey = `${req.user.id}:${req.ip || 'local'}`;
    // Vérifier d'abord que le poste n'est pas verrouillé
    const lockCheck = await query(
      `SELECT locked_until FROM consignment_attempt_locks WHERE scope_key = $1 LIMIT 1`,
      [`${venueId}:${scopeActorKey}`]
    );
    if (lockCheck.rows[0]?.locked_until && new Date(lockCheck.rows[0].locked_until) > new Date()) {
      return res.status(429).json({
        error: 'Saisie temporairement bloquée suite à plusieurs codes erronés. Veuillez patienter avant de réessayer.',
        code: 'CODE_ATTEMPTS_LOCKED',
      });
    }

    const codeHash = hashConsignmentCode(normalized);
    const activeRes = await query(
      `SELECT * FROM consignments_v2 WHERE venue_id = $1 AND active_code_hash = $2 LIMIT 1`,
      [String(venueId), codeHash]
    );

    if (!activeRes.rows.length) {
      // Vérifier si c'est un ancien code déjà utilisé ou remplacé (pour message explicite tout en comptant l'échec)
      const histRes = await query(
        `SELECT h.state, c.consignment_ref
         FROM consignment_code_history h
         JOIN consignments_v2 c ON c.id = h.consignment_id
         WHERE c.venue_id = $1 AND h.code_hash = $2
         LIMIT 1`,
        [String(venueId), codeHash]
      );
      const failInfo = await checkAndRecordAttempt(venueId, scopeActorKey, false);

      if (histRes.rows.length) {
        const st = histRes.rows[0].state;
        const msg = st === 'used_full'
          ? 'Ce code a déjà été utilisé pour une restitution totale : il est définitivement inutilisable.'
          : st === 'rotated_partial'
            ? 'Ce code a été invalidé lors d’un retrait partiel précédent : demandez le nouveau code remis au client.'
            : 'Ce code a été annulé et n’est plus valide.';
        return res.status(409).json({ error: msg, code: 'CODE_ALREADY_USED', details: failInfo });
      }

      return res.status(404).json({
        error: failInfo.locked
          ? `Code invalide. Saisie bloquée temporairement pendant ${failInfo.lockMinutes} minutes.`
          : `Aucune consignation active ne correspond à ce code (${failInfo.attemptsLeft} essai(s) restant(s) avant blocage).`,
        code: failInfo.locked ? 'CODE_ATTEMPTS_LOCKED' : 'INVALID_CODE',
        details: failInfo,
      });
    }

    const consignment = activeRes.rows[0];
    if (consignment.expires_at && new Date(consignment.expires_at) < new Date()) {
      return res.status(410).json({
        error: 'Cette consignation est arrivée à expiration. Rapprochez-vous d’un responsable.',
        code: 'CONSIGNMENT_EXPIRED',
      });
    }

    await checkAndRecordAttempt(venueId, scopeActorKey, true);
    const settingsMap = await getAllSettingsMap();

    return res.json({
      data: {
        consignment,
        allowPartialWithdrawal: settingsMap['consignments.allow_partial_withdrawal'] !== false,
      },
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'VERIFY_CODE_ERROR' });
  }
});

// Confirmer la restitution (totale ou partielle atomique) — Point 3C
router.post('/api/venues/:venueId/consignments/redeem', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.creerConsignation && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour restituer une consignation.', code: 'FORBIDDEN' });
    }

    const normalized = normalizeConsignmentCode(req.body?.code || '');
    if (normalized.length < 6) {
      return res.status(400).json({ error: 'Code de retrait requis.', code: 'CODE_REQUIRED' });
    }
    const scopeActorKey = `${req.user.id}:${req.ip || 'local'}`;
    const codeHash = hashConsignmentCode(normalized);
    const note = String(req.body?.note || '').trim().slice(0, 400) || null;
    const requestedPartial = Boolean(req.body?.isPartial) || req.body?.withdrawQuantity != null || req.body?.withdrawAmount != null;

    const [venueRes, settingsMap] = await Promise.all([
      query(`SELECT id, name FROM venues WHERE id = $1 LIMIT 1`, [String(venueId)]),
      getAllSettingsMap(),
    ]);
    const venueName = venueRes.rows[0]?.name || 'Établissement';
    const allowPartial = settingsMap['consignments.allow_partial_withdrawal'] !== false;

    const outcome = await withTransaction(async (client) => {
      // Verrouillage atomique empêchant deux retraits simultanés avec le même code
      const cRes = await client.query(
        `SELECT * FROM consignments_v2 WHERE venue_id = $1 AND active_code_hash = $2 FOR UPDATE`,
        [String(venueId), codeHash]
      );
      const c = cRes.rows[0];
      if (!c) {
        const hist = await client.query(
          `SELECT h.state FROM consignment_code_history h
           JOIN consignments_v2 cv ON cv.id = h.consignment_id
           WHERE cv.venue_id = $1 AND h.code_hash = $2 LIMIT 1`,
          [String(venueId), codeHash]
        );
        const e = new Error(
          hist.rows.length
            ? 'Ce code de retrait a déjà été utilisé ou remplacé : restitution refusée.'
            : 'Code de retrait invalide.'
        );
        e.status = hist.rows.length ? 409 : 404;
        e.code = hist.rows.length ? 'CODE_ALREADY_USED' : 'INVALID_CODE';
        throw e;
      }

      if (!['active', 'partial'].includes(c.status)) {
        const e = new Error(`Cette consignation ne peut plus être retirée (statut : ${c.status}).`);
        e.status = 409; e.code = 'INVALID_STATUS'; throw e;
      }
      if (c.expires_at && new Date(c.expires_at) < new Date()) {
        const e = new Error('Cette consignation est expirée.');
        e.status = 410; e.code = 'CONSIGNMENT_EXPIRED'; throw e;
      }

      let isPartial = false;
      let qtyWithdrawn = null;
      let qtyAfter = null;
      let amtWithdrawn = null;
      let amtAfter = null;

      if (c.kind === 'products') {
        const rem = Number(c.remaining_quantity || 0);
        qtyWithdrawn = requestedPartial ? Math.floor(Number(req.body?.withdrawQuantity ?? req.body?.quantity ?? 0)) : rem;
        if (!Number.isFinite(qtyWithdrawn) || qtyWithdrawn <= 0 || qtyWithdrawn > rem) {
          const e = new Error(`Quantité de retrait invalide (solde disponible : ${rem} ${c.unit_label}).`);
          e.status = 400; e.code = 'INVALID_WITHDRAWAL_QTY'; throw e;
        }
        qtyAfter = rem - qtyWithdrawn;
        isPartial = qtyAfter > 0;
      } else {
        const rem = Number(c.remaining_amount || 0);
        amtWithdrawn = requestedPartial ? Number(req.body?.withdrawAmount ?? req.body?.amount ?? 0) : rem;
        if (!Number.isFinite(amtWithdrawn) || amtWithdrawn <= 0 || amtWithdrawn > rem) {
          const e = new Error(`Montant de retrait invalide (solde disponible : ${rem} ${c.currency}).`);
          e.status = 400; e.code = 'INVALID_WITHDRAWAL_AMOUNT'; throw e;
        }
        amtAfter = Number((rem - amtWithdrawn).toFixed(2));
        isPartial = amtAfter > 0;
      }

      if (isPartial && !allowPartial) {
        const e = new Error('Les restitutions partielles ne sont pas autorisées par l’administration.');
        e.status = 403; e.code = 'PARTIAL_WITHDRAWAL_DISABLED'; throw e;
      }

      let newGenerated = null;
      if (isPartial) {
        for (let i = 0; i < 10; i += 1) {
          const cand = generateConsignmentCode();
          const ex = await client.query(`SELECT 1 FROM consignment_code_history WHERE code_hash = $1 LIMIT 1`, [cand.hash]);
          if (!ex.rows.length) { newGenerated = cand; break; }
        }
        if (!newGenerated) throw new Error('Échec de génération du nouveau code de solde.');
      }

      // Invalider définitivement le code utilisé
      await client.query(
        `UPDATE consignment_code_history
         SET state = $1, invalidated_at = NOW()
         WHERE consignment_id = $2 AND code_hash = $3`,
        [isPartial ? 'rotated_partial' : 'used_full', c.id, codeHash]
      );

      if (isPartial && newGenerated) {
        await client.query(
          `INSERT INTO consignment_code_history (id, consignment_id, code_hash, code_hint, state, issued_by_user_id)
           VALUES ($1, $2, $3, $4, 'active', $5)`,
          [`cch-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, c.id, newGenerated.hash, newGenerated.hint, String(req.user.id)]
        );
      }

      const upRes = await client.query(
        `UPDATE consignments_v2
         SET remaining_quantity = $1,
             remaining_amount = $2,
             status = $3,
             active_code_hash = $4,
             active_code_hint = $5,
             redeemed_at = CASE WHEN $3 = 'redeemed' THEN NOW() ELSE redeemed_at END,
             updated_at = NOW()
         WHERE id = $6
         RETURNING *`,
        [
          qtyAfter,
          amtAfter,
          isPartial ? 'partial' : 'redeemed',
          newGenerated ? newGenerated.hash : null,
          newGenerated ? newGenerated.hint : null,
          c.id,
        ]
      );

      const receiptRef = `RET-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const wId = `cwd-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

      await client.query(
        `INSERT INTO consignment_withdrawals (
           id, receipt_ref, consignment_id, venue_id, is_partial,
           quantity_withdrawn, quantity_remaining_after,
           amount_withdrawn, amount_remaining_after,
           used_code_hash, new_code_hint, actor_user_id, actor_name, note
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          wId,
          receiptRef,
          c.id,
          String(venueId),
          isPartial,
          qtyWithdrawn,
          qtyAfter,
          amtWithdrawn,
          amtAfter,
          codeHash,
          newGenerated ? newGenerated.hint : null,
          String(req.user.id),
          req.user.display_name,
          note,
        ]
      );

      const withdrawnSummary = c.kind === 'products'
        ? `${qtyWithdrawn} ${c.unit_label} (${c.product_type})`
        : `${Number(amtWithdrawn).toLocaleString('fr-FR')} ${c.currency === 'XOF' ? 'FCFA' : c.currency}`;

      const remainingSummary = c.kind === 'products'
        ? `${qtyAfter} ${c.unit_label} — ${c.product_type}`
        : `${Number(amtAfter).toLocaleString('fr-FR')} ${c.currency === 'XOF' ? 'FCFA' : c.currency}`;

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: isPartial ? 'consignment.redeem_partial' : 'consignment.redeem_full',
        entityType: 'consignment',
        entityId: c.id,
        summary: `Restitution ${isPartial ? 'partielle' : 'totale'} (${receiptRef}) sur ${c.consignment_ref} : ${withdrawnSummary} remis par ${req.user.display_name}`,
      });

      let newWhatsappShareUrl = null;
      let newShareText = null;
      if (isPartial && newGenerated) {
        newShareText = buildShareMessage({
          venueName,
          kind: c.kind,
          summaryLine: remainingSummary,
          code: newGenerated.code,
          expiresAt: c.expires_at,
          isPartialNew: true,
        });
        newWhatsappShareUrl = buildWhatsappShareUrl(c.customer_whatsapp, newShareText);
      }

      return {
        consignment: upRes.rows[0],
        isPartial,
        receiptRef,
        withdrawnSummary,
        remainingSummary,
        newWithdrawalCode: newGenerated ? newGenerated.code : null,
        newWhatsappShareUrl,
        newShareText,
        withdrawalReceipt: {
          venueName,
          receiptRef,
          consignmentRef: c.consignment_ref,
          customerName: c.customer_name,
          isPartial,
          withdrawnSummary,
          remainingSummary: isPartial ? remainingSummary : '0 (Dossier soldé)',
          newWithdrawalCode: newGenerated ? newGenerated.code : null,
          actorName: req.user.display_name,
          createdAt: new Date().toISOString(),
        },
      };
    });

    await checkAndRecordAttempt(venueId, scopeActorKey, true);
    return res.json({ data: outcome });
  } catch (err) {
    if (err.code === 'INVALID_CODE' || err.code === 'CODE_ALREADY_USED') {
      await checkAndRecordAttempt(req.params.venueId, `${req.user.id}:${req.ip || 'local'}`, false).catch(() => {});
    }
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'REDEEM_ERROR' });
  }
});

// Annulation d'une consignation par un responsable autorisé, avec motif obligatoire
router.post('/api/venues/:venueId/consignments/:id/cancel', requireAuth, async (req, res) => {
  try {
    const { venueId, id } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.gererConsignation && !req.user.is_platform_admin) {
      return res.status(403).json({
        error: 'Seul un responsable autorisé peut annuler une consignation.',
        code: 'FORBIDDEN',
      });
    }
    const reason = String(req.body?.reason || req.body?.motif || '').trim();
    if (reason.length < 4) {
      return res.status(400).json({ error: 'Un motif explicite est obligatoire pour annuler une consignation.', code: 'REASON_REQUIRED' });
    }

    const updated = await withTransaction(async (client) => {
      const cRes = await client.query(
        `SELECT * FROM consignments_v2 WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
        [id, String(venueId)]
      );
      const c = cRes.rows[0];
      if (!c) { const e = new Error('Consignation introuvable.'); e.status = 404; throw e; }
      if (c.status === 'redeemed' || c.status === 'cancelled') {
        const e = new Error('Cette consignation est déjà soldée ou annulée.'); e.status = 409; throw e;
      }

      await client.query(
        `UPDATE consignment_code_history SET state = 'cancelled', invalidated_at = NOW()
         WHERE consignment_id = $1 AND state = 'active'`,
        [c.id]
      );

      const up = await client.query(
        `UPDATE consignments_v2
         SET status = 'cancelled',
             active_code_hash = NULL,
             cancelled_by_user_id = $1,
             cancelled_by_name = $2,
             cancel_reason = $3,
             cancelled_at = NOW(),
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [String(req.user.id), req.user.display_name, reason, c.id]
      );

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'consignment.cancel',
        entityType: 'consignment',
        entityId: c.id,
        summary: `Consignation ${c.consignment_ref} annulée par ${req.user.display_name} — Motif : ${reason}`,
      });

      return up.rows[0];
    });

    return res.json({ data: { consignment: updated } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'CANCEL_CONSIGNMENT_ERROR' });
  }
});

// Vue globale PDG / Administration des consignations de tous les établissements
router.get('/api/admin/consignments', requirePlatformAccess('consignments.view_all'), async (req, res) => {
  const venueId = String(req.query.venueId || '').trim();
  const params = [];
  let where = 'TRUE';
  if (venueId) {
    params.push(venueId);
    where = `c.venue_id = $1`;
  }
  const [rowsRes, settingsMap] = await Promise.all([
    query(
      `SELECT c.*, v.name AS venue_name
       FROM consignments_v2 c
       LEFT JOIN venues v ON v.id::text = c.venue_id::text
       WHERE ${where}
       ORDER BY c.created_at DESC
       LIMIT 250`,
      params
    ),
    getAllSettingsMap(),
  ]);
  res.json({
    data: {
      consignments: rowsRes.rows,
      settings: {
        allowPartialWithdrawal: settingsMap['consignments.allow_partial_withdrawal'] !== false,
        defaultExpiryDays: Number(settingsMap['consignments.default_expiry_days']) || 30,
        maxAttempts: Number(settingsMap['consignments.max_attempts']) || 5,
        lockMinutes: Number(settingsMap['consignments.lock_minutes']) || 15,
      },
    },
  });
});

router.patch('/api/admin/consignments/settings', requirePlatformAccess('settings.general'), async (req, res) => {
  if (req.body?.allowPartialWithdrawal !== undefined) {
    await setSetting('consignments.allow_partial_withdrawal', Boolean(req.body.allowPartialWithdrawal), req.user.id);
  }
  if (req.body?.defaultExpiryDays !== undefined) {
    await setSetting('consignments.default_expiry_days', Math.max(1, Math.min(365, Number(req.body.defaultExpiryDays) || 30)), req.user.id);
  }
  if (req.body?.maxAttempts !== undefined) {
    await setSetting('consignments.max_attempts', Math.max(3, Math.min(20, Number(req.body.maxAttempts) || 5)), req.user.id);
  }
  if (req.body?.lockMinutes !== undefined) {
    await setSetting('consignments.lock_minutes', Math.max(1, Math.min(240, Number(req.body.lockMinutes) || 15)), req.user.id);
  }
  res.json({ data: { ok: true } });
});

module.exports = router;
