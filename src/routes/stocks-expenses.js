'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const { requireAuth, canAccessVenue } = require('../lib/permissions');
const { logAudit } = require('../lib/audit');

const router = express.Router();

const EXPENSE_CATEGORIES = {
  achat_boissons: 'Achat de Boissons',
  achat_marchandises: 'Achat de Marchandises',
  achat_emballages: 'Achat d’Emballages',
  glace: 'Glace & Froid', gaz: 'Gaz & Cuisine', electricite: 'Électricité & Eau', emballages: 'Emballages', entretien: 'Entretien', salaires: 'Personnel', divers: 'Divers',
  transport: 'Transport',
  fournitures: 'Fournitures',
  autres: 'Autres Dépenses',
};

function mapMerchandiseToExpenseCategory(kind) {
  if (['boissons', 'bouteilles', 'casiers', 'packs'].includes(kind)) return 'achat_boissons';
  if (kind === 'emballages') return 'achat_emballages';
  return 'achat_marchandises';
}

// Vue d'ensemble complète « Stocks et Dépenses »
router.get('/api/venues/:venueId/stocks', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }

    const [prodsRes, purchasesRes, ledgerRes, expensesRes, suppliersRes] = await Promise.all([
      query(
        `SELECT p.*, c.name AS categorie
         FROM products p
         LEFT JOIN categories c ON c.id::text = p.category_id::text
         WHERE p.venue_id = $1 AND p.archived_at IS NULL
         ORDER BY p.name ASC`,
        [String(venueId)]
      ),
      query(
        `SELECT * FROM stock_purchases WHERE venue_id = $1 ORDER BY purchase_date DESC, created_at DESC LIMIT 150`,
        [String(venueId)]
      ),
      query(
        `SELECT * FROM stock_ledger_v2 WHERE venue_id = $1 ORDER BY created_at DESC LIMIT 200`,
        [String(venueId)]
      ),
      query(
        `SELECT * FROM venue_expenses WHERE venue_id = $1 ORDER BY expense_date DESC, created_at DESC LIMIT 200`,
        [String(venueId)]
      ),
      query(
        `SELECT sp.id, sp.company_name, sp.contact_name, sp.phone
         FROM supplier_profiles sp
         JOIN supplier_venue_links svl ON svl.supplier_id = sp.id
         WHERE svl.venue_id = $1 AND svl.status = 'active' AND sp.status = 'active'
         ORDER BY sp.company_name ASC`,
        [String(venueId)]
      ),
    ]);

    const produits = prodsRes.rows.map((p) => ({
      ...p,
      reserve_quantity: Number(p.reserve_quantity || 0),
      stock_quantity: Number(p.stock_quantity || 0),
      sales_quantity: Number(p.stock_quantity || 0),
      sold_quantity_total: Number(p.sold_quantity_total || 0),
      sold_quantity: Number(p.sold_quantity_total || 0),
    }));

    const totalReserveUnits = produits.reduce((s, p) => s + p.reserve_quantity, 0);
    const totalSalesUnits = produits.reduce((s, p) => s + (p.track_stock ? p.stock_quantity : 0), 0);
    const totalSoldUnits = produits.reduce((s, p) => s + p.sold_quantity_total, 0);
    const ruptures = produits.filter((p) => p.track_stock && p.stock_quantity <= 0);
    const totalExpensesXof = expensesRes.rows.reduce((s, e) => s + Number(e.amount_xof || 0), 0);
    const totalPurchasesXof = purchasesRes.rows.reduce((s, a) => s + Number(a.total_amount_xof || 0), 0);

    return res.json({
      data: {
        resume: {
          totalReserveUnits,
          totalSalesUnits,
          totalSoldUnits,
          rupturesCount: ruptures.length,
          totalPurchasesXof,
          totalExpensesXof,
        },
        produits,
        products: produits,
        suppliers: suppliersRes.rows,
        purchases: purchasesRes.rows,
        ledger: ledgerRes.rows,
        kpis: { total_reserve_units: totalReserveUnits, total_sales_units: totalSalesUnits, total_sold_units: totalSoldUnits, out_of_stock_count: ruptures.length, total_expenses_xof: totalExpensesXof, total_purchases_xof: totalPurchasesXof },
        ruptures,
        meilleuresVentes: [...produits]
          .filter((p) => p.sold_quantity_total > 0)
          .sort((a, b) => b.sold_quantity_total - a.sold_quantity_total)
          .slice(0, 10),
        achats: purchasesRes.rows,
        mouvements: ledgerRes.rows,
        depenses: expensesRes.rows.map((e) => ({
          ...e,
          category_label: e.category === 'autres' && e.custom_category_label
            ? e.custom_category_label
            : (EXPENSE_CATEGORIES[e.category] || e.category),
        })),
        fournisseurs: suppliersRes.rows,
        categoriesDepenses: EXPENSE_CATEGORIES,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'STOCKS_LIST_ERROR' });
  }
});

