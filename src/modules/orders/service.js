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
const { compositionKit, fusionnerCompositions } = require('./composition-kits76.cjs');
const { libelleTable } = require('../tables/libelle');

const DELIVERY_METHODS = new Set(['cash', 'mobile_money', 'card', 'transfer', 'other']);

function createOrderService({ pool, stock = null }) {
  // Le numéro lisible (CMD-00001) et la référence sont attribués par la BASE (déclencheur de la
  // migration 011), par établissement et sous verrou : deux commandes simultanées ne peuvent pas
  // recevoir le même numéro, et aucun code ne peut imposer une référence.
  async function create(client, { venueId, items, servicePointId, qrCodeId, customerName, customerPhone, customerNote,
    createdBy, idempotencyKey }) {
    // Un rejeu doit être reconnu AVANT de relire la disponibilité/quantité : après la vente de la
    // dernière unité, le stock vaut zéro, mais la même clé doit toujours renvoyer la commande déjà
    // créée et ne jamais répondre « stock insuffisant » ni tenter une deuxième déduction.
    if (idempotencyKey) {
      const existante = await client.query(
        'SELECT * FROM orders WHERE venue_id = $1 AND idempotency_key = $2 LIMIT 1', [venueId, idempotencyKey]);
      if (existante.rows.length) return { order: existante.rows[0], duplicated: true, lines: [] };
    }
    if (!Array.isArray(items) || !items.length) throw badRequest('La commande doit contenir au moins un article.');
    if (items.length > 60) throw badRequest('Trop d’articles dans une même commande (60 maximum).');

    // Verrouiller la table avant insertion : les clés étrangères prennent sinon deux verrous
    // partagés que les transactions concurrentes tentent ensuite toutes deux de promouvoir.
    if (servicePointId) {
      const { rows: table } = await client.query(`SELECT is_active, deleted_at FROM service_points WHERE id=$1 AND venue_id=$2 FOR NO KEY UPDATE`, [servicePointId,venueId]);
      if (!table.length || table[0].deleted_at) throw badRequest('La table indiquée n’existe plus dans cet établissement.', 'TABLE_NOT_FOUND');
      if (!table[0].is_active) throw conflict('Cette table est désactivée : aucune nouvelle commande n’est acceptée.', 'TABLE_DISABLED');
    }

    // Lignes : on relit prix et nom EN BASE. Un prix envoyé par le client est ignoré.
    const ids = [...new Set(items.map((item) => String(item.productId || '')))];
    const { rows: products } = await client.query(
      `SELECT p.id, p.name, p.price_xof, p.is_available, p.track_stock, p.stock_quantity,
              p.service_mode, c.service_mode AS category_service_mode
         FROM products p LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.venue_id = $1 AND p.id = ANY($2::uuid[]) AND p.deleted_at IS NULL`, [venueId, ids]);
    const byId = new Map(products.map((product) => [product.id, product]));

    const { rows: formules76 } = await client.query('SELECT produit_id,type,taille,boisson_imposee FROM kit78_formules_effectives WHERE venue_id=$1 AND produit_id=ANY($2::uuid[])', [venueId,ids]);
    const parProduit76 = new Map(formules76.map(f => [f.produit_id,{type:f.type,taille:f.taille,boissonImposee:f.boisson_imposee}]));
    const boissons76 = formules76.length ? (await client.query('SELECT id,nom FROM kit76_boissons WHERE venue_id=$1 AND activer', [venueId])).rows : [];
    const catalogue76 = new Map(boissons76.map(b=>[b.id,b]));
    const lines = items.map((item) => {
      const product = byId.get(String(item.productId));
      if (!product) throw badRequest('Un article de la commande n’existe pas dans cet établissement.');
      if (!product.is_available) throw conflict(`« ${product.name} » n’est plus disponible.`, 'PRODUCT_UNAVAILABLE');
      const quantity = Number(item.quantity);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw badRequest('Quantité invalide (1 à 50).');
      if (product.track_stock && product.stock_quantity < quantity) {
        throw conflict(`Stock insuffisant pour « ${product.name} ».`, 'INSUFFICIENT_STOCK');
      }
      const mode = product.service_mode && product.service_mode !== ''
        ? product.service_mode
        : (product.category_service_mode && product.category_service_mode !== '' ? product.category_service_mode : 'prepared');
      let kit76;
      try { kit76 = compositionKit(parProduit76.get(product.id), quantity, item.bouteillesKit, catalogue76); }
      catch (e) { if(e instanceof RangeError) throw badRequest(e.message, 'KIT_COMPOSITION'); throw e; }
      return { product, quantity, note: kit76?.preparation ?? String(item.note || '').slice(0, 200), serviceMode: mode, kit76 };
    });

    const stock76 = fusionnerCompositions(lines.map(l=>l.kit76));
    const kitNote76 = lines.filter(l=>l.kit76).map(l=>`[KIT] ${l.quantity} × ${l.product.name} — ${l.note}`).join(' ; ');
    if(kitNote76) customerNote = [kitNote76, customerNote].filter(Boolean).join(' | ');
    const subtotal = lines.reduce((sum, line) => sum + line.product.price_xof * line.quantity, 0);

    // Parcours de service déduit des articles : si UN SEUL article demande une préparation, la
    // commande est préparée. Une boisson seule suit le parcours direct (servie tout de suite).
    const modes = new Set(lines.map((line) => line.serviceMode));
    const serviceMode = modes.has('prepared') ? 'prepared' : 'direct';

    // Point de reprise : sans SAVEPOINT, une violation d'unicité (double envoi) laisserait la
    // transaction entière en échec et la relecture de la commande existante serait impossible.
    await client.query('SAVEPOINT commande');
    let order;
    try {
      const { rows } = await client.query(
        // Le numéro et le libellé de table sont GRAVÉS avec la commande (migration 025) : le
        // personnel, le gérant et le PDG les lisent depuis la commande elle-même, et un renommage
        // ultérieur de la table ne réécrit pas l'historique.
        `INSERT INTO orders (venue_id, reference, idempotency_key, service_point_id, qr_code_id,
                             customer_name, customer_phone, customer_note, subtotal_xof, total_xof, created_by, service_mode,
                             table_number, table_label)
         SELECT $1,'',$2,$3,$4,$5,$6,$7,$8,$8,$9,$10, sp.number, sp.label
           FROM (SELECT 1) AS un
           LEFT JOIN service_points sp ON sp.id = $3::uuid
         RETURNING *`,
        [venueId, idempotencyKey, servicePointId || null, qrCodeId || null,
          String(customerName || '').slice(0, 120), String(customerPhone || '').slice(0, 30),
          String(customerNote || '').slice(0, 500), subtotal, createdBy, serviceMode]);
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

    if(Object.keys(stock76).length){
      try { await client.query('SELECT kit76_reserver($1,$2,$3::jsonb)',[venueId,order.id,JSON.stringify(stock76)]); }
      catch(e){if(e.code==='P0001'&&e.message.startsWith('Stock insuffisant')) throw conflict('Une boisson du kit est épuisée. Actualisez les choix.', 'KIT_STOCK');throw e;}
    }
    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price_xof, quantity, line_total_xof, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [order.id, line.product.id, line.product.name, line.product.price_xof, line.quantity,
          line.product.price_xof * line.quantity, line.note]);
    }
    // Sortie de stock : DANS la transaction de la commande. La condition `stock_quantity >= quantité`
    // et le verrou de ligne empêchent deux ventes simultanées de survendre le même article.
    if (stock) await stock.reserver(client, { venueId, lignes: lines, orderId: order.id, acteurId: createdBy });

    // La table n'est occupée QUE par une commande réellement enregistrée : un simple scan ne
    // change rien. Table désactivée ou archivée : la commande est refusée ici, en base.
    if (servicePointId) {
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
       VALUES ($1,$2,'order.received','order',$3,$4)`,
      [venueId, createdBy, order.id,
        `Commande ${order.reference} reçue du menu QR (${lines.length} ligne(s), ${subtotal} F CFA).`]);
    // Historique : l'état initial est enregistré, avec l'origine (client du QR ou personnel).
    await client.query(
      `INSERT INTO order_status_history (venue_id, order_id, status, from_status, payment_status, actor_id, actor_label, source)
       VALUES ($1,$2,'pending',NULL,$3,$4,$5,$6)`,
      [venueId, order.id, order.payment_status, createdBy,
        createdBy ? 'Personnel' : 'Client (QR)', createdBy ? 'staff' : 'public']);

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
              o.customer_name,
              COALESCE(o.table_label, sp.label) AS table_label,
              COALESCE(o.table_number, sp.number) AS table_number,
              (SELECT count(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS item_count
         FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE o.venue_id = $1 AND ($2::text IS NULL OR o.status = $2)
        ORDER BY o.created_at DESC LIMIT $3`, [venueId, status, Math.min(500, Number(limit))]);
    return rows.map((l) => ({ ...l, table_label: libelleTable(l.table_label, l.table_number) }));
  }

  async function getOrder(venueId, orderId) {
    const { rows } = await pool.query(
      `SELECT o.*,
              COALESCE(o.table_label, sp.label) AS table_label,
              COALESCE(o.table_number, sp.number) AS table_number
         FROM orders o LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE o.venue_id = $1 AND o.id = $2`, [venueId, orderId]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.');
    const { rows: items } = await pool.query(
      `SELECT id, product_name, unit_price_xof, quantity, line_total_xof, note FROM order_items WHERE order_id = $1 ORDER BY id`, [orderId]);
    return { ...rows[0], items };
  }

  // Deux parcours coexistent, choisis par produit (ou par catégorie) :
  //   • DIRECT   : Nouvelle → Service confirmé → Payée et terminée   (+ Annulée)
  //   • PRÉPARÉ  : Nouvelle → En préparation → Prête → Servie → Payée et terminée (+ Annulée)
  // `confirmed` reste une transition valide vers `preparing` et `served` : les commandes déjà
  // en cours avant la phase 6.5 continuent de fonctionner, et un « OK, servi » direct est permis
  // depuis l'état accepté.
  const TRANSITIONS = {
    confirmed: ['pending'],
    preparing: ['confirmed', 'pending'],
    ready: ['preparing', 'confirmed'],
    served: ['ready', 'confirmed'],
    // `completed` n'existe QUE si la commande est réellement payée : la règle est vérifiée plus bas,
    // parce que « servir » et « payer » sont deux faits distincts.
    completed: ['served', 'confirmed', 'ready'],
    cancelled: ['pending', 'confirmed', 'preparing', 'ready'],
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
      // Service ≠ paiement. On ne clôture que ce qui est soldé : espèces encaissées, Wave/Orange
      // Money confirmés, ou paiement enregistré par un membre autorisé. Jamais de « Payée » déduite
      // du seul fait que le plat est servi.
      if (status === 'completed' && order.payment_status !== 'paid') {
        throw conflict('Cette commande n’est pas encore payée : encaissez le règlement avant de la clôturer.',
          'PAYMENT_REQUIRED');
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

  async function refuserSecondEncaissement(client, orderId) {
    const { rowCount } = await client.query('SELECT 1 FROM cash_receipts WHERE order_id=$1', [orderId]);
    if (rowCount) throw conflict('Cette commande possède déjà un reçu de caisse.', 'ORDER_ALREADY_RECEIPTED');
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
      await refuserSecondEncaissement(client, orderId);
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
      await refuserSecondEncaissement(client, rows[0].order_id);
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

// ================================================================= phase 5 : traitement en salle
  //
  // Toutes les fonctions ci-dessous travaillent DANS l'établissement (venue_id), dans une
  // transaction, avec verrou de ligne sur la commande, et écrivent l'historique + le journal.
  //
  // Séparation stricte : `status` (vie en salle) et `payment_status` (argent) ne se déduisent
  // jamais l'un de l'autre. « Validée et payée » exige les deux, constatés en base.

  const STATUTS = {
    pending:    { libelle: 'Nouvelle',                    suivant: ['confirmed', 'cancelled'] },
    confirmed:  { libelle: 'Acceptée',                    suivant: ['preparing', 'cancelled'] },
    preparing:  { libelle: 'En préparation',              suivant: ['ready', 'cancelled'] },
    ready:      { libelle: 'Prête',                       suivant: ['served', 'cancelled'] },
    served:     { libelle: 'Servie / remise au client',   suivant: ['completed'] },
    completed:  { libelle: 'Terminée',                    suivant: [] },
    refused:    { libelle: 'Refusée',                     suivant: [] },
    cancelled:  { libelle: 'Annulée',                     suivant: [] },
  };

  // Description des deux parcours, utilisée par l'interface pour n'afficher QUE les actions utiles.
  const PARCOURS = {
    direct: { libelle: 'Service direct', etapes: ['pending', 'confirmed', 'completed'],
      actionPrincipale: 'confirmed', libelleAction: 'OK, servi' },
    prepared: { libelle: 'Préparation', etapes: ['pending', 'confirmed', 'preparing', 'ready', 'served', 'completed'],
      actionPrincipale: 'preparing', libelleAction: 'Lancer la préparation' },
  };

  const PAIEMENTS = {
    unpaid: { libelle: 'Non encaissée' },
    partial: { libelle: 'Partiellement payée' },
    paid: { libelle: 'Payé(es)' },
    refunded: { libelle: 'Remboursée' },
  };

  /** Référence lisible : numéro + code de l'établissement (deux établissements ont chacun CMD-00001). */
  function referenceAffichee(ligne) {
    if (!ligne) return '';
    if (ligne.order_number == null && /^[A-Z0-9]{8}$/.test(ligne.reference || '')) return ligne.reference;
    const numero = ligne.order_number !== null && ligne.order_number !== undefined
      ? `CMD-${String(ligne.order_number).padStart(5, '0')}` : ligne.reference;
    return ligne.venue_code ? `${numero} · ${ligne.venue_code}` : numero;
  }

  async function journaliser(client, { venueId, orderId, status, fromStatus = null, paymentStatus = null,
    actorId = null, actorLabel = '', reason = '', source = 'staff' }) {
    await client.query(
      `INSERT INTO order_status_history (venue_id, order_id, status, from_status, payment_status, actor_id, actor_label, reason, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [venueId, orderId, status, fromStatus, paymentStatus, actorId, String(actorLabel || '').slice(0, 120),
        String(reason || '').slice(0, 300), source]);
  }

  async function auditTraite(client, { venueId, actorId, actorLabel, action, orderId, summary, result = 'success' }) {
    await client.query(
      `INSERT INTO audit_log (venue_id, actor_id, actor_label, action, entity_type, entity_id, summary, result)
       VALUES ($1,$2,$3,$4,'order',$5,$6,$7)`,
      [venueId, actorId, String(actorLabel || '').slice(0, 120), action, orderId,
        String(summary).slice(0, 500), result]);
  }

  const PAIEMENT_EFFECTIF = `(CASE WHEN cr.order_id IS NOT NULL AND o.status IN ('served','completed') AND o.payment_status <> 'refunded' THEN 'paid' ELSE o.payment_status END)`;

  /** Colonnes communes à toutes les listes de commandes (référence affichable incluse). */
  const COLONNES = `
    o.id, o.reference, o.order_number, o.status, ${PAIEMENT_EFFECTIF} AS payment_status, o.subtotal_xof, o.total_xof,
    o.customer_name, o.customer_phone, o.customer_note, o.created_at, o.updated_at,
    o.accepted_at, o.refused_at, o.refusal_reason, o.served_at, o.cancelled_at, o.cancel_reason,
    o.service_point_id,
    COALESCE(o.table_label, sp.label) AS table_label,
    COALESCE(o.table_number, sp.number) AS table_number, o.service_mode,
    v.slug AS venue_slug, upper(substr(v.slug, 1, 6)) AS venue_code,
    (SELECT count(*)::int FROM order_items oi WHERE oi.order_id = o.id) AS lignes,
    (SELECT count(*)::int FROM order_items oi WHERE oi.order_id = o.id
       AND oi.unavailable_reported_at IS NOT NULL) AS produits_indisponibles,
    CASE WHEN ${PAIEMENT_EFFECTIF} = 'paid' AND cr.order_id IS NOT NULL THEN cr.amount_xof ELSE
      (SELECT COALESCE(sum(p.amount_xof),0)::bigint FROM payments p WHERE p.order_id = o.id AND p.status = 'confirmed') END AS montant_paye,
    cr.received_at AS recu_caisse_le, cr.received_by AS recu_caisse_par,
    (SELECT COALESCE(json_agg(json_build_object(
        'id', oi.id, 'nom', oi.product_name, 'prix_unitaire', oi.unit_price_xof,
        'quantite', oi.quantity, 'total', oi.line_total_xof, 'note', oi.note,
        'indisponible', oi.unavailable_reported_at IS NOT NULL,
        'motif_indisponible', oi.unavailable_reason)
        ORDER BY oi.id), '[]'::json) FROM order_items oi WHERE oi.order_id = o.id) AS articles,
    o.accepted_by, o.refused_by, o.served_by,
    (SELECT u.display_name FROM users u WHERE u.id = o.accepted_by) AS acceptee_par_nom,
    (SELECT u.display_name FROM users u WHERE u.id = o.refused_by) AS refusee_par_nom,
    (SELECT u.display_name FROM users u WHERE u.id = o.served_by) AS servie_par_nom`;

  const JOINTURES = `
    FROM orders o
    JOIN venues v ON v.id = o.venue_id
    LEFT JOIN service_points sp ON sp.id = o.service_point_id
    LEFT JOIN cash_receipts cr ON cr.order_id = o.id AND cr.venue_id = o.venue_id`;

  /** Enrichit une ligne : référence affichée, libellés de statut, moyens de paiement confirmés. */
  async function enrichir(lignes) {
    if (!lignes.length) return lignes;
    const ids = lignes.map((ligne) => ligne.id);
    const { rows: paiements } = await pool.query(
      `SELECT p.order_id, p.method, p.amount_xof, p.status, p.reference, p.confirmed_at,
              uc.display_name AS confirme_par
         FROM payments p LEFT JOIN users uc ON uc.id = p.confirmed_by
        WHERE p.order_id = ANY($1::uuid[]) ORDER BY p.created_at`, [ids]);
    const { rows: confirmations } = await pool.query(
      `SELECT o.id, u.display_name AS validee_par, o.updated_at
         FROM orders o LEFT JOIN users u ON u.id = o.accepted_by WHERE o.id = ANY($1::uuid[])`, [ids]);
    const parCommande = new Map();
    for (const paiement of paiements) {
      if (!parCommande.has(paiement.order_id)) parCommande.set(paiement.order_id, []);
      parCommande.get(paiement.order_id).push(paiement);
    }
    const confirmationsPar = new Map(confirmations.map((ligne) => [ligne.id, ligne]));
    return lignes.map((ligne) => {
      const paiementsCommande = parCommande.get(ligne.id) || [];
      const confirmes = paiementsCommande.filter((p) => p.status === 'confirmed');
      // `articles` (phase 5, en français) et `items` (forme historique de l'API) : les deux
      // désignent la même liste, pour ne casser aucun client existant.
      const articles = ligne.articles || [];
      return {
        ...ligne,
        items: articles.map((article) => ({
          id: article.id, product_name: article.nom, unit_price_xof: article.prix_unitaire,
          quantity: article.quantite, line_total_xof: article.total, note: article.note,
        })),
        reference_affichee: referenceAffichee(ligne),
        statut_libelle: (STATUTS[ligne.status] || {}).libelle || ligne.status,
        paiement_libelle: (PAIEMENTS[ligne.payment_status] || {}).libelle || ligne.payment_status,
        statuts_suivants: (STATUTS[ligne.status] || {}).suivant || [],
        paiements: paiementsCommande,
        moyens_paiement: [...new Set(confirmes.map((p) => p.method))],
        acceptee_par: ligne.accepted_by ? { id: ligne.accepted_by, nom: ligne.acceptee_par_nom } : null,
        refusee_par: ligne.refused_by ? { id: ligne.refused_by, nom: ligne.refusee_par_nom } : null,
        servie_par: ligne.served_by ? { id: ligne.served_by, nom: ligne.servie_par_nom } : null,
        validee_par: confirmationsPar.get(ligne.id)?.validee_par || null,
        est_validee_payee: Boolean(ligne.accepted_at) && ligne.payment_status === 'paid'
          && (confirmes.length > 0 || Boolean(ligne.recu_caisse_le)),
      };
    });
  }

  const estTerminee = (ligne) => ['served', 'completed', 'refused', 'cancelled'].includes(ligne.status);

  /**
   * « Nouvelles commandes » : tout ce qui demande encore un traitement (nouvelle, acceptée,
   * en préparation, prête). Les commandes terminées, refusées ou annulées n'y figurent pas.
   */
  async function nouvelles(venueId, { limit = 100 } = {}) {
    const { rows } = await pool.query(
      `SELECT ${COLONNES} ${JOINTURES}
        WHERE o.venue_id = $1 AND o.status IN ('pending','confirmed','preparing','ready')
        ORDER BY CASE o.status WHEN 'pending' THEN 0 WHEN 'confirmed' THEN 1 WHEN 'preparing' THEN 2 ELSE 3 END,
                 o.created_at ASC LIMIT $2`, [venueId, Math.min(200, Number(limit) || 100)]);
    return enrichir(rows);
  }

  /**
   * Commandes servies dont le paiement n'est pas soldé : elles ne sont plus « à traiter » (le
   * service est fait) mais restent à encaisser. Sans cette liste, l'argent ne pourrait plus être
   * enregistré après la remise au client.
   */
  async function aEncaisser(venueId, { limit = 100 } = {}) {
    const { rows } = await pool.query(
      `SELECT ${COLONNES} ${JOINTURES}
        WHERE o.venue_id = $1 AND o.status IN ('served','completed')
          AND ${PAIEMENT_EFFECTIF} IN ('unpaid','partial')
        ORDER BY o.served_at ASC NULLS LAST, o.created_at ASC LIMIT $2`,
      [venueId, Math.min(200, Number(limit) || 100)]);
    return enrichir(rows);
  }

  async function compter(venueId) {
    const { rows } = await pool.query(
      `SELECT count(*) FILTER (WHERE status = 'pending')::int AS nouvelles,
              count(*) FILTER (WHERE status = 'confirmed')::int AS acceptees,
              count(*) FILTER (WHERE status = 'preparing')::int AS en_preparation,
              count(*) FILTER (WHERE status = 'ready')::int AS pretes,
              count(*) FILTER (WHERE status IN ('pending','confirmed','preparing','ready'))::int AS a_traiter,
              count(*) FILTER (WHERE status = 'refused')::int AS refusees,
              count(*) FILTER (WHERE payment_status = 'unpaid' AND status NOT IN ('refused','cancelled'))::int AS impayees
         FROM orders WHERE venue_id = $1`, [venueId]);
    return rows[0];
  }

  /**
   * « Commandes validées et payées » : la commande a été acceptée par une personne identifiée,
   * elle a été servie (statut), ET le paiement est confirmé (payment_status='paid' +
   * au moins un paiement confirmé). Un simple clic ne suffit pas : les trois faits sont en base.
   */
  async function valideesPayees(venueId, { limit = 100, depuis = null, jusqua = null } = {}) {
    const { rows } = await pool.query(
      `SELECT ${COLONNES} ${JOINTURES}
        WHERE o.venue_id = $1 AND o.status IN ('served','completed') AND ${PAIEMENT_EFFECTIF} = 'paid'
          AND o.accepted_at IS NOT NULL
          AND (cr.order_id IS NOT NULL OR EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'confirmed'))
          AND ($2::timestamptz IS NULL OR o.created_at >= $2::timestamptz)
          AND ($3::timestamptz IS NULL OR o.created_at <= $3::timestamptz)
        ORDER BY o.served_at DESC NULLS LAST, o.created_at DESC LIMIT $4`,
      [venueId, depuis, jusqua, Math.min(200, Number(limit) || 100)]);
    return enrichir(rows);
  }

  /** Historique : recherche et filtres, sans jamais mélanger avec les commandes à traiter. */
  async function historique(venueId, options = {}) {
    const { q = '', statut = '', paiement = '', table = '', date = '', depuis = null, jusqua = null,
      limite = 100, page = 1 } = options;
    const conditions = ['o.venue_id = $1'];
    const valeurs = [venueId];
    // Ajoute une condition en poussant ses valeurs ; les index sont calculés, jamais écrits à la main.
    const condition = (gabarit, ...parametres) => {
      const placeholders = parametres.map((valeur) => { valeurs.push(valeur); return `$${valeurs.length}`; });
      let index = 0;
      conditions.push(gabarit.replace(/\?/g, () => placeholders[index++]));
    };

    const texte = String(q || '').trim();
    if (texte) {
      if (/^\d{1,9}$/.test(texte)) {
        condition('(o.order_number = ?::bigint OR o.reference ILIKE ?)', Number(texte), `%${texte}%`);
      } else {
        condition('(o.reference ILIKE ? OR o.customer_name ILIKE ? OR o.customer_phone ILIKE ?)',
          `%${texte}%`, `%${texte}%`, `%${texte}%`);
      }
    }
    const liste = (valeur) => String(valeur || '').split(',').map((v) => v.trim()).filter(Boolean);
    const statuts = liste(statut);
    if (statuts.length) condition('o.status = ANY(?::text[])', statuts);
    const paiements = liste(paiement);
    if (paiements.length) condition(`${PAIEMENT_EFFECTIF} = ANY(?::text[])`, paiements);

    if (table) {
      const valeur = String(table).trim();
      if (/^\d+$/.test(valeur)) condition('sp.number = ?::int', Number(valeur));
      if (!/^\d+$/.test(valeur)) condition('(sp.label ILIKE ? OR sp.id::text = ?)', `%${valeur}%`, valeur);
    }
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw badRequest('Date invalide (format AAAA-MM-JJ).', 'DATE_INVALID');
      condition("o.created_at >= ?::date AND o.created_at < (?::date + interval '1 day')", date, date);
    }
    if (depuis) condition('o.created_at >= ?::timestamptz', depuis);
    if (jusqua) condition('o.created_at <= ?::timestamptz', jusqua);

    const taille = Math.min(200, Math.max(1, Number(limite) || 100));
    const numeroPage = Math.max(1, Number(page) || 1);
    const saut = (numeroPage - 1) * taille;
    const where = `WHERE ${conditions.join(' AND ')}`;
    const { rows } = await pool.query(
      `SELECT ${COLONNES} ${JOINTURES} ${where} ORDER BY o.created_at DESC, o.order_number DESC
        LIMIT $${valeurs.length + 1} OFFSET $${valeurs.length + 2}`, [...valeurs, taille, saut]);
    const { rows: total } = await pool.query(`SELECT count(*)::int AS n ${JOINTURES} ${where}`, valeurs);
    return { commandes: await enrichir(rows), total: total[0].n, page: numeroPage, taille,
      pages: Math.max(1, Math.ceil(total[0].n / taille)) };
  }

  async function detail(venueId, orderId) {
    const { rows } = await pool.query(
      `SELECT ${COLONNES}, o.idempotency_key ${JOINTURES} WHERE o.venue_id = $1 AND o.id = $2`, [venueId, orderId]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
    const [commande] = await enrichir(rows);
    const { rows: journal } = await pool.query(
      `SELECT h.status, h.from_status, h.payment_status, h.actor_id, h.actor_label, h.reason, h.source, h.created_at
         FROM order_status_history h WHERE h.order_id = $1 ORDER BY h.created_at, h.id`, [orderId]);
    const { rows: audit } = await pool.query(
      `SELECT occurred_at, action, actor_label, summary, result FROM audit_log
        WHERE entity_type = 'order' AND entity_id = $1 ORDER BY occurred_at, id`, [orderId]);
    return { ...commande, historique: journal, journal: audit };
  }

  /** Verrou + chargement : une seule fonction pour toutes les actions de traitement. */
  async function chargerVerrou(client, venueId, orderId) {
    const { rows } = await client.query(
      `SELECT o.*, v.slug, upper(substr(v.slug, 1, 6)) AS venue_code FROM orders o JOIN venues v ON v.id = o.venue_id
        WHERE o.venue_id = $1 AND o.id = $2 FOR UPDATE OF o`, [venueId, orderId]);
    if (!rows.length) throw notFound('Commande introuvable dans cet établissement.', 'ORDER_NOT_FOUND');
    return rows[0];
  }

  /** Acceptation : nouvelle → acceptée. Idempotent (accepter deux fois ne change rien). */
  async function accepter(venueId, orderId, { actorId, actorLabel = '' }) {
    return withTransaction(pool, async (client) => {
      const commande = await chargerVerrou(client, venueId, orderId);
      if (commande.status === 'confirmed') return { ...commande, deja: true };
      if (commande.status !== 'pending') {
        throw conflict(`Une commande « ${(STATUTS[commande.status] || {}).libelle || commande.status} » ne peut pas être acceptée.`, 'INVALID_TRANSITION');
      }
      const { rows } = await client.query(
        `UPDATE orders SET status = 'confirmed', accepted_at = now(), accepted_by = $3, updated_at = now()
          WHERE venue_id = $1 AND id = $2 RETURNING *`, [venueId, orderId, actorId]);
      await journaliser(client, { venueId, orderId, status: 'confirmed', fromStatus: 'pending',
        actorId, actorLabel, reason: 'Commande acceptée.' });
      await auditTraite(client, { venueId, actorId, actorLabel, action: 'order.accepted', orderId,
        summary: `Commande ${referenceAffichee(commande)} acceptée.` });
      return { ...rows[0], reference_affichee: referenceAffichee({ ...commande, ...rows[0] }) };
    });
  }

  /** Refus : motif obligatoire, statut « refusée », historique et journal conservés. */
  async function refuser(venueId, orderId, { actorId, actorLabel = '', reason = '' }) {
    const motif = String(reason || '').trim();
    if (motif.length < 4) throw badRequest('Indiquez le motif du refus (4 caractères minimum).', 'REFUSAL_REASON');
    return withTransaction(pool, async (client) => {
      const commande = await chargerVerrou(client, venueId, orderId);
      if (commande.status === 'refused') return { ...commande, deja: true };
      if (!['pending', 'confirmed'].includes(commande.status)) {
        throw conflict('Seule une commande nouvelle ou acceptée peut être refusée.', 'INVALID_TRANSITION');
      }
      if (commande.payment_status === 'paid') {
        throw forbidden('Cette commande est déjà payée : enregistrez un remboursement, ne la refusez pas.', 'ORDER_PAID');
      }
      const { rows } = await client.query(
        `UPDATE orders SET status = 'refused', refused_at = now(), refused_by = $3, refusal_reason = $4,
                updated_at = now()
          WHERE venue_id = $1 AND id = $2 RETURNING *`, [venueId, orderId, actorId, motif.slice(0, 300)]);
      // Refus = la marchandise n'est pas vendue : le stock revient, comme pour une annulation.
      if (stock) await stock.restituer(client, { venueId, orderId, acteurId: actorId, motif });
      await client.query('SELECT kit76_restituer($1,$2)',[venueId,orderId]);
      await journaliser(client, { venueId, orderId, status: 'refused', fromStatus: commande.status,
        actorId, actorLabel, reason: motif });
      await auditTraite(client, { venueId, actorId, actorLabel, action: 'order.refused', orderId,
        summary: `Commande ${referenceAffichee(commande)} refusée : ${motif}` });
      return { ...rows[0], reference_affichee: referenceAffichee(commande) };
    });
  }

  /**
   * Changement de statut du cycle de vie. Les transitions autorisées sont explicites ; aucun
   * retour en arrière, sauf annulation par une personne qui en a le droit.
   */
  // Même logique que TRANSITIONS, pour les actions du personnel : le parcours direct peut être
  // conclu depuis l'état accepté (une boisson servie tout de suite), le parcours préparé passe
  // par toutes les étapes. `completed` exige un paiement réel (vérifié ci-dessous).
  const CYCLE = {
    preparing: ['confirmed'], ready: ['preparing', 'confirmed'],
    served: ['ready', 'confirmed'], completed: ['served', 'ready', 'confirmed'],
  };

  async function avancer(venueId, orderId, { status, actorId, actorLabel = '', reason = '' }) {
    if (!CYCLE[status]) throw badRequest(`Statut inconnu pour cette action : ${status}.`, 'STATUS_INVALID');
    return withTransaction(pool, async (client) => {
      const commande = await chargerVerrou(client, venueId, orderId);
      if (commande.status === status) return { ...commande, deja: true };
      if (!CYCLE[status].includes(commande.status)) {
        throw conflict(`Passage de « ${(STATUTS[commande.status] || {}).libelle || commande.status} » à « ${STATUTS[status].libelle} » impossible.`, 'INVALID_TRANSITION');
      }
      // Service ≠ paiement : on ne clôture que ce qui est soldé.
      if (status === 'completed' && commande.payment_status !== 'paid') {
        throw conflict('Cette commande n’est pas encore payée : encaissez le règlement avant de la clôturer.',
          'PAYMENT_REQUIRED');
      }
      const horodatage = status === 'served' ? ', served_at = now(), served_by = $4' : '';
      const parametres = status === 'served' ? [venueId, orderId, status, actorId] : [venueId, orderId, status];
      await client.query(
        `UPDATE orders SET status = $3${horodatage}, updated_at = now()
          WHERE venue_id = $1 AND id = $2`, parametres);
      // Les paramètres changent selon le statut : on relit pour renvoyer l'état exact.
      const { rows: finales } = await client.query('SELECT * FROM orders WHERE venue_id = $1 AND id = $2', [venueId, orderId]);
      await journaliser(client, { venueId, orderId, status, fromStatus: commande.status, actorId, actorLabel,
        reason: reason || `Passage à « ${STATUTS[status].libelle} ».` });
      await auditTraite(client, { venueId, actorId, actorLabel, action: `order.${status}`, orderId,
        summary: `Commande ${referenceAffichee(commande)} : ${(STATUTS[commande.status] || {}).libelle} → ${STATUTS[status].libelle}.` });
      return { ...finales[0], reference_affichee: referenceAffichee(commande) };
    });
  }

  /**
   * Signalement d'un produit indisponible : la ligne est marquée, le total est RECALCULÉ sans
   * elle (le client ne paie pas ce qui n'est pas servi), et tout est conservé dans l'historique.
   * Refusé si un paiement confirmé existe déjà (il faudrait un remboursement).
   */
  async function signalerIndisponible(venueId, orderId, itemId, { actorId, actorLabel = '', reason = '' }) {
    return withTransaction(pool, async (client) => {
      const commande = await chargerVerrou(client, venueId, orderId);
      if (['refused', 'cancelled', 'completed'].includes(commande.status)) {
        throw conflict('Cette commande est close : le signalement n’est plus possible.', 'ORDER_CLOSED');
      }
      const { rows: paiement } = await client.query(
        `SELECT COALESCE(sum(amount_xof),0)::bigint AS total FROM payments WHERE order_id = $1 AND status = 'confirmed'`, [orderId]);
      if (Number(paiement[0].total) > 0) {
        throw conflict('Un paiement est déjà confirmé sur cette commande : enregistrez un remboursement.', 'PAYMENT_ALREADY_CONFIRMED');
      }
      const { rows: ligne } = await client.query(
        `SELECT id, product_name, quantity, unit_price_xof, line_total_xof, unavailable_reported_at
           FROM order_items WHERE id = $1 AND order_id = $2`, [itemId, orderId]);
      if (!ligne.length) throw notFound('Article introuvable dans cette commande.', 'ITEM_NOT_FOUND');
      if (ligne[0].unavailable_reported_at) return { deja: true, item_id: itemId };

      await client.query(
        `UPDATE order_items SET unavailable_reported_at = now(), unavailable_reason = $3, unavailable_by = $4
          WHERE id = $1 AND order_id = $2`, [itemId, orderId, String(reason || '').slice(0, 200), actorId]);
      const { rows: totaux } = await client.query(
        `SELECT COALESCE(sum(line_total_xof) FILTER (WHERE unavailable_reported_at IS NULL), 0)::bigint AS total
           FROM order_items WHERE order_id = $1`, [orderId]);
      const nouveauTotal = Number(totaux[0].total);
      await client.query('UPDATE orders SET subtotal_xof = $3, total_xof = $3, updated_at = now() WHERE venue_id = $1 AND id = $2',
        [venueId, orderId, nouveauTotal]);
      await journaliser(client, { venueId, orderId, status: commande.status, fromStatus: commande.status,
        actorId, actorLabel, reason: `Produit indisponible : ${ligne[0].product_name} (${ligne[0].line_total_xof} F CFA retirés).` });
      await auditTraite(client, { venueId, actorId, actorLabel, action: 'order.item_unavailable', orderId,
        summary: `Commande ${referenceAffichee(commande)} : « ${ligne[0].product_name} » signalé indisponible ; total ${nouveauTotal} F CFA.` });
      return { deja: false, item_id: itemId, produit: ligne[0].product_name, total: nouveauTotal,
        retire: Number(ligne[0].line_total_xof) };
    });
  }

  /** Annulation : réservée à qui possède la permission, jamais sur une commande payée. */
  async function annuler(venueId, orderId, { actorId, actorLabel = '', reason = '' }) {
    // Le stock est restitué dans la MÊME transaction que l'annulation (voir plus bas).
    const motif = String(reason || '').trim();
    if (motif.length < 4) throw badRequest('Indiquez le motif de l’annulation (4 caractères minimum).', 'CANCEL_REASON');
    return withTransaction(pool, async (client) => {
      const commande = await chargerVerrou(client, venueId, orderId);
      if (['cancelled', 'refused', 'completed'].includes(commande.status)) {
        throw conflict('Cette commande ne peut plus être annulée.', 'INVALID_TRANSITION');
      }
      if (commande.payment_status === 'paid') {
        throw forbidden('Commande payée : enregistrez un remboursement.', 'ORDER_PAID');
      }
      await client.query(
        `UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $3, updated_at = now()
          WHERE venue_id = $1 AND id = $2`, [venueId, orderId, motif.slice(0, 300)]);
      // Une commande annulée ne doit pas déduire définitivement du stock : on RESTITUE ici, dans la
      // même transaction. L'opération est idempotente (une seule restitution par commande).
      if (stock) await stock.restituer(client, { venueId, orderId, acteurId: actorId, motif });
      await client.query('SELECT kit76_restituer($1,$2)',[venueId,orderId]);
      await journaliser(client, { venueId, orderId, status: 'cancelled', fromStatus: commande.status,
        actorId, actorLabel, reason: motif });
      await auditTraite(client, { venueId, actorId, actorLabel, action: 'order.cancelled', orderId,
        summary: `Commande ${referenceAffichee(commande)} annulée : ${motif}` });
      return { id: orderId, status: 'cancelled', reference_affichee: referenceAffichee(commande) };
    });
  }

  /** Historique d'une table : TOUTES ses commandes, y compris celles des occupations passées. */
  async function commandesDeTable(venueId, tableId, { limit = 100 } = {}) {
    const { rows } = await pool.query(
      `SELECT ${COLONNES} ${JOINTURES}
        WHERE o.venue_id = $1 AND o.service_point_id = $2
        ORDER BY o.created_at DESC LIMIT $3`, [venueId, tableId, Math.min(200, Number(limit) || 100)]);
    return enrichir(rows);
  }

  /** Fusion d'une table : montants réels, nombre de commandes actives, dette exacte. */
  async function additionDeTable(venueId, tableId) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS commandes,
              count(*) FILTER (WHERE status IN ('pending','confirmed','preparing','ready','served'))::int AS actives,
              count(*) FILTER (WHERE status IN ('refused','cancelled'))::int AS closes,
              COALESCE(sum(total_xof) FILTER (WHERE status NOT IN ('refused','cancelled')),0)::bigint AS montant,
              COALESCE(sum(total_xof) FILTER (WHERE payment_status <> 'paid' AND status NOT IN ('refused','cancelled')),0)::bigint AS reste_du
         FROM orders WHERE venue_id = $1 AND service_point_id = $2`, [venueId, tableId]);
    return rows[0];
  }

  /** Annonces depuis un curseur : ce que l'écran n'a pas encore vu (coupure réseau comprise). */
  async function annonces(venueId, { since = null, afterId = null, limit = 50 } = {}) {
    const { rows } = await pool.query(
      `SELECT a.order_id, a.created_at, to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at, o.reference, o.order_number, o.status, o.total_xof,
              COALESCE(o.table_label, sp.label) AS table_label, o.customer_name
         FROM order_announcements a
         JOIN orders o ON o.id = a.order_id
         LEFT JOIN service_points sp ON sp.id = o.service_point_id
        WHERE a.venue_id = $1 AND ($2::timestamptz IS NULL OR a.created_at > $2::timestamptz OR (a.created_at=$2::timestamptz AND a.order_id>$4::uuid))
        ORDER BY a.created_at ASC,a.order_id ASC LIMIT $3`, [venueId, since, Math.min(200, Number(limit) || 50),afterId]);
    return rows.map((ligne) => ({ ...ligne, reference_affichee: referenceAffichee(ligne) }));
  }

  return { createOrder, createOrderWithClient, listOrders, getOrder, updateStatus, recordPayment, confirmPayment,
    STATUTS, PAIEMENTS, PARCOURS, referenceAffichee, nouvelles, aEncaisser, compter, valideesPayees, historique, detail,
    accepter, refuser, avancer, signalerIndisponible, annuler, commandesDeTable, additionDeTable, annonces,
    estTerminee };

}

module.exports = { createOrderService };
