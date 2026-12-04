'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const { generateOrderCode, generatePublicToken } = require('../lib/crypto-auth');
const { buildPublicSettings, getAllSettingsMap } = require('../lib/settings');
const {
  broadcastVenueEvent,
  notifyVenueOrderPush,
  initSseResponse,
  sendSseEvent,
  addToMapSet,
  qrAnnouncementStreams,
} = require('../lib/realtime');

const router = express.Router();

async function resolveQrCode(code) {
  const qrRes = await query(
    `SELECT qr.*, v.name AS venue_name, v.venue_type, v.logo_url, v.cover_url, v.theme,
            v.status AS venue_status, v.ordering_enabled, v.stock_display, v.stock_visible,
            v.phone_required, v.allow_berth_table,
            sp.table_number, sp.label AS table_label, sp.is_active AS table_active
     FROM qr_codes qr
     JOIN venues v ON v.id::text = qr.venue_id::text
     LEFT JOIN service_points sp ON sp.id::text = qr.service_point_id::text
     WHERE qr.public_code = $1
     LIMIT 1`,
    [String(code || '').trim()]
  );
  return qrRes.rows[0] || null;
}

router.get('/api/public/qr/:code', async (req, res) => {
  try {
    const qr = await resolveQrCode(req.params.code);
    if (!qr || !qr.is_active || qr.venue_status !== 'active') {
      return res.status(404).json({ error: 'Ce QR code n’est plus actif ou n’existe pas.', code: 'QR_INACTIVE' });
    }
    if (qr.service_point_id && qr.table_active === false) {
      return res.status(403).json({ error: 'Cette table est momentanément fermée au service.', code: 'TABLE_DISABLED' });
    }

    // Enregistrement anonyme du scan
    const visitorSeed = `${req.ip || ''}|${req.headers['user-agent'] || ''}|${qr.id}`;
    const visitorHash = crypto.createHash('sha256').update(visitorSeed).digest('hex').slice(0, 24);
    await query(
      `INSERT INTO qr_scans (id, qr_code_id, venue_id, service_point_id, visitor_hash)
       VALUES ($1, $2, $3, $4, $5)`,
      [`scn-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, qr.id, qr.venue_id, qr.service_point_id || null, visitorHash]
    );
    await query(
      `UPDATE qr_codes SET scans_count = COALESCE(scans_count, 0) + 1, last_scan_at = NOW() WHERE id = $1`,
      [qr.id]
    );

    const [publicSettings, settingsMap, catsRes, prodsRes, reservedRes, annRes] = await Promise.all([
      buildPublicSettings(),
      getAllSettingsMap(),
      query(
        `SELECT id, name, description, image_url, sort_order
         FROM categories
         WHERE venue_id = $1 AND is_active = TRUE AND archived_at IS NULL
         ORDER BY sort_order ASC, created_at ASC`,
        [qr.venue_id]
      ),
      query(
        `SELECT * FROM products
         WHERE venue_id = $1 AND archived_at IS NULL
         ORDER BY created_at ASC`,
        [qr.venue_id]
      ),
      query(
        `SELECT oi.product_id, COALESCE(SUM(oi.quantity), 0)::int AS reserved_qty
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         WHERE o.venue_id = $1 AND o.status IN ('pending', 'confirmed', 'preparing', 'ready') AND o.stock_deducted = FALSE
         GROUP BY oi.product_id`,
        [qr.venue_id]
      ),
      query(
        `SELECT id, title, body, content_format, image_url AS "imageUrl", video_url AS "videoUrl",
                link_url AS "linkUrl", cta_label AS "ctaLabel", published_at AS "publishedAt"
         FROM announcements
         WHERE status = 'published' AND audience IN ('all', 'clients')
         ORDER BY published_at DESC LIMIT 5`
      ),
    ]);

    const reservedMap = new Map(reservedRes.rows.map((r) => [String(r.product_id), Number(r.reserved_qty) || 0]));
    const globalStockVisible = settingsMap['features.stock_visible'] !== false;
    const venueStockVisible = globalStockVisible && qr.stock_visible !== false;

    const formatProduct = (p, catName) => {
      const reserved = reservedMap.get(String(p.id)) || 0;
      const effectiveRemaining = p.track_stock ? Math.max(0, Number(p.stock_quantity || 0) - reserved) : null;
      const available = Boolean(p.is_available) && (!p.track_stock || effectiveRemaining > 0);
      const showExactQty = venueStockVisible && Boolean(p.stock_visible) && Boolean(p.track_stock);
      return {
        id: p.id,
        name: p.name,
        description: p.description || '',
        price: Number(p.price_xof || 0),
        price_xof: Number(p.price_xof || 0),
        imageUrl: p.image_url || null,
        image_url: p.image_url || null,
        category: catName || 'Carte',
        available,
        stockSuivi: Boolean(p.track_stock),
        restant: p.track_stock ? effectiveRemaining : null,
        stockVisible: showExactQty,
        stockLabel: showExactQty && effectiveRemaining !== null
          ? (effectiveRemaining > 0 ? `Il en reste ${effectiveRemaining}` : 'Rupture de stock')
          : null,
        stock: p.track_stock ? {
          mode: showExactQty ? 'exact' : 'boolean',
          restant: effectiveRemaining,
          visible: showExactQty,
        } : null,
      };
    };

    const categoriesMap = new Map();
    for (const c of catsRes.rows) {
      categoriesMap.set(String(c.id), {
        id: c.id,
        name: c.name,
        description: c.description || '',
        imageUrl: c.image_url || null,
        products: [],
      });
    }
    const uncategorized = { id: 'autres', name: 'Autres', description: '', products: [] };
    const flatMenu = [];

    for (const p of prodsRes.rows) {
      const cat = categoriesMap.get(String(p.category_id || ''));
      const formatted = formatProduct(p, cat ? cat.name : 'Autres');
      flatMenu.push(formatted);
      if (cat) cat.products.push(formatted);
      else uncategorized.products.push(formatted);
    }

    const categories = [...categoriesMap.values()].filter((c) => c.products.length > 0);
    if (uncategorized.products.length > 0) categories.push(uncategorized);

    const clientColors = publicSettings.interfaces?.client?.couleurs || {};
    const clientFontSizePx = Number(publicSettings.clientFontSizePx) || 20;

    return res.json({
      data: {
        venue: {
          id: qr.venue_id,
          name: qr.venue_name,
          type: qr.venue_type,
          logoUrl: qr.logo_url || null,
          coverUrl: qr.cover_url || null,
          theme: qr.theme || 'vert_blanc',
          orderingEnabled: Boolean(qr.ordering_enabled),
          phoneRequired: settingsMap['orders.phone_required'] !== false && qr.phone_required !== false,
          clientFontSizePx,
          charte: {
            accentColor: clientColors.accent_color || publicSettings.accentColor,
            backgroundColor: clientColors.background_color || publicSettings.backgroundColor,
            priceColor: clientColors.price_color || publicSettings.priceColor,
            surfaceColor: clientColors.surface_color || publicSettings.surfaceColor,
            textColor: clientColors.text_color || publicSettings.textColor,
            headingColor: clientColors.heading_color || publicSettings.headingColor,
            quantityColor: publicSettings.stockQuantityColor,
            quantitySize: publicSettings.stockQuantitySize,
            quantityStyle: publicSettings.stockQuantityStyle,
            clientFontSizePx,
            fontSizePx: clientFontSizePx,
          },
        },
        table: qr.service_point_id
          ? { id: qr.service_point_id, number: qr.table_number, label: qr.table_label || `TABLE ${String(qr.table_number || 1).padStart(2, '0')}` }
          : null,
        categories,
        menu: flatMenu,
        announcements: annRes.rows,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'PUBLIC_MENU_ERROR' });
  }
});

router.get('/api/public/qr/:code/announcements/events', async (req, res) => {
  initSseResponse(req, res);
  const cleanup = addToMapSet(qrAnnouncementStreams, req.params.code, res);
  req.on('close', cleanup);
  const annRes = await query(
    `SELECT id, title, body, content_format, image_url AS "imageUrl", video_url AS "videoUrl",
            link_url AS "linkUrl", cta_label AS "ctaLabel", published_at AS "publishedAt"
     FROM announcements
     WHERE status = 'published' AND audience IN ('all', 'clients')
     ORDER BY published_at DESC LIMIT 5`
  ).catch(() => ({ rows: [] }));
  sendSseEvent(res, 'annonces', annRes.rows);
});

router.post('/api/public/qr/:code/announcements/:id/read', async (req, res) => {
  const readerKey = `guest:${crypto.createHash('sha1').update(`${req.ip}|${req.headers['user-agent']}`).digest('hex').slice(0, 16)}`;
  await query(
    `INSERT INTO announcement_reads (announcement_id, reader_key) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.params.id, readerKey]
  ).catch(() => {});
  res.json({ data: { ok: true } });
});

// Création d'une commande client avec numéro unique à 8 caractères alphanumériques (Point 1B)
router.post('/api/public/qr/:code/orders', async (req, res) => {
  try {
    const qr = await resolveQrCode(req.params.code);
    if (!qr || !qr.is_active || qr.venue_status !== 'active') {
      return res.status(404).json({ error: 'Ce QR code est invalide ou désactivé.', code: 'QR_INACTIVE' });
    }
    if (!qr.ordering_enabled) {
      return res.status(403).json({ error: 'Le service des commandes est momentanément fermé.', code: 'ORDERING_CLOSED' });
    }
    if (!qr.service_point_id && qr.allow_berth_table === false) {
      return res.status(403).json({ error: 'Veuillez scanner le QR code posé sur votre table.', code: 'TABLE_QR_REQUIRED' });
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!rawItems.length) {
      return res.status(400).json({ error: 'Votre panier est vide.', code: 'EMPTY_CART' });
    }

    const customerPhone = String(req.body?.customerPhone || req.body?.telephone || req.body?.phone || '').trim();
    const customerName = String(req.body?.customerName || req.body?.nom || req.body?.name || '').trim() || 'Client';
    const customerNote = String(req.body?.customerNote || req.body?.note || '').trim().slice(0, 400) || null;
    const idempotencyKey = String(
      req.body?.idempotencyKey || req.headers['idempotency-key'] || req.body?.cleIdempotence || ''
    ).trim().slice(0, 120) || null;

    const settingsMap = await getAllSettingsMap();
    const phoneRequired = settingsMap['orders.phone_required'] !== false && qr.phone_required !== false;
    if (phoneRequired && customerPhone.replace(/[^0-9]/g, '').length < 8) {
      return res.status(400).json({
        error: 'Veuillez indiquer un numéro de téléphone valide (au moins 8 chiffres).',
        code: 'PHONE_REQUIRED',
      });
    }

    const result = await withTransaction(async (client) => {
      // Protection d'idempotence : un double clic réseau renvoie exactement la même commande
      if (idempotencyKey) {
        const existingRes = await client.query(
          `SELECT * FROM orders WHERE venue_id = $1 AND idempotency_key = $2 LIMIT 1`,
          [qr.venue_id, idempotencyKey]
        );
        if (existingRes.rows.length) {
          const ex = existingRes.rows[0];
          return {
            alreadyExisted: true,
            order: {
              ...ex,
              number: ex.order_code,
              total: ex.total_xof,
              trackingToken: ex.tracking_token,
            },
            orderNumber: ex.order_code,
            reference: ex.order_code,
            total: ex.total_xof,
            table: ex.table_label,
            trackingToken: ex.tracking_token,
            createdAt: ex.created_at,
          };
        }
      }

      // Vérifier les prix et les stocks en base avec verrouillage ligne par ligne
      const consolidated = new Map();
      for (const line of rawItems) {
        const pid = String(line.productId || line.id || '').trim();
        const qty = Math.floor(Number(line.quantity || line.quantite || 0));
        if (!pid || qty <= 0 || qty > 99) {
          const err = new Error('Quantité d’article invalide.');
          err.status = 400; err.code = 'INVALID_ITEM';
          throw err;
        }
        consolidated.set(pid, (consolidated.get(pid) || 0) + qty);
      }

      let totalXof = 0;
      const verifiedItems = [];

      for (const [pid, qty] of consolidated.entries()) {
        const pRes = await client.query(
          `SELECT * FROM products WHERE id = $1 AND venue_id = $2 AND archived_at IS NULL FOR UPDATE`,
          [pid, qr.venue_id]
        );
        const prod = pRes.rows[0];
        if (!prod || !prod.is_available) {
          const err = new Error(`Le produit sélectionné n’est plus disponible.`);
          err.status = 409; err.code = 'PRODUCT_UNAVAILABLE';
          throw err;
        }
        if (prod.track_stock) {
          const resQty = await client.query(
            `SELECT COALESCE(SUM(oi.quantity), 0)::int AS reserved
             FROM order_items oi
             JOIN orders o ON o.id = oi.order_id
             WHERE o.venue_id = $1 AND oi.product_id = $2
               AND o.status IN ('pending', 'confirmed', 'preparing', 'ready')
               AND o.stock_deducted = FALSE`,
            [qr.venue_id, prod.id]
          );
          const reserved = Number(resQty.rows[0]?.reserved || 0);
          const availableStock = Number(prod.stock_quantity || 0) - reserved;
          if (qty > availableStock) {
            const err = new Error(
              availableStock <= 0
                ? `${prod.name} est en rupture de stock.`
                : `Stock insuffisant pour ${prod.name} (il en reste ${availableStock}).`
            );
            err.status = 409; err.code = 'OUT_OF_STOCK';
            throw err;
          }
        }
        const unitPrice = Number(prod.price_xof || 0);
        const lineTotal = unitPrice * qty;
        totalXof += lineTotal;
        verifiedItems.push({
          productId: prod.id,
          productName: prod.name,
          unitPrice,
          quantity: qty,
          lineTotal,
        });
      }

      // Génération côté serveur d'un code unique de 8 caractères alphanumériques avec gestion des collisions
      let orderCode = null;
      for (let attempt = 0; attempt < 15; attempt += 1) {
        const candidate = generateOrderCode();
        const clash = await client.query(`SELECT 1 FROM orders WHERE order_code = $1 LIMIT 1`, [candidate]);
        if (!clash.rows.length) {
          orderCode = candidate;
          break;
        }
      }
      if (!orderCode) {
        throw new Error('Impossible de générer un identifiant unique de commande. Réessayez.');
      }

      const orderId = `ord-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const trackingToken = generatePublicToken(20);
      const tableLabel = qr.service_point_id
        ? (qr.table_label || `TABLE ${String(qr.table_number || 1).padStart(2, '0')}`)
        : 'Comptoir / Sans Table';

      const insOrder = await client.query(
        `INSERT INTO orders (
           id, venue_id, service_point_id, table_number, table_label,
           order_code, order_number, reference, tracking_token, idempotency_key,
           status, payment_status, subtotal_xof, total_xof,
           customer_name, customer_phone, customer_note, stock_deducted
         )
         VALUES ($1, $2, $3, $4, $5, $6, NULL, $6, $7, $8, 'pending', 'unpaid', $9, $9, $10, $11, $12, FALSE)
         RETURNING *`,
        [
          orderId,
          qr.venue_id,
          qr.service_point_id || null,
          qr.table_number ?? null,
          tableLabel,
          orderCode,
          trackingToken,
          idempotencyKey,
          totalXof,
          customerName,
          customerPhone || null,
          customerNote,
        ]
      );

      for (const item of verifiedItems) {
        await client.query(
          `INSERT INTO order_items (id, order_id, product_id, product_name, unit_price_xof, quantity, line_total_xof)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            `oit-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
            orderId,
            item.productId,
            item.productName,
            item.unitPrice,
            item.quantity,
            item.lineTotal,
          ]
        );
      }

      await client.query(
        `INSERT INTO order_events (id, order_id, venue_id, status, actor_label, source)
         VALUES ($1, $2, $3, 'pending', $4, 'client')`,
        [`oev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, orderId, qr.venue_id, customerName]
      );

      // Une commande enregistrée occupe la table associée
      if (qr.service_point_id) {
        await client.query(
          `UPDATE service_points SET status = 'occupied', opened_at = COALESCE(opened_at, NOW()), updated_at = NOW()
           WHERE id = $1`,
          [qr.service_point_id]
        );
      }

      const createdOrder = insOrder.rows[0];
      return {
        alreadyExisted: false,
        order: {
          ...createdOrder,
          number: createdOrder.order_code,
          total: createdOrder.total_xof,
          trackingToken,
          articles: verifiedItems.map((i) => ({
            id: i.productId,
            nom: i.productName,
            prix: i.unitPrice,
            quantite: i.quantity,
          })),
        },
        orderId: createdOrder.id,
        orderCode: createdOrder.order_code,
        orderNumber: createdOrder.order_code,
        reference: createdOrder.order_code,
        total: createdOrder.total_xof,
        table: tableLabel,
        trackingToken,
        createdAt: createdOrder.created_at,
      };
    });

    if (!result.alreadyExisted) {
      broadcastVenueEvent(qr.venue_id, 'commande', {
        type: 'nouvelle',
        order: result.order,
      });
      notifyVenueOrderPush(qr.venue_id, { type: 'new_order', order: result.order }).catch(() => {});
    }

    return res.status(201).json({ data: result });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'ORDER_CREATE_ERROR' });
  }
});