// Enregistrement d'un achat de marchandises → Entrée en Réserve + Dépense automatiquement reliée (Point 4A & 4C)
router.post('/api/venues/:venueId/stocks/purchases', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.ajusterStock && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour enregistrer un achat.', code: 'FORBIDDEN' });
    }

    if (Array.isArray(req.body?.items)) {
      if (req.body.items.length !== 1) return res.status(400).json({ error: 'Un seul article par achat est pris en charge.', code: 'SINGLE_ITEM_REQUIRED' });
      const item = req.body.items[0];
      const units = Number(item.quantity) * Number(item.unitsPerPack || 1);
      const total = Number(item.lineTotalXof);
      if (!Number.isSafeInteger(units) || units <= 0 || !Number.isSafeInteger(total) || total < 0 || total % units !== 0) return res.status(400).json({ error: 'Le total doit être divisible par le nombre d’unités.', code: 'INVALID_LINE_TOTAL' });
      req.body = { ...req.body, productId: item.productId, newProductName: item.productId ? undefined : item.label, merchandiseKind: item.itemCategory, quantity: units, unitPriceXof: total / units, unitLabel: item.unitLabel };
    }
    const supplierId = String(req.body?.supplierId || '').trim() || null;
    let supplierName = String(req.body?.supplierName || '').trim();
    const productIdInput = String(req.body?.productId || '').trim();
    const newProductName = String(req.body?.newProductName || '').trim();
    const merchandiseKind = String(req.body?.merchandiseKind || 'boissons').trim();
    const quantity = Math.floor(Number(req.body?.quantity || 0));
    const unitLabel = String(req.body?.unitLabel || 'bouteille').trim().slice(0, 40) || 'bouteille';
    const unitPriceXof = Math.round(Number(req.body?.unitPriceXof ?? req.body?.unitPrice ?? 0));
    const purchaseDate = String(req.body?.purchaseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const paymentMethod = String(req.body?.paymentMethod || '').trim().slice(0, 60) || null;
    const receiptDataUrl = req.body?.receiptDataUrl ? String(req.body.receiptDataUrl) : null;
    const receiptFileName = req.body?.receiptFileName ? String(req.body.receiptFileName).slice(0, 140) : null;
    const note = String(req.body?.note || '').trim().slice(0, 500) || null;

    if (quantity <= 0 || quantity > 1000000) {
      return res.status(400).json({ error: 'La quantité achetée doit être un entier positif.', code: 'INVALID_QUANTITY' });
    }
    if (unitPriceXof < 0 || unitPriceXof > 1000000000) {
      return res.status(400).json({ error: 'Le prix unitaire est invalide.', code: 'INVALID_PRICE' });
    }

    const created = await withTransaction(async (client) => {
      if (supplierId && !supplierName) {
        const sRes = await client.query(`SELECT company_name FROM supplier_profiles WHERE id = $1 LIMIT 1`, [supplierId]);
        supplierName = sRes.rows[0]?.company_name || '';
      }
      if (!supplierName) {
        const e = new Error('Indiquez le nom du fournisseur.'); e.status = 400; e.code = 'SUPPLIER_REQUIRED'; throw e;
      }

      let product = null;
      if (productIdInput) {
        const pRes = await client.query(
          `SELECT * FROM products WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
          [productIdInput, String(venueId)]
        );
        product = pRes.rows[0];
      } else if (newProductName) {
        const newProdId = `prd-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const salePrice = Math.max(0, Math.round(Number(req.body?.salePriceXof || unitPriceXof)));
        const insP = await client.query(
          `INSERT INTO products (id, venue_id, name, price_xof, is_available, track_stock, stock_quantity, reserve_quantity, unit_label)
           VALUES ($1, $2, $3, $4, TRUE, TRUE, 0, 0, $5)
           RETURNING *`,
          [newProdId, String(venueId), newProductName, salePrice, unitLabel]
        );
        product = insP.rows[0];
      }

      if (!product) {
        const e = new Error('Sélectionnez un produit existant ou saisissez le nom du nouvel article.');
        e.status = 400; e.code = 'PRODUCT_REQUIRED'; throw e;
      }

      const totalAmountXof = quantity * unitPriceXof;
      const reserveBefore = Number(product.reserve_quantity || 0);
      const reserveAfter = reserveBefore + quantity;
      const salesBefore = Number(product.stock_quantity || 0);

      await client.query(
        `UPDATE products
         SET reserve_quantity = $1,
             track_stock = TRUE,
             unit_label = COALESCE(NULLIF($2, ''), unit_label),
             updated_at = NOW()
         WHERE id = $3`,
        [reserveAfter, unitLabel, product.id]
      );

      const purchaseId = `ach-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const purchaseRef = `ACH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const insPurchase = await client.query(
        `INSERT INTO stock_purchases (
           id, purchase_ref, venue_id, supplier_id, supplier_name,
           product_id, product_name, merchandise_kind, quantity, unit_label,
           unit_price_xof, total_amount_xof, purchase_date, payment_method,
           receipt_data_url, receipt_file_name, note, actor_user_id, actor_name
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
         RETURNING *`,
        [
          purchaseId,
          purchaseRef,
          String(venueId),
          supplierId,
          supplierName,
          product.id,
          product.name,
          merchandiseKind,
          quantity,
          unitLabel,
          unitPriceXof,
          totalAmountXof,
          purchaseDate,
          paymentMethod,
          receiptDataUrl,
          receiptFileName,
          note,
          String(req.user.id),
          req.user.display_name,
        ]
      );

      await client.query(
        `INSERT INTO stock_ledger_v2 (
           id, venue_id, product_id, product_name, movement_type,
           delta_reserve, reserve_before, reserve_after,
           delta_sales, sales_before, sales_after,
           reference_type, reference_id, reason, actor_user_id, actor_name
         )
         VALUES ($1, $2, $3, $4, 'purchase_to_reserve', $5, $6, $7, 0, $8, $8, 'purchase', $9, $10, $11, $12)`,
        [
          `slg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
          String(venueId),
          product.id,
          product.name,
          quantity,
          reserveBefore,
          reserveAfter,
          salesBefore,
          purchaseRef,
          `Achat ${purchaseRef} chez ${supplierName}`,
          String(req.user.id),
          req.user.display_name,
        ]
      );

      // Liaison automatique dans « Dépenses » pour éviter toute double saisie (Point 4C)
      const expenseId = `dep-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const expenseRef = `DEP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const expCat = mapMerchandiseToExpenseCategory(merchandiseKind);

      const insExpense = await client.query(
        `INSERT INTO venue_expenses (
           id, expense_ref, venue_id, category, amount_xof, motif,
           beneficiary_or_supplier, supplier_id, linked_purchase_id,
           expense_date, payment_method, receipt_data_url, receipt_file_name,
           actor_user_id, actor_name
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING *`,
        [
          expenseId,
          expenseRef,
          String(venueId),
          expCat,
          totalAmountXof,
          `Achat de stock (${purchaseRef}) : ${quantity} ${unitLabel} × ${product.name}`,
          supplierName,
          supplierId,
          purchaseId,
          purchaseDate,
          paymentMethod,
          receiptDataUrl,
          receiptFileName,
          String(req.user.id),
          req.user.display_name,
        ]
      );

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'stock.purchase',
        entityType: 'stock_purchase',
        entityId: purchaseId,
        summary: `Achat ${purchaseRef} : +${quantity} ${unitLabel} de ${product.name} en réserve (${totalAmountXof.toLocaleString('fr-FR')} FCFA)`,
      });

      return {
        purchase: insPurchase.rows[0],
        expense: insExpense.rows[0],
        product: {
          id: product.id,
          name: product.name,
          reserve_quantity: reserveAfter,
          stock_quantity: salesBefore,
        },
      };
    });

    return res.status(201).json({ data: created });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'PURCHASE_CREATE_ERROR' });
  }
});

// Transfert traçable de la Réserve vers le Stock de Vente disponible dans « Mes Produits » (Point 4B)
async function executeReserveToSalesTransfer({ venueId, productId, quantity, note, actor }) {
  const qty = Math.floor(Number(quantity || 0));
  if (!Number.isFinite(qty) || qty <= 0) {
    const e = new Error('La quantité à transférer doit être supérieure à zéro.');
    e.status = 400; e.code = 'INVALID_QUANTITY'; throw e;
  }

  return withTransaction(async (client) => {
    const pRes = await client.query(
      `SELECT * FROM products WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
      [String(productId), String(venueId)]
    );
    const prod = pRes.rows[0];
    if (!prod) {
      const e = new Error('Produit introuvable.'); e.status = 404; e.code = 'PRODUCT_NOT_FOUND'; throw e;
    }

    const reserveBefore = Number(prod.reserve_quantity || 0);
    const salesBefore = Number(prod.stock_quantity || 0);
    if (qty > reserveBefore) {
      const e = new Error(
        `Transfert refusé : vous demandez ${qty} ${prod.unit_label || 'unité(s)'}, mais la réserve n’en contient que ${reserveBefore}. Aucun stock artificiel ne peut être créé.`
      );
      e.status = 409; e.code = 'INSUFFICIENT_RESERVE'; throw e;
    }

    const reserveAfter = reserveBefore - qty;
    const salesAfter = salesBefore + qty;

    const up = await client.query(
      `UPDATE products
       SET reserve_quantity = $1,
           stock_quantity = $2,
           track_stock = TRUE,
           is_available = TRUE,
           updated_at = NOW()
       WHERE id = $3
       RETURNING *`,
      [reserveAfter, salesAfter, prod.id]
    );

    const movId = `slg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    await client.query(
      `INSERT INTO stock_ledger_v2 (
         id, venue_id, product_id, product_name, movement_type,
         delta_reserve, reserve_before, reserve_after,
         delta_sales, sales_before, sales_after,
         reference_type, reference_id, reason, actor_user_id, actor_name
       )
       VALUES ($1, $2, $3, $4, 'transfer_reserve_to_sales', $5, $6, $7, $8, $9, $10, 'transfer', $1, $11, $12, $13)`,
      [
        movId,
        String(venueId),
        prod.id,
        prod.name,
        -qty,
        reserveBefore,
        reserveAfter,
        qty,
        salesBefore,
        salesAfter,
        String(note || 'Mise à disposition pour la vente depuis la réserve').slice(0, 300),
        String(actor.id),
        actor.display_name,
      ]
    );

    await logAudit({
      client,
      venueId,
      actor,
      action: 'stock.transfer_reserve_to_sales',
      entityType: 'product',
      entityId: prod.id,
      summary: `Transfert réserve → vente sur « ${prod.name} » : ${qty} ${prod.unit_label || 'unité(s)'} (Réserve : ${reserveBefore} → ${reserveAfter} ; Vente : ${salesBefore} → ${salesAfter})`,
    });

    return {
      product: up.rows[0],
      reserveBefore,
      reserveAfter,
      afterReserve: reserveAfter,
      salesBefore,
      salesAfter,
      afterSales: salesAfter,
      transferred: qty,
    };
  });
}

router.post('/api/venues/:venueId/stocks/transfer-to-sales', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.transfererReserve && !req.peut?.ajusterStock && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour transférer depuis la réserve.', code: 'FORBIDDEN' });
    }
    const out = await executeReserveToSalesTransfer({
      venueId,
      productId: req.body?.productId,
      quantity: req.body?.quantity,
      note: req.body?.note,
      actor: req.user,
    });
    return res.json({ data: out });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'TRANSFER_ERROR' });
  }
});

// Route compatible /api/venues/:venueId/reserve/:productId/transfer
router.post('/api/venues/:venueId/reserve/:productId/transfer', requireAuth, async (req, res) => {
  try {
    const { venueId, productId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.transfererReserve && !req.peut?.ajusterStock && !req.user.is_platform_admin) return res.status(403).json({ error: 'Permission insuffisante.' });
    const out = await executeReserveToSalesTransfer({
      venueId,
      productId,
      quantity: req.body?.quantity,
      note: req.body?.note,
      actor: req.user,
    });
    return res.json({ data: out });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'TRANSFER_ERROR' });
  }
});

// Inventaire physique & correction justifiée (avec motif obligatoire)
router.post('/api/venues/:venueId/stocks/inventory-adjustment', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.ajusterStock && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour ajuster un inventaire.', code: 'FORBIDDEN' });
    }

    const productId = String(req.body?.productId || '').trim();
    const target = req.body?.target === 'sales' ? 'sales' : 'reserve';
    const countedQuantity = Math.floor(Number(req.body?.countedQuantity));
    const reason = String(req.body?.reason || req.body?.motif || '').trim();

    if (!productId) return res.status(400).json({ error: 'Produit requis.', code: 'PRODUCT_REQUIRED' });
    if (!Number.isFinite(countedQuantity) || countedQuantity < 0 || countedQuantity > 1000000) {
      return res.status(400).json({ error: 'Quantité inventoriée invalide.', code: 'INVALID_QUANTITY' });
    }
    if (reason.length < 4) {
      return res.status(400).json({ error: 'Un motif de justification est obligatoire pour tout ajustement d’inventaire.', code: 'REASON_REQUIRED' });
    }

    const result = await withTransaction(async (client) => {
      const pRes = await client.query(
        `SELECT * FROM products WHERE id = $1 AND venue_id = $2 FOR UPDATE`,
        [productId, String(venueId)]
      );
      const prod = pRes.rows[0];
      if (!prod) { const e = new Error('Produit introuvable.'); e.status = 404; throw e; }

      const reserveBefore = Number(prod.reserve_quantity || 0);
      const salesBefore = Number(prod.stock_quantity || 0);
      const reserveAfter = target === 'reserve' ? countedQuantity : reserveBefore;
      const salesAfter = target === 'sales' ? countedQuantity : salesBefore;
      const deltaReserve = reserveAfter - reserveBefore;
      const deltaSales = salesAfter - salesBefore;

      const up = await client.query(
        `UPDATE products
         SET reserve_quantity = $1, stock_quantity = $2, track_stock = TRUE, updated_at = NOW()
         WHERE id = $3 RETURNING *`,
        [reserveAfter, salesAfter, prod.id]
      );

      await client.query(
        `INSERT INTO stock_ledger_v2 (
           id, venue_id, product_id, product_name, movement_type,
           delta_reserve, reserve_before, reserve_after,
           delta_sales, sales_before, sales_after,
           reference_type, reason, actor_user_id, actor_name
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'inventory', $12, $13, $14)`,
        [
          `slg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
          String(venueId),
          prod.id,
          prod.name,
          target === 'reserve' ? 'physical_inventory_reserve' : 'physical_inventory_sales',
          deltaReserve,
          reserveBefore,
          reserveAfter,
          deltaSales,
          salesBefore,
          salesAfter,
          reason,
          String(req.user.id),
          req.user.display_name,
        ]
      );

      await logAudit({
        client,
        venueId,
        actor: req.user,
        action: 'stock.inventory_adjustment',
        entityType: 'product',
        entityId: prod.id,
        summary: `Inventaire physique (${target === 'reserve' ? 'Réserve' : 'Stock de Vente'}) sur « ${prod.name} » → ${countedQuantity} (${reason})`,
      });

      return { product: up.rows[0], deltaReserve, deltaSales };
    });

    return res.json({ data: result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'INVENTORY_ERROR' });
  }
});

