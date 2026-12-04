'use strict';

const webpush = require('web-push');
const { query } = require('../db/pool');
const { getSetting } = require('./settings');

// Abonnés SSE actifs en mémoire par canal
const venueStreams = new Map(); // venueId -> Set<res>
const userMessageStreams = new Map(); // userId -> Set<res>
const adminInscriptionStreams = new Set();
const merchantAnnouncementStreams = new Map(); // userId -> Set<res>
const qrAnnouncementStreams = new Map(); // qrCode -> Set<res>

function addToMapSet(map, key, res) {
  const k = String(key);
  if (!map.has(k)) map.set(k, new Set());
  map.get(k).add(res);
  return () => {
    const set = map.get(k);
    if (!set) return;
    set.delete(res);
    if (!set.size) map.delete(k);
  };
}

function initSseResponse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': ok\n\n');
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch (_) { clearInterval(heartbeat); }
  }, 20000);
  req.on('close', () => clearInterval(heartbeat));
}

function sendSseEvent(res, eventName, data, id = null) {
  try {
    if (id) res.write(`id: ${id}\n`);
    if (eventName) res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch (_) { /* client fermé */ }
}

function broadcastVenueEvent(venueId, eventName, payload) {
  const set = venueStreams.get(String(venueId));
  if (!set) return;
  for (const res of set) {
    sendSseEvent(res, eventName, payload, `${Date.now()}`);
  }
}

function broadcastUserMessageEvent(userId, eventName, payload) {
  const set = userMessageStreams.get(String(userId));
  if (!set) return;
  for (const res of set) {
    sendSseEvent(res, eventName, payload, `${Date.now()}`);
  }
}

function broadcastAdminInscriptions(payload) {
  for (const res of adminInscriptionStreams) {
    sendSseEvent(res, 'inscriptions', payload, `${Date.now()}`);
  }
}

/** Calcule le nombre exact de commandes « Nouvelles » non encore prises en charge d'un établissement. */
async function getVenuePendingOrdersCount(venueId) {
  const res = await query(
    `SELECT COUNT(*)::int AS cnt FROM orders WHERE venue_id = $1 AND status = 'pending'`,
    [String(venueId)]
  );
  return res.rows[0]?.cnt || 0;
}

/** Calcule le nombre exact de messages internes non lus pour un utilisateur donné. */
async function getUnreadMessagesCount(userId) {
  const res = await query(
    `SELECT COUNT(*)::int AS cnt
     FROM internal_message_status ms
     JOIN internal_messages m ON m.id = ms.message_id
     JOIN internal_conversations c ON c.id = m.conversation_id
     WHERE ms.recipient_user_id = $1
       AND ms.status <> 'read'
       AND c.is_archived = FALSE`,
    [String(userId)]
  );
  return res.rows[0]?.cnt || 0;
}

async function ensureWebPushConfigured() {
  const keys = await getSetting('vapid.keys', null);
  if (!keys?.publicKey || !keys?.privateKey) return null;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:contact@mikedigital.com',
    keys.publicKey,
    keys.privateKey
  );
  return keys;
}

/**
 * Envoie une notification Web Push + mise à jour du badge d'icône (Badging API) à tous les
 * appareils abonnés du personnel actif de l'établissement.
 * Ne compte jamais deux fois la même commande : `badgeCount` vient toujours de la base SQL.
 */
async function notifyVenueOrderPush(venueId, { type = 'new_order', order = null } = {}) {
  try {
    const keys = await ensureWebPushConfigured();
    if (!keys) return { sent: 0, badgeCount: 0 };

    const badgeCount = await getVenuePendingOrdersCount(venueId);
    const subsRes = await query(
      `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth, u.role
       FROM push_subscriptions ps
       JOIN users u ON u.id::text = ps.user_id::text
       WHERE ps.venue_id = $1
         AND ps.is_active = TRUE
         AND u.status = 'active'`,
      [String(venueId)]
    );

    if (!subsRes.rows.length) return { sent: 0, badgeCount };

    const targetUrl = (role) => (role === 'merchant' ? '/espace/#/commandes' : '/equipe/#/commandes');
    let sent = 0;

    await Promise.all(subsRes.rows.map(async (sub) => {
      const payload = JSON.stringify({
        type,
        badgeCount,
        orderCode: order?.order_code || order?.reference || null,
        tableLabel: order?.table_label || 'Sans table',
        totalXof: order?.total_xof || 0,
        title: type === 'new_order' && order
          ? `Nouvelle Commande ${order.order_code || ''}`.trim()
          : 'Mise à Jour des Commandes',
        body: type === 'new_order' && order
          ? `${order.table_label || 'Sans table'} · ${Number(order.total_xof || 0).toLocaleString('fr-FR')} FCFA (${badgeCount} en attente)`
          : `${badgeCount} nouvelle(s) commande(s) en attente`,
        tag: order?.order_code ? `md-order-${order.order_code}` : `md-venue-badge-${venueId}`,
        silentBadgeOnly: type !== 'new_order',
        url: targetUrl(sub.role),
      });

      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: 3600, urgency: type === 'new_order' ? 'high' : 'normal' }
        );
        sent += 1;
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) {
          await query(
            `UPDATE push_subscriptions SET is_active = FALSE, revoked_at = NOW() WHERE id = $1`,
            [sub.id]
          ).catch(() => {});
        }
      }
    }));

    return { sent, badgeCount };
  } catch (err) {
    console.error('[push] erreur de diffusion :', err.message);
    return { sent: 0, badgeCount: 0 };
  }
}

module.exports = {
  venueStreams,
  userMessageStreams,
  adminInscriptionStreams,
  merchantAnnouncementStreams,
  qrAnnouncementStreams,
  addToMapSet,
  initSseResponse,
  sendSseEvent,
  broadcastVenueEvent,
  broadcastUserMessageEvent,
  broadcastAdminInscriptions,
  getVenuePendingOrdersCount,
  getUnreadMessagesCount,
  ensureWebPushConfigured,
  notifyVenueOrderPush,
};
