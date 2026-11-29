'use strict';

// Commandes et paiements. Règles structurantes :
//  - tout se passe dans UNE transaction (commande + lignes + totaux + occupation de table) ;
//  - l'idempotence est garantie par la base : (venue_id, idempotency_key) est unique. Un double
//    appui sur « Envoyer » renvoie la MÊME commande, il n'en crée pas une deuxième ;
//  - les noms et prix sont COPIÉS dans order_items : un changement de prix au menu ne réécrit
//    jamais une addition déjà émise ;
//  - les montants sont recalculés côté serveur, jamais acceptés du client.

const { badRequest, conflict, notFound, forbidden } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const DELIVERY_METHODS = new Set(['cash', 'mobile_money', 'card', 'transfer', 'other']);

function createOrderService({ pool }) {
  let counter = 0;
  const reference = (venueId) => {
    counter = (counter + 1) % 1000;
    return `C-${Date.now().toString(36).toUpperCase()}-${String(counter).padStart(3, '0')}`;
  };

  async function create(client, { venueId, items, servicePointId, qrCodeId, customerName, customerPhone, customerNote,
    createdBy, idempotencyKey }) {
    if (!Array.isArray(items) || !items.length) throw badRequest('La commande doit contenir au moins un article.');
    if (items.length > 60) throw badRequest('Trop d’articles dans une même commande (60 maximum).');

    // Lignes : on relit prix et nom EN BASE. Un prix envoyé par le client est ignoré.
    const ids = [...new Set(items.map((item) => String(item.productId || '')))];
    const { rows: products } = await client.query(
      `SELECT id, name, price_xof, is_available, track_stock, stock_quantity
         FROM products WHERE venue_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`, [venueId, ids]);
    const byId = new Map(products.map((product) => [product.id, product]));

    const lines = items.map((item) => {
      const product = byId.get(String(item.productId));
      if (!product) throw badRequest('Un article de la commande n’existe pas dans cet établissement.');
      if (!product.is_available) throw conflict(`« ${product.name} » n’est plus disponible.`, 'PRODUCT_UNAVAILABLE');
      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw badRequest('Quantité invalide (1 à 50).');
      if (product.track_stock && product.stock_quantity < quantity) {
        throw conflict(`Stock insuffisant pour « ${product.name} ».`, 'INSUFFICIENT_STOCK');
      }
      return { product, quantity, note: String(item.note || '').slice(0, 200) };
    });

    const subtotal = lines.reduce((sum, line) => sum + line.product.price_xof * line.quantity, 0);

    // Point de reprise : sans SAVEPOINT, une violation d'unicité (double envoi) laisserait la
    // transaction entière en échec et la relecture de la commande existante serait impossible.
    await client.query('SAVEPOINT commande');
    let order;
    try {
      const { rows } = await client.query(
        `INSERT INTO orders (venue_id, reference, idempotency_key, service_point_id, qr_code_id,
                             customer_name, customer_phone, customer_note, subtotal_xof, total_xof, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10) RETURNING *`,
        [venueId, reference(venueId), idempotencyKey, servicePointId || null, qrCodeId || null,
          String(customerName || '').slice(0, 120), String(customerPhone || '').slice(0, 30),
          String(customerNote || '').slice(0, 500), subtotal, createdBy]);
      order = rows[0];
      await client.query('RELEASE SAVEPOINT commande');
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'orders_idempotence_unique') {
        await client.query('ROLLBACK TO SAVEPOINT commande');
        const existing = await client.query('SELECT * FROM orders WHERE venue_id = $1 AND idempotency_key = $2', [venueId, idempotencyKey]);
        return { order: existing.rows[0], duplicated: true, lines: [] };
      }
      throw error;
    }

    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price_xof, quantity, line_total_xof, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [order.id, line.product.id, line.product.name, line.product.price_xof, line.quantity,
          line.product.price_xof * line.quantity, line.note]);
      if (line.product.track_stock) {
        await client.query(
          `UPDATE products SET stock_quantity = stock_quantity - $2 WHERE id = $1 AND venue_id = $3`, [line.product.id, line.quantity, venueId]);
        await client.query(
          `INSERT INTO stock_movements (venue_id, product_id, order_id, delta, reason, created_by)
           VALUES ($1,$2,$3,$4,'order',$5)`, [venueId, line.product.id, order.id, -line.quantity, createdBy]);
      }
    }

    // La table n'est occupée QUE par une commande réellement enregistrée : un simple scan ne
    // change rien. Table désactivée ou archivée : la commande est refusée ici, en base.
    if (servicePointId) {
      const { rows: table } = await client.query(
        `SELECT id, is_active, deleted_at FROM service_points
          WHERE id = $1 AND venue_id = $2 FOR UPDATE`, [servicePointId, venueId]);
      if (!table.length || table[0].deleted_at) throw badRequest('La table indiquée n’existe plus dans cet établissement.', 'TABLE_NOT_FOUND');
      if (!table[0].is_active) throw conflict('Cette table est désactivée : aucune nouvelle commande n’est acceptée.', 'TABLE_DISABLED');
      const { rows: ouverte } = await client.query(
        'SELECT id FROM table_occupations WHERE service_point_id = $1 AND closed_at IS NULL', [servicePointId]);
      if (!ouverte.length) {
        await client.query(
          `INSERT INTO table_occupations (venue_id, service_point_id, opened_by, order_id) VALUES ($1,$2,$3,$4)`,
          [venueId, servicePointId, createdBy, order.id]);
      }
    }

    await client.query(
      `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
       VALUES ($1,$2,'order.created','order',$3,$4)`,
      [venueId, createdBy, order.id, `Commande ${order.reference} créée (${lines.length} ligne(s), ${subtotal} F CFA).`]);

    return { order, duplicated: false, lines: lines.length };
  }

  /** Variante pour une transaction déjà ouverte par l'appelant (commande publique). */
  async function createOrderWithClient(client, payload) {
    const idempotencyKey = String(payload.idempotencyKey || '').trim();
    if (idempotencyKey.length < 8) throw badRequest('Clé d’idempotence obligatoire.', 'IDEMPOTENCY_KEY_REQUIRED');
    return create(client, payload);
  }

  async function createOrder({ venueId, payload, actorUserId }) {
    const idempotencyKey = String(payload.idempotencyKey || '').trim();
    if (idempotencyKey.length < 8) throw badRequest('Clé d’idempotence obligatoire (8 caractères minimum).', 'IDEMPOTENCY_KEY_REQUIRED');
    if (payload.servicePointId) {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM service_points WHERE id = $1 AND venue_id = $2 AND deleted_at IS NULL', [payload.servicePointId, venueId]);
      if (!rowCount) throw badRequest('La table indiquée n’appartient pas à cet établissement.');
    }
    return withTransaction(pool, (client) => create(client, {
      venueId, items: payload.items, servicePointId: payload.servicePointId, qrCodeId: payload.qrCodeId,
      customerName: payload.customerName, customerPhone: payload.customerPhone, customerNote: payload.customerNote,
      createdBy: actorUserId, idempotencyKey,
    }));
  }

  async function listOrders(venueId, { status = null, limit = 100 } = {}) {
    const { rows } = await pool.query(
      `SELECT o.id, o.reference, o.status, o.payment_status, o.subtotal_xof, o.total_xof, o.created_at,
              o.customer_name, sp.label AS table_label, sp.number AS table_number,
              (SELECT count(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
         FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE o.venue_id = $1 AND ($2::text IS NULL OR o.status = $2)
        ORDER BY o.created_at DESC LIMIT $3`, [venueId, status, Math.min(500, Number(limit))]);
    return rows;
  }

  async function getOrder(venueId, orderId) {
    const { rows } = await pool.query(
      `SELECT o.*, sp.label AS table_label FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE o.venue_id = $1 AND o.id = $2`, [venueId, orderId]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
    const { rows: items } = await pool.query(
      `SELECT id, product_name, unit_price_xof, quantity, line_total_xof, note FROM order_items WHERE order_id = $1 ORDER BY id`, [orderId]);
    return { ...rows[0], items };
  }

  const TRANSITIONS = {
    confirmed: ['pending'], preparing: ['confirmed'], ready: ['preparing', 'confirmed'],
    served: ['ready'], completed: ['served'], cancelled: ['pending', 'confirmed', 'preparing', 'ready'],
  };

  async function updateStatus(venueId, orderId, { status, actorUserId, reason = '' }) {
    if (!TRANSITIONS[status]) throw badRequest(`Statut inconnu : ${status}.`);
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id, reference, status, payment_status FROM orders WHERE venue_id = $1 AND id = $2 FOR UPDATE', [venueId, orderId]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
      const order = rows[0];
      if (order.status === status) return order; // requête rejouée : même résultat, rien à refaire
      if (!TRANSITIONS[status].includes(order.status)) {
        throw conflict(`Passage de « ${order.status} » à « ${status} » impossible.`, 'INVALID_TRANSITION');
      }
      if (status === 'cancelled' && order.payment_status === 'paid') {
        throw forbidden('Une commande déjà payée ne peut pas être annulée : enregistrez un remboursement.', 'ORDER_PAID');
      }
      const stamps = { confirmed: 'confirmed_at', completed: 'completed_at', cancelled: 'cancelled_at' };
      const { rows: updated } = await client.query(
        `UPDATE orders SET status = $3${stamps[status] ? `, ${stamps[status]} = now()` : ''}, cancel_reason = $4, updated_at = now()
          WHERE venue_id = $1 AND id = $2 RETURNING *`,
        [venueId, orderId, status, status === 'cancelled' ? String(reason).slice(0, 300) : '']);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'order.status_changed','order',$3,$4)`,
        [venueId, actorUserId, orderId, `Commande ${order.reference} : ${order.status} → ${status}.`]);
      return updated[0];
    });
  }

  async function recordPayment(venueId, orderId, { amount, method, actorUserId, reference: externalRef = null }) {
    if (!DELIVERY_METHODS.has(method)) throw badRequest('Moyen de paiement inconnu.');
    const value = Number(amount);
    if (!Number.isInteger(value) || value <= 0) throw badRequest('Montant invalide.');
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id, reference, total_xof, payment_status FROM orders WHERE venue_id = $1 AND id = $2 FOR UPDATE', [venueId, orderId]);
      if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
      const order = rows[0];
      const { rows: paid } = await client.query(
        `SELECT COALESCE(SUM(amount_xof),0)::bigint AS total FROM payments WHERE order_id = $1 AND status = 'confirmed'`, [orderId]);
      const remaining = Number(order.total_xof) - Number(paid[0].total);
      if (value > remaining) throw badRequest(`Montant supérieur au reste dû (${remaining} F CFA).`);
      const { rows: payment } = await client.query(
        `INSERT INTO payments (venue_id, order_id, amount_xof, method, status, reference, received_by)
         VALUES ($1,$2,$3,$4,'pending',$5,$6) RETURNING *`,
        [venueId, orderId, value, method, String(externalRef || '').slice(0, 40), actorUserId]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'payment.recorded','payment',$3,$4)`,
        [venueId, actorUserId, payment[0].id, `Paiement de ${value} F CFA enregistré (${method}) pour ${order.reference}.`]);
      return { payment: payment[0], remaining: remaining - value };
    });
  }

  async function confirmPayment(venueId, paymentId, { actorUserId }) {
    return withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        `SELECT p.*, o.total_xof, o.reference AS order_reference FROM payments p JOIN orders o ON o.id = p.order_id
          WHERE p.venue_id = $1 AND p.id = $2 FOR UPDATE`, [venueId, paymentId]);
      if (!rows.length) throw notFound('Paiement introuvable.');
      if (rows[0].status === 'confirmed') return rows[0];
      if (rows[0].status !== 'pending') throw conflict('Ce paiement ne peut plus être confirmé.', 'PAYMENT_CLOSED');
      const { rows: updated } = await client.query(
        `UPDATE payments SET status = 'confirmed', confirmed_by = $3, confirmed_at = now(), updated_at = now()
          WHERE id = $1 AND venue_id = $2 RETURNING *`, [paymentId, venueId, actorUserId]);
      const { rows: sum } = await client.query(
        `SELECT COALESCE(SUM(amount_xof),0)::bigint AS total FROM payments WHERE order_id = $1 AND status = 'confirmed'`, [rows[0].order_id]);
      const paymentStatus = Number(sum[0].total) >= Number(rows[0].total_xof) ? 'paid'
        : (Number(sum[0].total) > 0 ? 'partial' : 'unpaid');
      await client.query('UPDATE orders SET payment_status = $2, updated_at = now() WHERE id = $1', [rows[0].order_id, paymentStatus]);
      await client.query(
        `INSERT INTO audit_log (venue_id, actor_id, action, entity_type, entity_id, summary)
         VALUES ($1,$2,'payment.confirmed','payment',$3,$4)`,
        [venueId, actorUserId, paymentId, `Paiement confirmé pour ${rows[0].order_reference} — statut commande : ${paymentStatus}.`]);
      return updated[0];
    });
  }

  return { createOrder, createOrderWithClient, listOrders, getOrder, updateStatus, recordPayment, confirmPayment };
}

module.exports = { createOrderService };