// Historique des mouvements d'un produit spécifique
router.get('/api/venues/:venueId/stocks/:productId', requireAuth, async (req, res) => {
  if (!(await canAccessVenue(req.user, req.params.venueId, req.permissions))) {
    return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
  }
  const rows = await query(
    `SELECT * FROM stock_ledger_v2 WHERE venue_id = $1 AND product_id = $2 ORDER BY created_at DESC LIMIT 100`,
    [String(req.params.venueId), String(req.params.productId)]
  );
  return res.json({ data: { mouvements: rows.rows } });
});

// Enregistrement d'une dépense hors achat direct + Rapports par période et catégorie (Point 4C)
router.post('/api/venues/:venueId/expenses', requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }
    if (!req.peut?.ajusterStock && !req.user.is_platform_admin) {
      return res.status(403).json({ error: 'Permission insuffisante pour enregistrer une dépense.', code: 'FORBIDDEN' });
    }

    const category = String(req.body?.category || 'autres').trim();
    if (!EXPENSE_CATEGORIES[category]) {
      return res.status(400).json({ error: 'Catégorie de dépense invalide.', code: 'INVALID_CATEGORY' });
    }
    const customCategoryLabel = category === 'autres'
      ? String(req.body?.customCategoryLabel || '').trim().slice(0, 80) || null
      : null;
    const amountXof = Math.round(Number(req.body?.amountXof ?? req.body?.amount ?? 0));
    const motif = String(req.body?.motif || req.body?.title || '').trim();
    const beneficiary = String(req.body?.beneficiary || req.body?.supplierName || 'Non précisé').trim();
    const expenseDate = String(req.body?.expenseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const paymentMethod = String(req.body?.paymentMethod || '').trim().slice(0, 60) || null;
    const receiptDataUrl = req.body?.receiptDataUrl ? String(req.body.receiptDataUrl) : null;
    const receiptFileName = req.body?.receiptFileName ? String(req.body.receiptFileName).slice(0, 140) : null;

    if (!Number.isFinite(amountXof) || amountXof <= 0) {
      return res.status(400).json({ error: 'Le montant de la dépense doit être supérieur à zéro.', code: 'INVALID_AMOUNT' });
    }
    if (motif.length < 3) {
      return res.status(400).json({ error: 'Précisez le motif de la dépense.', code: 'MOTIF_REQUIRED' });
    }
    if (beneficiary.length < 2) {
      return res.status(400).json({ error: 'Indiquez le fournisseur ou le bénéficiaire.', code: 'BENEFICIARY_REQUIRED' });
    }

    if (req.body?.linkedPurchaseId) {
      const dup = await query(`SELECT 1 FROM venue_expenses WHERE linked_purchase_id = $1 LIMIT 1`, [String(req.body.linkedPurchaseId)]);
      if (dup.rows.length) {
        return res.status(409).json({
          error: 'Cet achat de stock est déjà enregistré automatiquement dans les dépenses.',
          code: 'PURCHASE_ALREADY_EXPENSED',
        });
      }
    }

    const id = `dep-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const ref = `DEP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const ins = await query(
      `INSERT INTO venue_expenses (
         id, expense_ref, venue_id, category, custom_category_label,
         amount_xof, motif, beneficiary_or_supplier, expense_date,
         payment_method, receipt_data_url, receipt_file_name,
         actor_user_id, actor_name
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        id,
        ref,
        String(venueId),
        category,
        customCategoryLabel,
        amountXof,
        motif,
        beneficiary,
        expenseDate,
        paymentMethod,
        receiptDataUrl,
        receiptFileName,
        String(req.user.id),
        req.user.display_name,
      ]
    );

    await logAudit({
      venueId,
      actor: req.user,
      action: 'expense.create',
      entityType: 'expense',
      entityId: id,
      summary: `Dépense ${ref} (${EXPENSE_CATEGORIES[category]}) : ${amountXof.toLocaleString('fr-FR')} FCFA — ${motif}`,
    });

    return res.status(201).json({ data: { expense: ins.rows[0] } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'EXPENSE_CREATE_ERROR' });
  }
});

router.get(['/api/venues/:venueId/expenses/report', '/api/venues/:venueId/expenses'], requireAuth, async (req, res) => {
  try {
    const { venueId } = req.params;
    if (!(await canAccessVenue(req.user, venueId, req.permissions))) {
      return res.status(403).json({ error: 'Accès non autorisé.', code: 'FORBIDDEN' });
    }

    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || '').slice(0, 10);
    const category = String(req.query.category || '').trim();
    const params = [String(venueId)];
    const clauses = [`venue_id = $1`];

    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      params.push(from);
      clauses.push(`expense_date >= $${params.length}::date`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      params.push(to);
      clauses.push(`expense_date <= $${params.length}::date`);
    }
    if (category === 'achat_stock') clauses.push(`linked_purchase_id IS NOT NULL`);
    else if (category && category !== 'toutes') {
      params.push(category);
      clauses.push(`category = $${params.length}`);
    }

    const [rowsRes, byCatRes] = await Promise.all([
      query(
        `SELECT * FROM venue_expenses WHERE ${clauses.join(' AND ')} ORDER BY expense_date DESC, created_at DESC LIMIT 500`,
        params
      ),
      query(
        `SELECT category, COUNT(*)::int AS count, COALESCE(SUM(amount_xof), 0)::bigint AS total_xof
         FROM venue_expenses
         WHERE ${clauses.join(' AND ')}
         GROUP BY category
         ORDER BY total_xof DESC`,
        params
      ),
    ]);

    const totalXof = byCatRes.rows.reduce((s, r) => s + Number(r.total_xof || 0), 0);
    const parCategorie = byCatRes.rows.map((r) => ({
      category: r.category,
      label: EXPENSE_CATEGORIES[r.category] || r.category,
      count: Number(r.count || 0),
      total_xof: Number(r.total_xof || 0),
    }));

    if (req.query.format === 'csv') {
      const lines = ['Reference,Date,Categorie,Beneficiaire,Motif,Montant_FCFA,Responsable'];
      for (const e of rowsRes.rows) {
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        lines.push([
          esc(e.expense_ref),
          esc(String(e.expense_date).slice(0, 10)),
          esc(EXPENSE_CATEGORIES[e.category] || e.category),
          esc(e.beneficiary_or_supplier),
          esc(e.motif),
          Number(e.amount_xof || 0),
          esc(e.actor_name),
        ].join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="depenses-${venueId}.csv"`);
      return res.send(lines.join('\n'));
    }

    return res.json({
      data: {
        totalXof,
        expenses: rowsRes.rows,
        parCategorie,
        depenses: rowsRes.rows.map((e) => ({
          ...e,
          category_label: e.category === 'autres' && e.custom_category_label
            ? e.custom_category_label
            : (EXPENSE_CATEGORIES[e.category] || e.category),
        })),
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'EXPENSE_REPORT_ERROR' });
  }
});

module.exports = { router, executeReserveToSalesTransfer };
