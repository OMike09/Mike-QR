'use strict';

// Approvisionnements : fournisseurs, bons d'achat, réception en réserve et transfert vers la vente.
// Les réceptions et mouvements sont append-only. Chaque réception a une clé d'idempotence durable;
// le stock de réserve et le stock vendable ne sont jamais confondus.

const { badRequest, conflict, notFound } = require('../../http/http');
const { withTransaction } = require('../../db/pool');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;
const PHONE = /^[0-9+().\s-]{7,32}$/;
const MAX_QUANTITY = 100000;
const MAX_STOCK = 1000000;

function createProcurementService({ pool }) {
  const texte = (valeur, longueur = 200) => String(valeur ?? '').trim().slice(0, longueur);
  const quantite = (valeur, libelle = 'quantité') => {
    const nombre = typeof valeur === 'number' ? valeur
      : typeof valeur === 'string' && /^\d+$/.test(valeur.trim()) ? Number(valeur) : NaN;
    if (!Number.isSafeInteger(nombre) || nombre < 1 || nombre > MAX_QUANTITY) {
      throw badRequest(`La ${libelle} doit être un entier entre 1 et ${MAX_QUANTITY}.`, 'PURCHASE_QUANTITY');
    }
    return nombre;
  };
  const identifiant = (valeur, libelle) => {
    const id = String(valeur ?? '');
    if (!UUID.test(id)) throw badRequest(`${libelle} invalide.`, 'PURCHASE_ID');
    return id;
  };

  async function journaliser(db, { venueId, actor, action, entityType, entityId, summary, after, requestId = '' }) {
    await db.query(
      `INSERT INTO audit_log (venue_id, actor_id, actor_label, actor_role, action, entity_type, entity_id,
                              summary, after_data, request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
      [venueId, actor?.userId || null, actor?.displayName || 'Personnel', (actor?.roles || []).join(''),
        action, entityType, String(entityId || ''), summary, JSON.stringify(after ?? {}), requestId]);
  }

  async function lireBon(venueId, purchaseOrderId, db = pool) {
    const { rows } = await db.query(
      `SELECT po.id, po.venue_id, po.supplier_id, s.name AS supplier_name, po.status, po.reference,
              po.notes, po.created_by, po.created_at, po.ordered_at, po.received_at,
              COALESCE(jsonb_agg(jsonb_build_object(
                'id', poi.id, 'productId', poi.product_id, 'name', p.name,
                'quantityOrdered', poi.quantity_ordered, 'quantityReceived', poi.quantity_received,
                'unitCostXof', poi.unit_cost_xof, 'packSize',poi.pack_size,'packLabel',poi.pack_label
              ) ORDER BY p.name) FILTER (WHERE poi.id IS NOT NULL), '[]'::jsonb) AS items
         FROM purchase_orders po
         JOIN venue_suppliers s ON s.id = po.supplier_id AND s.venue_id = po.venue_id
         LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
         LEFT JOIN products p ON p.id = poi.product_id
        WHERE po.venue_id = $1 AND po.id = $2
        GROUP BY po.id, s.name`, [venueId, purchaseOrderId]);
    if (!rows.length) throw notFound('Bon d’achat introuvable dans cet établissement.', 'PURCHASE_ORDER_NOT_FOUND');
    return rows[0];
  }

  async function listerFournisseurs(venueId, { archives = false } = {}) {
    const { rows } = await pool.query(
      `SELECT s.id, s.venue_id, s.name, s.contact, s.phone, s.email, s.notes, s.status,
              s.created_at, s.updated_at, s.archived_at,
              (SELECT l.share_reserve FROM supplier_account_links l WHERE l.supplier_id=s.id) AS share_reserve,
              (SELECT count(*)::int FROM purchase_orders po WHERE po.supplier_id=s.id) AS purchase_orders_count
         FROM venue_suppliers s
        WHERE s.venue_id=$1 AND ($2::boolean OR s.status='active')
        ORDER BY (s.status='active') DESC, s.name`, [venueId, Boolean(archives)]);
    return rows;
  }

  async function creerFournisseur(venueId, input = {}, { actor, requestId = '' } = {}) {
    const name = texte(input.name, 120);
    const contact = texte(input.contact, 120);
    const phone = texte(input.phone, 32);
    const email = texte(input.email, 160).toLowerCase();
    const notes = texte(input.notes, 1000);
    if (name.length < 2) throw badRequest('Le nom du fournisseur doit contenir au moins 2 caractères.', 'SUPPLIER_NAME');
    if (phone && !PHONE.test(phone)) throw badRequest('Téléphone fournisseur invalide.', 'SUPPLIER_PHONE');
    if (email && !EMAIL.test(email)) throw badRequest('Adresse e-mail fournisseur invalide.', 'SUPPLIER_EMAIL');
    return withTransaction(pool, async (db) => {
      try {
        const { rows } = await db.query(
          `INSERT INTO venue_suppliers (venue_id,name,contact,phone,email,notes,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id,venue_id,name,contact,phone,email,notes,status,created_at`,
          [venueId, name, contact, phone, email, notes, actor?.userId || null]);
        const supplier = rows[0];
        await journaliser(db, { venueId, actor, action: 'supplier.created', entityType: 'supplier',
          entityId: supplier.id, summary: `Fournisseur « ${name} » ajouté.`, after: supplier, requestId });
        return supplier;
      } catch (error) {
        if (error.code === '23505') throw conflict('Un fournisseur actif porte déjà ce nom.', 'SUPPLIER_DUPLICATE');
        throw error;
      }
    });
  }

  async function modifierFournisseur(venueId, supplierId, fields = {}, { actor, requestId = '' } = {}) {
    const id = identifiant(supplierId, 'Fournisseur');
    const avant = (await pool.query(
      `SELECT id,name,contact,phone,email,notes,status FROM venue_suppliers WHERE venue_id=$1 AND id=$2`, [venueId, id])).rows[0];
    if (!avant) throw notFound('Fournisseur introuvable dans cet établissement.', 'SUPPLIER_NOT_FOUND');
    if (avant.status !== 'active') throw conflict('Un fournisseur archivé ne peut pas être modifié.', 'SUPPLIER_ARCHIVED');
    const changements = {};
    if (fields.name !== undefined) {
      changements.name = texte(fields.name, 120);
      if (changements.name.length < 2) throw badRequest('Le nom du fournisseur doit contenir au moins 2 caractères.', 'SUPPLIER_NAME');
    }
    if (fields.contact !== undefined) changements.contact = texte(fields.contact, 120);
    if (fields.phone !== undefined) {
      changements.phone = texte(fields.phone, 32);
      if (changements.phone && !PHONE.test(changements.phone)) throw badRequest('Téléphone fournisseur invalide.', 'SUPPLIER_PHONE');
    }
    if (fields.email !== undefined) {
      changements.email = texte(fields.email, 160).toLowerCase();
      if (changements.email && !EMAIL.test(changements.email)) throw badRequest('Adresse e-mail fournisseur invalide.', 'SUPPLIER_EMAIL');
    }
    if (fields.notes !== undefined) changements.notes = texte(fields.notes, 1000);
    const cles = Object.keys(changements);
    if (!cles.length) throw badRequest('Aucun champ fournisseur modifiable fourni.', 'SUPPLIER_FIELDS');
    const colonnes = { name: 'name', contact: 'contact', phone: 'phone', email: 'email', notes: 'notes' };
    const values = [venueId, id];
    const sets = cles.map((cle) => { values.push(changements[cle]); return `${colonnes[cle]}=$${values.length}`; });
    try {
      return await withTransaction(pool, async (db) => {
        const { rows } = await db.query(
          `UPDATE venue_suppliers SET ${sets.join(',')},updated_at=now()
            WHERE venue_id=$1 AND id=$2 AND status='active'
            RETURNING id,venue_id,name,contact,phone,email,notes,status,updated_at`, values);
        if (!rows.length) throw conflict('Le fournisseur a été archivé pendant la modification.', 'SUPPLIER_ARCHIVED');
        await journaliser(db, { venueId, actor, action: 'supplier.updated', entityType: 'supplier', entityId: id,
          summary: `Fournisseur « ${avant.name} » modifié.`, after: { ...avant, ...changements }, requestId });
        return rows[0];
      });
    } catch (error) {
      if (error.code === '23505') throw conflict('Un fournisseur actif porte déjà ce nom.', 'SUPPLIER_DUPLICATE');
      throw error;
    }
  }

  async function archiverFournisseur(venueId, supplierId, { actor, requestId = '' } = {}) {
    const id = identifiant(supplierId, 'Fournisseur');
    return withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `UPDATE venue_suppliers SET status='archived',archived_at=now(),updated_at=now()
          WHERE venue_id=$1 AND id=$2 AND status='active'
          RETURNING id,name,status,archived_at`, [venueId, id]);
      if (!rows.length) {
        const actuel = (await db.query('SELECT id,name,status,archived_at FROM venue_suppliers WHERE venue_id=$1 AND id=$2', [venueId, id])).rows[0];
        if (!actuel) throw notFound('Fournisseur introuvable dans cet établissement.', 'SUPPLIER_NOT_FOUND');
        if (actuel.status === 'archived') return actuel;
      }
      const supplier = rows[0];
      await journaliser(db, { venueId, actor, action: 'supplier.archived', entityType: 'supplier', entityId: id,
        summary: `Fournisseur « ${supplier.name} » archivé; les bons existants sont conservés.`, after: supplier, requestId });
      return supplier;
    });
  }

  async function listerBons(venueId, { limit = 100 } = {}) {
    const taille = Math.max(1, Math.min(200, Number(limit) || 100));
    const { rows } = await pool.query(
      `SELECT po.id, po.venue_id, po.supplier_id, s.name AS supplier_name, po.status, po.reference,
              po.notes, po.created_by, po.created_at, po.ordered_at, po.received_at,
              COALESCE(jsonb_agg(jsonb_build_object(
                'id', poi.id, 'productId', poi.product_id, 'name', p.name,
                'quantityOrdered', poi.quantity_ordered, 'quantityReceived', poi.quantity_received,
                'unitCostXof', poi.unit_cost_xof, 'packSize',poi.pack_size,'packLabel',poi.pack_label
              ) ORDER BY p.name) FILTER (WHERE poi.id IS NOT NULL), '[]'::jsonb) AS items
         FROM purchase_orders po
         JOIN venue_suppliers s ON s.id=po.supplier_id AND s.venue_id=po.venue_id
         LEFT JOIN purchase_order_items poi ON poi.purchase_order_id=po.id
         LEFT JOIN products p ON p.id=poi.product_id
        WHERE po.venue_id=$1
        GROUP BY po.id,s.name ORDER BY po.created_at DESC LIMIT $2`, [venueId, taille]);
    return rows;
  }

  async function creerBon(venueId, input = {}, { actor, requestId = '' } = {}) {
    const supplierId = identifiant(input.supplierId, 'Fournisseur');
    const reference = texte(input.reference, 80);
    const notes = texte(input.notes, 1000);
    if (reference.length < 2) throw badRequest('La référence du bon doit contenir au moins 2 caractères.', 'PURCHASE_REFERENCE');
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
      throw badRequest('Un bon doit contenir de 1 à 100 lignes.', 'PURCHASE_ITEMS');
    }
    const lignes = input.items.map((ligne) => {
      const productId = identifiant(ligne.productId, 'Produit');
      const packSize=quantite(ligne.packSize??1,'conversion du conditionnement');
      const packLabel=texte(ligne.packLabel||'unité',40);
      if(packSize>10000||!packLabel)throw badRequest('Conditionnement invalide.');
      const quantityOrdered=quantite(quantite(ligne.quantityOrdered??ligne.quantity,'nombre de conditionnements')*packSize,'quantité en unités de vente');
      const brutCout = ligne.unitCostXof ?? ligne.unit_cost_xof ?? 0;
      const unitCostXof = typeof brutCout === 'number' ? brutCout
        : typeof brutCout === 'string' && /^\d+$/.test(brutCout.trim()) ? Number(brutCout) : NaN;
      if (!Number.isSafeInteger(unitCostXof) || unitCostXof < 0 || unitCostXof > 1000000000) {
        throw badRequest('Le coût unitaire doit être un montant entier entre 0 et 1 000 000 000 FCFA.', 'PURCHASE_COST');
      }
      return { productId, quantityOrdered, unitCostXof, packSize, packLabel };
    });
    if (new Set(lignes.map((ligne) => ligne.productId)).size !== lignes.length) {
      throw badRequest('Un produit ne peut apparaître qu’une fois sur le même bon.', 'PURCHASE_DUPLICATE_PRODUCT');
    }
    return withTransaction(pool, async (db) => {
      const fournisseur = (await db.query(
        `SELECT id,name FROM venue_suppliers WHERE venue_id=$1 AND id=$2 AND status='active' FOR UPDATE`,
        [venueId, supplierId])).rows[0];
      if (!fournisseur) throw notFound('Fournisseur actif introuvable dans cet établissement.', 'SUPPLIER_NOT_FOUND');
      const productIds = lignes.map((ligne) => ligne.productId);
      const produits = (await db.query(
        `SELECT id,name,track_stock FROM products
          WHERE venue_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL FOR UPDATE`, [venueId, productIds])).rows;
      if (produits.length !== lignes.length) throw notFound('Un produit du bon est introuvable dans cet établissement.', 'PURCHASE_PRODUCT_NOT_FOUND');
      const nonSuivis = produits.filter((produit) => !produit.track_stock);
      if (nonSuivis.length) throw conflict(`Le produit « ${nonSuivis[0].name} » ne suit pas son stock.`, 'STOCK_NOT_TRACKED');
      try {
        const { rows } = await db.query(
          `INSERT INTO purchase_orders (venue_id,supplier_id,reference,notes,created_by)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`, [venueId, supplierId, reference, notes, actor?.userId || null]);
        const orderId = rows[0].id;
        for (const ligne of lignes) {
          await db.query(
            `INSERT INTO purchase_order_items (purchase_order_id,product_id,quantity_ordered,unit_cost_xof,pack_size,pack_label)
             VALUES ($1,$2,$3,$4,$5,$6)`, [orderId, ligne.productId, ligne.quantityOrdered, ligne.unitCostXof,ligne.packSize,ligne.packLabel]);
        }
        await journaliser(db, { venueId, actor, action: 'purchase_order.created', entityType: 'purchase_order', entityId: orderId,
          summary: `Bon d’achat « ${reference} » créé auprès de « ${fournisseur.name} ».`,
          after: { reference, supplierId, items: lignes }, requestId });
        return await lireBon(venueId, orderId, db);
      } catch (error) {
        if (error.code === '23505') throw conflict('Cette référence existe déjà pour un bon de cet établissement.', 'PURCHASE_REFERENCE_TAKEN');
        throw error;
      }
    });
  }

  async function marquerCommandee(venueId, purchaseOrderId, { actor, requestId = '' } = {}) {
    const id = identifiant(purchaseOrderId, 'Bon d’achat');
    return withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `SELECT id,reference,status FROM purchase_orders WHERE venue_id=$1 AND id=$2 FOR UPDATE`, [venueId, id]);
      if (!rows.length) throw notFound('Bon d’achat introuvable dans cet établissement.', 'PURCHASE_ORDER_NOT_FOUND');
      const bon = rows[0];
      if (bon.status === 'ordered') return await lireBon(venueId, id, db);
      if (bon.status !== 'draft') throw conflict('Seul un brouillon peut être marqué comme commandé.', 'PURCHASE_STATUS');
      await db.query(`UPDATE purchase_orders SET status='ordered',ordered_at=now() WHERE venue_id=$1 AND id=$2`, [venueId, id]);
      await journaliser(db, { venueId, actor, action: 'purchase_order.ordered', entityType: 'purchase_order', entityId: id,
        summary: `Bon d’achat « ${bon.reference} » marqué comme commandé.`, after: { status: 'ordered' }, requestId });
      return await lireBon(venueId, id, db);
    });
  }

  async function lireReserve(venueId) {
    const { rows } = await pool.query(
      `SELECT p.id AS product_id,p.name,p.track_stock,p.stock_quantity AS sales_quantity,
              COALESCE(r.quantity,0)::int AS reserve_quantity,r.updated_at
         FROM products p LEFT JOIN reserve_stock r ON r.venue_id=p.venue_id AND r.product_id=p.id
        WHERE p.venue_id=$1 AND p.track_stock AND p.deleted_at IS NULL
        ORDER BY p.name`, [venueId]);
    return rows;
  }

  async function lireMouvementsReserve(venueId, { productId = null, limit = 100 } = {}) {
    const taille = Math.max(1, Math.min(300, Number(limit) || 100));
    const id = productId ? identifiant(productId, 'Produit') : null;
    const { rows } = await pool.query(
      `SELECT m.id,m.product_id,p.name AS product_name,m.purchase_order_id,po.reference AS purchase_reference,
              m.purchase_receipt_id,m.delta,m.reason,m.quantity_before,m.quantity_after,m.motif,m.created_at,
              u.display_name AS actor_name
         FROM reserve_movements m JOIN products p ON p.id=m.product_id
         LEFT JOIN purchase_orders po ON po.id=m.purchase_order_id
         LEFT JOIN users u ON u.id=m.actor_id
        WHERE m.venue_id=$1 AND ($2::uuid IS NULL OR m.product_id=$2)
        ORDER BY m.created_at DESC,m.id DESC LIMIT $3`, [venueId, id, taille]);
    return rows;
  }

  async function recevoirBon(venueId, purchaseOrderId, input = {}, { actor, requestId = '' } = {}) {
    const orderId = identifiant(purchaseOrderId, 'Bon d’achat');
    const idempotencyKey = String(input.idempotencyKey ?? input.idempotency_key ?? '').trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 100) {
      throw badRequest('Une clé d’idempotence de 8 à 100 caractères est obligatoire pour la réception.', 'IDEMPOTENCY_KEY');
    }
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
      throw badRequest('Indiquez de 1 à 100 lignes reçues.', 'RECEIPT_ITEMS');
    }
    const lignes = input.items.map((ligne) => ({
      productId: identifiant(ligne.productId, 'Produit'),
      quantity: quantite(ligne.quantity, 'quantité reçue'),
    }));
    if (new Set(lignes.map((ligne) => ligne.productId)).size !== lignes.length) {
      throw badRequest('Un produit ne peut apparaître qu’une fois sur une réception.', 'RECEIPT_DUPLICATE_PRODUCT');
    }

    return withTransaction(pool, async (db) => {
      const { rows: commandes } = await db.query(
        `SELECT id,reference,status FROM purchase_orders WHERE venue_id=$1 AND id=$2 FOR UPDATE`, [venueId, orderId]);
      if (!commandes.length) throw notFound('Bon d’achat introuvable dans cet établissement.', 'PURCHASE_ORDER_NOT_FOUND');
      const bon = commandes[0];
      const { rows: deja } = await db.query(
        `SELECT id,purchase_order_id FROM purchase_receipts WHERE venue_id=$1 AND idempotency_key=$2`,
        [venueId, idempotencyKey]);
      if (deja.length) {
        if (String(deja[0].purchase_order_id) !== String(orderId)) {
          throw conflict('Cette clé d’idempotence a déjà servi pour un autre bon.', 'IDEMPOTENCY_KEY_REUSED');
        }
        return { duplicate: true, receiptId: deja[0].id, bon: await lireBon(venueId, orderId, db) };
      }
      if (!['ordered','partial'].includes(bon.status)) {
        throw conflict('Seul un bon commandé ou partiellement reçu peut être réceptionné.', 'PURCHASE_STATUS');
      }
      const { rows: inserted } = await db.query(
        `INSERT INTO purchase_receipts (venue_id,purchase_order_id,idempotency_key,received_by)
         VALUES ($1,$2,$3,$4) ON CONFLICT (venue_id,idempotency_key) DO NOTHING
         RETURNING id`, [venueId, orderId, idempotencyKey, actor?.userId || null]);
      if (!inserted.length) {
        const existante = (await db.query(
          `SELECT id,purchase_order_id FROM purchase_receipts WHERE venue_id=$1 AND idempotency_key=$2`,
          [venueId, idempotencyKey])).rows[0];
        if (String(existante.purchase_order_id) !== String(orderId)) {
          throw conflict('Cette clé d’idempotence a déjà servi pour un autre bon.', 'IDEMPOTENCY_KEY_REUSED');
        }
        return { duplicate: true, receiptId: existante.id, bon: await lireBon(venueId, orderId, db) };
      }
      const receiptId = inserted[0].id;
      const { rows: itemsBon } = await db.query(
        `SELECT poi.id,poi.product_id,poi.quantity_ordered,poi.quantity_received,poi.unit_cost_xof,p.name
           FROM purchase_order_items poi JOIN products p ON p.id=poi.product_id
          WHERE poi.purchase_order_id=$1 FOR UPDATE OF poi`, [orderId]);
      const parProduit = new Map(itemsBon.map((ligne) => [String(ligne.product_id), ligne]));
      const mouvements = [];
      for (const ligne of lignes) {
        const item = parProduit.get(String(ligne.productId));
        if (!item) throw badRequest('Un produit reçu ne figure pas sur ce bon.', 'RECEIPT_PRODUCT_NOT_ORDERED');
        const restant = Number(item.quantity_ordered) - Number(item.quantity_received);
        if (ligne.quantity > restant) {
          throw conflict(`Réception supérieure au reliquat de « ${item.name} » (${restant}).`, 'RECEIPT_EXCEEDS_ORDER');
        }
        await db.query(
          `INSERT INTO purchase_receipt_items (receipt_id,purchase_order_item_id,product_id,quantity,unit_cost_xof)
           VALUES ($1,$2,$3,$4,$5)`, [receiptId, item.id, item.product_id, ligne.quantity, item.unit_cost_xof]);
        await db.query(
          `UPDATE purchase_order_items SET quantity_received=quantity_received+$2 WHERE id=$1`, [item.id, ligne.quantity]);
        await db.query(
          `INSERT INTO reserve_stock (venue_id,product_id,quantity) VALUES ($1,$2,0)
           ON CONFLICT (venue_id,product_id) DO NOTHING`, [venueId, item.product_id]);
        const reserveAvant = Number((await db.query(
          `SELECT quantity FROM reserve_stock WHERE venue_id=$1 AND product_id=$2 FOR UPDATE`, [venueId, item.product_id])).rows[0].quantity);
        const reserveApres = reserveAvant + ligne.quantity;
        if (reserveApres > MAX_STOCK) throw conflict(`La réserve de « ${item.name} » dépasserait ${MAX_STOCK} unités.`, 'RESERVE_LIMIT');
        await db.query('UPDATE reserve_stock SET quantity=$3,updated_at=now() WHERE venue_id=$1 AND product_id=$2',
          [venueId, item.product_id, reserveApres]);
        await db.query(
          `INSERT INTO reserve_movements (venue_id,product_id,purchase_order_id,purchase_receipt_id,delta,reason,
                                          quantity_before,quantity_after,motif,actor_id)
           VALUES ($1,$2,$3,$4,$5,'purchase',$6,$7,$8,$9)`,
          [venueId, item.product_id, orderId, receiptId, ligne.quantity, reserveAvant, reserveApres,
            `Réception ${bon.reference}`, actor?.userId || null]);
        mouvements.push({ productId: item.product_id, productName: item.name, quantity: ligne.quantity,
          reserveBefore: reserveAvant, reserveAfter: reserveApres });
      }
      const { rows: totaux } = await db.query(
        `SELECT bool_and(quantity_received=quantity_ordered) AS complete
           FROM purchase_order_items WHERE purchase_order_id=$1`, [orderId]);
      const nouveauStatut = totaux[0].complete ? 'received' : 'partial';
      await db.query(
        `UPDATE purchase_orders SET status=$3::code_court,
             received_at=CASE WHEN $3::text='received' THEN COALESCE(received_at,now()) ELSE received_at END
          WHERE venue_id=$1 AND id=$2`, [venueId, orderId, nouveauStatut]);
      await journaliser(db, { venueId, actor, action: 'purchase_order.received', entityType: 'purchase_order', entityId: orderId,
        summary: `Réception enregistrée pour le bon « ${bon.reference} » (${nouveauStatut}).`,
        after: { receiptId, idempotencyKey, status: nouveauStatut, items: mouvements }, requestId });
      return { duplicate: false, receiptId, items: mouvements, bon: await lireBon(venueId, orderId, db) };
    });
  }

  async function annulerBon(venueId, purchaseOrderId, { actor, requestId = '' } = {}) {
    const id = identifiant(purchaseOrderId, 'Bon d’achat');
    return withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `SELECT id,reference,status FROM purchase_orders WHERE venue_id=$1 AND id=$2 FOR UPDATE`, [venueId, id]);
      if (!rows.length) throw notFound('Bon d’achat introuvable dans cet établissement.', 'PURCHASE_ORDER_NOT_FOUND');
      const bon = rows[0];
      if (bon.status === 'cancelled') return await lireBon(venueId, id, db);
      if (!['draft','ordered','partial'].includes(bon.status)) throw conflict('Ce bon ne peut plus être annulé.', 'PURCHASE_STATUS');
      await db.query(`UPDATE purchase_orders SET status='cancelled' WHERE venue_id=$1 AND id=$2`, [venueId, id]);
      await journaliser(db, { venueId, actor, action: 'purchase_order.cancelled', entityType: 'purchase_order', entityId: id,
        summary: `Bon d’achat « ${bon.reference} » annulé; les articles déjà reçus restent en réserve.`,
        after: { status: 'cancelled' }, requestId });
      return await lireBon(venueId, id, db);
    });
  }

  async function transfererVersVente(venueId, productId, input = {}, { actor, requestId = '' } = {}) {
    const id = identifiant(productId, 'Produit');
    const amount = quantite(input.quantity ?? input.quantite, 'quantité à transférer');
    const motif = texte(input.motif || 'Transfert de la réserve vers le stock de vente', 200);
    return withTransaction(pool, async (db) => {
      const { rows: produits } = await db.query(
        `SELECT id,name,track_stock,stock_quantity FROM products
          WHERE venue_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`, [venueId, id]);
      if (!produits.length) throw notFound('Produit introuvable dans cet établissement.', 'PURCHASE_PRODUCT_NOT_FOUND');
      const produit = produits[0];
      if (!produit.track_stock) throw conflict(`Le produit « ${produit.name} » ne suit pas son stock.`, 'STOCK_NOT_TRACKED');
      await db.query(
        `INSERT INTO reserve_stock (venue_id,product_id,quantity) VALUES ($1,$2,0)
         ON CONFLICT (venue_id,product_id) DO NOTHING`, [venueId, id]);
      const reserveAvant = Number((await db.query(
        `SELECT quantity FROM reserve_stock WHERE venue_id=$1 AND product_id=$2 FOR UPDATE`, [venueId, id])).rows[0].quantity);
      if (amount > reserveAvant) {
        throw conflict(`Réserve insuffisante pour « ${produit.name} » : ${reserveAvant} unité(s) disponible(s).`, 'RESERVE_INSUFFICIENT');
      }
      const stockAvant = Number(produit.stock_quantity);
      if (stockAvant + amount > MAX_STOCK) throw conflict(`Le stock de vente dépasserait ${MAX_STOCK} unités.`, 'STOCK_LIMIT');
      const reserveApres = reserveAvant - amount;
      const stockApres = stockAvant + amount;
      await db.query(`UPDATE reserve_stock SET quantity=$3,updated_at=now() WHERE venue_id=$1 AND product_id=$2`, [venueId, id, reserveApres]);
      await db.query(`UPDATE products SET stock_quantity=$2,updated_at=now() WHERE id=$1`, [id, stockApres]);
      await db.query(
        `INSERT INTO reserve_movements (venue_id,product_id,delta,reason,quantity_before,quantity_after,motif,actor_id)
         VALUES ($1,$2,$3,'transfer_to_sales',$4,$5,$6,$7)`, [venueId, id, -amount, reserveAvant, reserveApres, motif, actor?.userId || null]);
      await db.query(
        `INSERT INTO stock_movements (venue_id,product_id,delta,reason,created_by,quantite_avant,quantite_apres,motif)
         VALUES ($1,$2,$3,'restock',$4,$5,$6,$7)`, [venueId, id, amount, actor?.userId || null, stockAvant, stockApres, motif]);
      await journaliser(db, { venueId, actor, action: 'stock.reserve_transferred', entityType: 'product', entityId: id,
        summary: `${amount} unité(s) de « ${produit.name} » transférée(s) de la réserve vers la vente.`,
        after: { reserveBefore: reserveAvant, reserveAfter: reserveApres, salesBefore: stockAvant, salesAfter: stockApres,
          quantity: amount, motif }, requestId });
      return { productId: id, productName: produit.name, quantity: amount,
        reserveBefore: reserveAvant, reserveAfter: reserveApres, salesBefore: stockAvant, salesAfter: stockApres };
    });
  }

  async function inventorierReserve(venueId, productId, input, {actor,requestId=''}) {
    const id=identifiant(productId,'Produit');
    const {counted,expected}=input, motif=texte(input.motif,200);
    if(![counted,expected].every(n=>Number.isInteger(n)&&n>=0&&n<=MAX_STOCK)||motif.length<5)
      throw badRequest('Indiquez un comptage valide et un motif d’au moins 5 caractères.');
    return withTransaction(pool,async db=>{
      const {rows:[product]}=await db.query(`SELECT name FROM products WHERE id=$1 AND venue_id=$2 AND deleted_at IS NULL AND track_stock FOR UPDATE`,[id,venueId]);
      if(!product)throw notFound('Produit suivi introuvable.');
      await db.query(`INSERT INTO reserve_stock(venue_id,product_id,quantity) VALUES ($1,$2,0) ON CONFLICT DO NOTHING`,[venueId,id]);
      const {rows:[r]}=await db.query(`SELECT quantity FROM reserve_stock WHERE venue_id=$1 AND product_id=$2 FOR UPDATE`,[venueId,id]);
      const before=r.quantity;
      if(before!==expected)throw conflict('La réserve a changé depuis le comptage. Actualisez la page et recommencez.','RESERVE_COUNT_STALE');
      if(before===counted)return {before,after:counted,changed:false};
      await db.query(`UPDATE reserve_stock SET quantity=$3,updated_at=now() WHERE venue_id=$1 AND product_id=$2`,[venueId,id,counted]);
      await db.query(`INSERT INTO reserve_movements(venue_id,product_id,delta,reason,quantity_before,quantity_after,motif,actor_id) VALUES ($1,$2,$3,'adjustment',$4,$5,$6,$7)`,[venueId,id,counted-before,before,counted,motif,actor.userId]);
      await journaliser(db,{venueId,actor,action:'stock.reserve_count_adjusted',entityType:'product',entityId:id,summary:`Inventaire de « ${product.name} » : ${before} → ${counted}.`,after:{before,counted,motif},requestId});
      return {before,after:counted,changed:true};
    });
  }

  return { listerFournisseurs, creerFournisseur, modifierFournisseur, archiverFournisseur,
    listerBons, creerBon, lireBon, marquerCommandee, recevoirBon, annulerBon, lireReserve, lireMouvementsReserve,
    transfererVersVente, inventorierReserve };
}

module.exports = { createProcurementService };
