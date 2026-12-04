'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const { requireAuth, canAccessVenue } = require('../lib/permissions');
const { logAudit } = require('../lib/audit');
const { getAllSettingsMap } = require('../lib/settings');
const {
  venueStreams,
  addToMapSet,
  initSseResponse,
  sendSseEvent,
  broadcastVenueEvent,
  notifyVenueOrderPush,
} = require('../lib/realtime');

const router = express.Router();

const STATUT_LIBELLES = {
  pending: 'Nouvelle',
  confirmed: 'Acceptée',
  preparing: 'En Préparation',
  ready: 'Prête',
  served: 'Servie',
  completed: 'Servie',
  cancelled: 'Annulée',
  refused: 'Refusée',
};

function paiementLibelle(order) {
  if (order.status === 'served' || order.status === 'completed' || order.payment_status === 'paid') {
    return 'Payé(es)';
  }
  if (order.status === 'cancelled' || order.status === 'refused') {
    return 'Annulée (non encaissée)';
  }
  return 'Non encaissée';
}

async function computeCircuitCounters(venueId) {
  const res = await query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'pending')::int AS nouvelle,
       COUNT(*) FILTER (WHERE status IN ('confirmed', 'preparing', 'ready'))::int AS acceptee,
       COUNT(*) FILTER (WHERE status IN ('served', 'completed') AND served_at >= CURRENT_DATE)::int AS servie_jour,
       COALESCE(SUM(total_xof) FILTER (WHERE status IN ('served', 'completed') AND served_at >= CURRENT_DATE), 0)::bigint AS total_encaisse_jour
     FROM orders
     WHERE venue_id = $1`,
    [String(venueId)]
  );
  const row = res.rows[0] || {};
  return {
    nouvelle: Number(row.nouvelle || 0),
    acceptee: Number(row.acceptee || 0),
    servie_jour: Number(row.servie_jour || 0),
    total_encaisse_jour: Number(row.total_encaisse_jour || 0),
  };
}

async function enrichOrders(ordersRows, venueId, currentUserId = null) {
  if (!ordersRows.length) return [];
  const orderIds = ordersRows.map((o) => o.id);
  const spIds = [...new Set(ordersRows.map((o) => o.service_point_id).filter(Boolean))];

  const [itemsRes, assignRes] = await Promise.all([
    query(
      `SELECT id, order_id, product_id, product_name, unit_price_xof, quantity, line_total_xof, is_unavailable
       FROM order_items
       WHERE order_id = ANY($1::text[])
       ORDER BY created_at ASC`,
      [orderIds]
    ),
    spIds.length
      ? query(
        `SELECT service_point_id, user_id, user_display_name, role_code
         FROM table_server_assignments
         WHERE venue_id = $1 AND is_active = TRUE AND service_point_id = ANY($2::text[])`,
        [String(venueId), spIds]
      )
      : Promise.resolve({ rows: [] }),
  ]);

  const itemsByOrder = new Map();
  for (const it of itemsRes.rows) {
    if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
    itemsByOrder.get(it.order_id).push({
      id: it.id,
      product_id: it.product_id,
      nom: it.product_name,
      product_name: it.product_name,
      prix: Number(it.unit_price_xof || 0),
      unit_price_xof: Number(it.unit_price_xof || 0),
      quantite: Number(it.quantity || 1),
      quantity: Number(it.quantity || 1),
      total_xof: Number(it.line_total_xof || 0),
      is_unavailable: Boolean(it.is_unavailable),
    });
  }

  const assignByTable = new Map();
  for (const a of assignRes.rows) {
    if (!assignByTable.has(a.service_point_id)) assignByTable.set(a.service_point_id, []);
    assignByTable.get(a.service_point_id).push({
      user_id: a.user_id,
      display_name: a.user_display_name,
      role_code: a.role_code,
    });
  }

  return ordersRows.map((o) => {
    const code = o.order_code || o.reference || `ORD-${String(o.id).slice(-6).toUpperCase()}`;
    const assigned = o.service_point_id ? (assignByTable.get(o.service_point_id) || []) : [];
    const isMyTable = currentUserId ? assigned.some((a) => String(a.user_id) === String(currentUserId)) : false;
    return {
      ...o,
      order_code: code,
      order_number: null, // Ne plus jamais formater en CMD-00001 séquentiel
      reference: code,
      reference_affichee: code,
      statut_libelle: STATUT_LIBELLES[o.status] || o.status,
      paiement_libelle: paiementLibelle(o),
      articles: itemsByOrder.get(o.id) || [],
      assigned_servers: assigned,
      assigned_servers_label: assigned.map((a) => a.display_name).join(', ') || null,
      assigned_server_name: assigned.map((a) => a.display_name).join(', ') || null,
      is_my_table: isMyTable,
    };
  });
}

// Flux SSE temps réel unifié des commandes d'un établissement
router.get('/api/venues/:venueId/events', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé à cet établissement.', code: 'FORBIDDEN' });
  }
  initSseResponse(req, res);
  const cleanup = addToMapSet(venueStreams, req.params.venueId, res);
  req.on('close', cleanup);

  const compteurs = await computeCircuitCounters(req.params.venueId);
  sendSseEvent(res, 'compteurs', compteurs);
});

router.get('/api/venues/:venueId/circuit/compteurs', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const compteurs = await computeCircuitCounters(req.params.venueId);
  return res.json({ data: compteurs });
});

router.get('/api/venues/:venueId/orders/compteurs', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const compteurs = await computeCircuitCounters(req.params.venueId);
  return res.json({ data: compteurs });
});

async function handleGetCircuit(req, res) {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const etape = String(req.query.etape || req.query.vue || 'nouvelle');
  const mesTablesOnly = req.query.mesTables === '1' || req.query.mine === '1';

  let statusClause = `o.status = 'pending'`;
  let orderBy = `o.created_at ASC`;
  if (etape === 'acceptee') {
    statusClause = `o.status IN ('confirmed', 'preparing', 'ready')`;
    orderBy = `o.accepted_at ASC NULLS LAST, o.created_at ASC`;
  } else if (etape === 'servie') {
    statusClause = `o.status IN ('served', 'completed') AND o.served_at >= CURRENT_DATE`;
    orderBy = `o.served_at DESC NULLS LAST`;
  }

  const params = [String(req.params.venueId)];
  let mineClause = '';
  if (mesTablesOnly) {
    params.push(String(req.user.id));
    mineClause = `AND EXISTS (
      SELECT 1 FROM table_server_assignments tsa
      WHERE tsa.service_point_id = o.service_point_id
        AND tsa.user_id = $2
        AND tsa.is_active = TRUE
    )`;
  }

  const [ordersRes, compteurs] = await Promise.all([
    query(
      `SELECT o.* FROM orders o
       WHERE o.venue_id = $1 AND ${statusClause} ${mineClause}
       ORDER BY ${orderBy}
       LIMIT 200`,
      params
    ),
    computeCircuitCounters(req.params.venueId),
  ]);

  const commandes = await enrichOrders(ordersRes.rows, req.params.venueId, req.user.id);
  return res.json({
    data: {
      etape,
      commandes,
      compteurs,
      total: etape === 'servie' ? compteurs.total_encaisse_jour : 0,
      reçus: etape === 'servie' ? compteurs.servie_jour : commandes.length,
    },
  });
}

router.get('/api/venues/:venueId/circuit', requireAuth, handleGetCircuit);
router.get('/api/venues/:venueId/circuit/commandes', requireAuth, handleGetCircuit);

router.get('/api/venues/:venueId/circuit/servies', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const compteurs = await computeCircuitCounters(req.params.venueId);
  const ordersRes = await query(
    `SELECT * FROM orders
     WHERE venue_id = $1 AND status IN ('served', 'completed') AND served_at >= CURRENT_DATE
     ORDER BY served_at DESC LIMIT 200`,
    [String(req.params.venueId)]
  );
  const commandes = await enrichOrders(ordersRes.rows, req.params.venueId, req.user.id);
  return res.json({
    data: {
      commandes,
      compteurs,
      total: compteurs.total_encaisse_jour,
      reçus: compteurs.servie_jour,
    },
  });
});

/**
 * Exécute une transition atomique sur une commande : accepter | servir | annuler | refuser.
 * Lors de « servir » (Point 2B & 2D) :
 *   - Déduit atomiquement le stock de vente (une seule fois, sans double déduction) ;
 *   - Crée automatiquement le paiement confirmé lié au numéro unique de commande ;
 *   - Enregistre le serveur responsable, la date et l'heure ;
 *   - Empêche strictement tout double encaissement en cas de double clic.
 */
async function performOrderAction({ venueId, orderId, action, actor, reason = null, permissions }) {
  const act = action === 'servie' ? 'servir' : action;
  if (act === 'accepter' && !permissions.has('orders.accept') && !actor.is_platform_admin) {
    const e = new Error('Vous n’avez pas la permission d’accepter une commande.'); e.status = 403; throw e;
  }
  if (act === 'servir' && !permissions.has('orders.serve') && !permissions.has('orders.accept') && !actor.is_platform_admin) {
    const e = new Error('Vous n’avez pas la permission de servir une commande.'); e.status = 403; throw e;
  }
  if ((act === 'annuler' || act === 'refuser') && !permissions.has('orders.cancel') && !actor.is_platform_admin) {
    const e = new Error('Vous n’avez pas la permission d’annuler une commande.'); e.status = 403; throw e;
  }

  const settingsMap = await getAllSettingsMap();
  const alertAtZero = settingsMap['stock.alert_staff_at_zero'] !== false;

  const outcome = await withTransaction(async (client) => {
    const oRes = await client.query(
      `SELECT * FROM orders WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
      [String(orderId), String(venueId)]
    );
    const order = oRes.rows[0];
    if (!order) {
      const e = new Error('Commande introuvable.'); e.status = 404; e.code = 'NOT_FOUND'; throw e;
    }

    if (act === 'accepter') {
      if (order.status === 'confirmed') {
        return { order, idempotent: true };
      }
      if (order.status !== 'pending') {
        const e = new Error('Seule une nouvelle commande peut être acceptée.');
        e.status = 409; e.code = 'INVALID_STATE'; throw e;
      }
      const up = await client.query(
        `UPDATE orders
         SET status = 'confirmed',
             accepted_by_user_id = $1,
             acceptee_par = $2,
             accepted_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [String(actor.id), actor.display_name, order.id]
      );
      await client.query(
        `INSERT INTO order_events (id, order_id, venue_id, status, actor_user_id, actor_label, source)
         VALUES ($1, $2, $3, 'confirmed', $4, $5, 'staff')`,
        [`oev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, order.id, venueId, String(actor.id), actor.display_name]
      );
      await logAudit({
        client,
        venueId,
        actor,
        action: 'order.accept',
        entityType: 'order',
        entityId: order.id,
        summary: `Commande ${order.order_code} acceptée par ${actor.display_name}`,
      });
      return { order: up.rows[0], idempotent: false };
    }

    if (act === 'servir') {
      if (order.status === 'cancelled' || order.status === 'refused') {
        const e = new Error('Une commande annulée ou refusée ne peut pas être servie ni comptabilisée.');
        e.status = 409; e.code = 'ORDER_CANCELLED'; throw e;
      }
      if (order.status === 'served' || order.status === 'completed') {
        // Rejeu idempotent : aucun second paiement ni mouvement de stock.
        return { order, idempotent: true };
      }
      if (!['confirmed', 'preparing', 'ready'].includes(order.status)) {
        const e = new Error('Acceptez la commande avant de la marquer servie.');
        e.status = 409; e.code = 'NOT_ACCEPTED'; throw e;
      }

      // Déduction atomique unique du stock de vente (Point 4B)
      if (!order.stock_deducted) {
        const itemsRes = await client.query(
          `SELECT * FROM order_items WHERE order_id = $1 AND is_unavailable = FALSE`,
          [order.id]
        );
        for (const item of itemsRes.rows) {
          if (!item.product_id) continue;
          const pRes = await client.query(
            `SELECT * FROM products WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
            [item.product_id, venueId]
          );
          const prod = pRes.rows[0];
          if (!prod || !prod.track_stock) continue;
          const beforeSales = Number(prod.stock_quantity || 0);
          const qty = Number(item.quantity || 0);
          if (beforeSales < qty) {
            const e = new Error(`Stock de vente insuffisant pour ${prod.name} (${beforeSales} disponible(s), ${qty} requis). Transférez depuis la réserve.`);
            e.status = 409; e.code = 'INSUFFICIENT_SALES_STOCK'; throw e;
          }
          const afterSales = beforeSales - qty;
          await client.query(
            `UPDATE products
             SET stock_quantity = $1,
                 sold_quantity_total = COALESCE(sold_quantity_total, 0) + $2,
                 updated_at = NOW()
             WHERE id = $3`,
            [afterSales, qty, prod.id]
          );
          await client.query(
            `INSERT INTO stock_ledger_v2 (
               id, venue_id, product_id, product_name, movement_type,
               delta_reserve, reserve_before, reserve_after,
               delta_sales, sales_before, sales_after,
               reference_type, reference_id, reason, actor_user_id, actor_name
             )
             VALUES ($1, $2, $3, $4, 'sale_served', 0, $5, $5, $6, $7, $8, 'order', $9, $10, $11, $12)`,
            [
              `slg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
              venueId,
              prod.id,
              prod.name,
              Number(prod.reserve_quantity || 0),
              -qty,
              beforeSales,
              afterSales,
              order.order_code,
              `Commande ${order.order_code} servie`,
              String(actor.id),
              actor.display_name,
            ]
          );

          if (afterSales === 0 && alertAtZero) {
            await client.query(
              `INSERT INTO venue_notifications (id, venue_id, kind, title, body)
               VALUES ($1, $2, 'stock', $3, $4)`,
              [
                `vnt-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
                venueId,
                `Rupture de Stock — ${prod.name}`,
                `Le stock de vente de « ${prod.name} » est tombé à 0 suite au service de la commande ${order.order_code}. Réserve actuelle : ${Number(prod.reserve_quantity || 0)}.`,
              ]
            );
          }
        }
      }

      // Mise à jour de la commande en « served » + « paid »
      const up = await client.query(
        `UPDATE orders
         SET status = 'served',
             payment_status = 'paid',
             stock_deducted = TRUE,
             served_by_user_id = $1,
             servie_par = $2,
             served_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [String(actor.id), actor.display_name, order.id]
      );

      // Enregistrement automatique unique du paiement confirmé associé au code 8 caractères
      const payId = `pay-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      await client.query(
        `INSERT INTO payments (
           id, venue_id, order_id, order_code, amount_xof, method, status,
           confirmed_by_user_id, confirme_par, confirmed_at, reference, auto_settled
         )
         VALUES ($1, $2, $3, $4, $5, 'cash', 'confirmed', $6, $7, NOW(), $4, TRUE)`,
        [
          payId,
          venueId,
          order.id,
          order.order_code || order.reference,
          Number(order.total_xof || 0),
          String(actor.id),
          actor.display_name,
        ]
      );

      await client.query(
        `INSERT INTO order_events (id, order_id, venue_id, status, actor_user_id, actor_label, source)
         VALUES ($1, $2, $3, 'served', $4, $5, 'staff')`,
        [`oev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, order.id, venueId, String(actor.id), actor.display_name]
      );

      // Si aucune autre commande ouverte ne reste sur cette table, libérer le statut si souhaité
      if (order.service_point_id) {
        const openOnTable = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM orders
           WHERE service_point_id = $1 AND status IN ('pending', 'confirmed', 'preparing', 'ready') AND id <> $2`,
          [order.service_point_id, order.id]
        );
        if ((openOnTable.rows[0]?.cnt || 0) === 0) {
          await client.query(
            `UPDATE service_points SET status = 'free', opened_at = NULL, updated_at = NOW() WHERE id = $1`,
            [order.service_point_id]
          );
        }
      }

      await logAudit({
        client,
        venueId,
        actor,
        action: 'order.serve_and_settle',
        entityType: 'order',
        entityId: order.id,
        summary: `Commande ${order.order_code} servie et encaissée (${Number(order.total_xof).toLocaleString('fr-FR')} FCFA) par ${actor.display_name}`,
        details: { orderCode: order.order_code, amountXof: order.total_xof, paymentId: payId },
      });

      return { order: up.rows[0], paymentId: payId, idempotent: false };
    }

    if (act === 'annuler' || act === 'refuser') {
      if (order.status === 'served' || order.status === 'completed') {
        const e = new Error('Une commande déjà servie et encaissée ne peut pas être annulée sans opération de supervision.');
        e.status = 409; e.code = 'ALREADY_SERVED'; throw e;
      }
      if (order.status === 'cancelled' || order.status === 'refused') {
        return { order, idempotent: true };
      }
      const nextStatus = act === 'refuser' ? 'refused' : 'cancelled';
      const motif = String(reason || 'Annulée depuis le poste de service').trim().slice(0, 400);
      const up = await client.query(
        `UPDATE orders
         SET status = $1,
             cancelled_by_user_id = $2,
             cancel_reason = CASE WHEN $1 = 'cancelled' THEN $3 ELSE cancel_reason END,
             refusal_reason = CASE WHEN $1 = 'refused' THEN $3 ELSE refusal_reason END,
             cancelled_at = NOW(),
             updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [nextStatus, String(actor.id), motif, order.id]
      );
      await client.query(
        `INSERT INTO order_events (id, order_id, venue_id, status, actor_user_id, actor_label, source, reason)
         VALUES ($1, $2, $3, $4, $5, $6, 'staff', $7)`,
        [`oev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, order.id, venueId, nextStatus, String(actor.id), actor.display_name, motif]
      );
      await logAudit({
        client,
        venueId,
        actor,
        action: `order.${nextStatus}`,
        entityType: 'order',
        entityId: order.id,
        summary: `Commande ${order.order_code} ${nextStatus === 'refused' ? 'refusée' : 'annulée'} par ${actor.display_name} (${motif})`,
      });
      return { order: up.rows[0], idempotent: false };
    }

    const e = new Error(`Action de commande inconnue : ${action}`);
    e.status = 400; throw e;
  });

  const compteurs = await computeCircuitCounters(venueId);
  broadcastVenueEvent(venueId, 'compteurs', compteurs);
  broadcastVenueEvent(venueId, 'commande', { type: 'maj', orderId, status: outcome.order.status });
  notifyVenueOrderPush(venueId, { type: 'badge_sync' }).catch(() => {});

  return {
    ...outcome,
    status: outcome.order?.status,
    payment_status: outcome.order?.payment_status,
    alreadyServed: Boolean(outcome.idempotent && (outcome.order?.status === 'served' || outcome.order?.status === 'completed')),
    compteurs,
  };
}

async function handlePostCircuitAction(req, res) {
  try {
    if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    const result = await performOrderAction({
      venueId: req.params.venueId,
      orderId: req.params.orderId,
      action: req.params.action,
      actor: req.user,
      reason: req.body?.motif || req.body?.reason || null,
      permissions: req.permissions,
    });
    return res.json({ data: result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'CIRCUIT_ACTION_ERROR' });
  }
}

router.post('/api/venues/:venueId/circuit/:orderId/:action', requireAuth, handlePostCircuitAction);
router.post('/api/venues/:venueId/circuit/commandes/:orderId/:action', requireAuth, handlePostCircuitAction);

// Routes compatibles /orders/* & Historique des Commandes / Paiements (Point 2C)
router.get('/api/venues/:venueId/orders/nouvelles', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const since = req.query.since ? new Date(String(req.query.since)) : null;
  const params = [String(req.params.venueId)];
  let sinceSql = '';
  if (since && !Number.isNaN(since.getTime())) {
    params.push(since.toISOString());
    sinceSql = `AND created_at >= $2`;
  }
  const oRes = await query(
    `SELECT * FROM orders WHERE venue_id = $1 AND status = 'pending' ${sinceSql} ORDER BY created_at ASC LIMIT 100`,
    params
  );
  const commandes = await enrichOrders(oRes.rows, req.params.venueId, req.user.id);
  const compteurs = await computeCircuitCounters(req.params.venueId);
  return res.json({ data: { commandes, compteurs } });
});

router.get('/api/venues/:venueId/orders/historique', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const q = String(req.query.q || req.query.recherche || '').trim();
  const statut = String(req.query.statut || '').trim();
  const params = [String(req.params.venueId)];
  const clauses = [`o.venue_id = $1`];

  if (statut && statut !== 'tous') {
    if (statut === 'payees' || statut === 'served') {
      clauses.push(`o.status IN ('served', 'completed')`);
    } else {
      params.push(statut);
      clauses.push(`o.status = $${params.length}`);
    }
  }
  if (q) {
    params.push(`%${q}%`);
    clauses.push(`(o.order_code ILIKE $${params.length} OR o.customer_name ILIKE $${params.length} OR o.customer_phone ILIKE $${params.length} OR o.table_label ILIKE $${params.length})`);
  }

  const oRes = await query(
    `SELECT o.* FROM orders o
     WHERE ${clauses.join(' AND ')}
     ORDER BY o.created_at DESC
     LIMIT 250`,
    params
  );
  const commandes = await enrichOrders(oRes.rows, req.params.venueId, req.user.id);

  // Historique des paiements confirmés uniquement (aucun statut « En attente » — Point 2C)
  const payRes = await query(
    `SELECT p.*, o.table_label, o.customer_name
     FROM payments p
     JOIN orders o ON o.id = p.order_id
     WHERE p.venue_id = $1 AND p.status = 'confirmed'
     ORDER BY p.confirmed_at DESC
     LIMIT 250`,
    [String(req.params.venueId)]
  );
  const paiements = payRes.rows.map((p) => ({
    ...p,
    order_code: p.order_code || p.reference,
    statut_libelle: 'Payé(es)',
  }));

  const totalEncaisseRes = await query(
    `SELECT COALESCE(SUM(amount_xof), 0)::bigint AS total FROM payments WHERE venue_id = $1 AND status = 'confirmed'`,
    [String(req.params.venueId)]
  );

  return res.json({
    data: {
      commandes,
      paiements,
      totalEncaisse: Number(totalEncaisseRes.rows[0]?.total || 0),
    },
  });
});

router.get('/api/venues/:venueId/orders/validees-payees', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const oRes = await query(
    `SELECT * FROM orders WHERE venue_id = $1 AND status IN ('served', 'completed') ORDER BY served_at DESC LIMIT 200`,
    [String(req.params.venueId)]
  );
  const commandes = await enrichOrders(oRes.rows, req.params.venueId, req.user.id);
  return res.json({ data: { commandes } });
});

router.get('/api/venues/:venueId/orders/:orderId', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const oRes = await query(
    `SELECT * FROM orders WHERE id = $1 AND venue_id = $2 LIMIT 1`,
    [req.params.orderId, req.params.venueId]
  );
  if (!oRes.rows.length) return res.status(404).json({ error: 'Commande introuvable.', code: 'NOT_FOUND' });
  const [commande] = await enrichOrders(oRes.rows, req.params.venueId, req.user.id);

  const [payRes, evRes, audRes] = await Promise.all([
    query(`SELECT * FROM payments WHERE order_id = $1 AND status = 'confirmed' ORDER BY confirmed_at DESC`, [commande.id]),
    query(`SELECT * FROM order_events WHERE order_id = $1 ORDER BY created_at ASC`, [commande.id]),
    query(`SELECT * FROM audit_logs WHERE entity_type = 'order' AND entity_id = $1 ORDER BY occurred_at ASC`, [commande.id]),
  ]);

  const formattedPayments = payRes.rows.map((p) => ({ ...p, statut_libelle: 'Payé(es)' }));
  commande.paiements = formattedPayments;

  return res.json({
    data: {
      commande,
      paiements: formattedPayments,
      etapes: evRes.rows,
      journal: audRes.rows,
    },
  });
});

router.post('/api/venues/:venueId/orders/:orderId/:action', requireAuth, async (req, res) => {
  try {
    if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    const result = await performOrderAction({
      venueId: req.params.venueId,
      orderId: req.params.orderId,
      action: req.params.action,
      actor: req.user,
      reason: req.body?.reason || req.body?.motif || null,
      permissions: req.permissions,
    });
    return res.json({ data: result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'ORDER_ACTION_ERROR' });
  }
});

module.exports = router;