// Suivi client d'une commande (/api/public/suivi/:token)
router.get('/api/public/suivi/:token', async (req, res) => {
  try {
    const oRes = await query(
      `SELECT o.*, v.name AS venue_name, v.theme AS venue_theme
       FROM orders o
       JOIN venues v ON v.id::text = o.venue_id::text
       WHERE o.tracking_token = $1
       LIMIT 1`,
      [String(req.params.token || '').trim()]
    );
    const o = oRes.rows[0];
    if (!o) return res.status(404).json({ error: 'Commande introuvable.', code: 'TRACKING_NOT_FOUND' });

    const [itemsRes, histRes] = await Promise.all([
      query(
        `SELECT product_name AS name, quantity, unit_price_xof, line_total_xof, is_unavailable
         FROM order_items WHERE order_id = $1 ORDER BY created_at ASC`,
        [o.id]
      ),
      query(
        `SELECT status, created_at AS at FROM order_events WHERE order_id = $1 ORDER BY created_at ASC`,
        [o.id]
      ),
    ]);

    const code8 = o.order_code || o.reference;
    const isPaid = o.status === 'served' || o.status === 'completed' || o.payment_status === 'paid';
    const totalXof = Number(o.total_xof || 0);
    const paidAmount = isPaid ? totalXof : 0;

    return res.json({
      data: {
        id: o.id,
        orderCode: code8,
        orderNumber: code8,
        reference: code8,
        venue: {
          name: o.venue_name,
          theme: o.venue_theme || 'vert_blanc',
        },
        table: o.table_label ? { label: o.table_label } : null,
        order: {
          id: o.id,
          number: code8,
          order_code: code8,
          status: o.status,
          total: totalXof,
          amountPaid: paidAmount,
          amountDue: Math.max(0, totalXof - paidAmount),
          paymentStatus: isPaid ? 'paid' : 'unpaid',
          customerName: o.customer_name || null,
          createdAt: o.created_at,
          servedAt: o.served_at,
          cancelledAt: o.cancelled_at,
          cancelReason: o.cancel_reason,
          refusalReason: o.refusal_reason,
        },
        history: histRes.rows.length ? histRes.rows : [{ status: 'pending', at: o.created_at }],
        items: itemsRes.rows.map((it) => ({
          name: it.name,
          quantity: Number(it.quantity || 1),
          unitPrice: Number(it.unit_price_xof || 0),
          total: Number(it.line_total_xof || 0),
          unavailable: Boolean(it.is_unavailable),
        })),
        cancelPolicy: {
          allowed: o.status === 'pending',
          message: o.status === 'pending'
            ? 'Tant que le personnel n’a pas encore accepté la commande, vous pouvez l’annuler.'
            : 'Cette commande est déjà prise en charge par le personnel.',
        },
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'TRACKING_ERROR' });
  }
});

router.post('/api/public/suivi/:token/annulation', async (req, res) => {
  try {
    const motif = String(req.body?.reason || req.body?.motif || 'Annulée par le client').trim().slice(0, 300);
    const updated = await withTransaction(async (client) => {
      const oRes = await client.query(
        `SELECT * FROM orders WHERE tracking_token = $1 FOR UPDATE`,
        [String(req.params.token || '').trim()]
      );
      const o = oRes.rows[0];
      if (!o) {
        const err = new Error('Commande introuvable.'); err.status = 404; throw err;
      }
      if (o.status !== 'pending') {
        const err = new Error('Cette commande a déjà été acceptée : rapprochez-vous du personnel.');
        err.status = 409; err.code = 'CANNOT_CANCEL';
        throw err;
      }
      const up = await client.query(
        `UPDATE orders SET status = 'cancelled', cancel_reason = $1, cancelled_at = NOW(), updated_at = NOW()
         WHERE id = $2 RETURNING *`,
        [motif, o.id]
      );
      await client.query(
        `INSERT INTO order_events (id, order_id, venue_id, status, actor_label, source, reason)
         VALUES ($1, $2, $3, 'cancelled', 'Client', 'client', $4)`,
        [`oev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`, o.id, o.venue_id, motif]
      );
      return up.rows[0];
    });

    broadcastVenueEvent(updated.venue_id, 'commande', { type: 'maj', orderId: updated.id });
    notifyVenueOrderPush(updated.venue_id, { type: 'badge_sync' }).catch(() => {});
    return res.json({ data: { status: 'cancelled', cancelled: true } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'CANCEL_ERROR' });
  }
});

module.exports = router;
