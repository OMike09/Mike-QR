'use strict';

const express = require('express');
const crypto = require('crypto');
const { query } = require('../db/pool');
const { requireAuth } = require('../lib/permissions');
const {
  ensureWebPushConfigured,
  getVenuePendingOrdersCount,
  getUnreadMessagesCount,
} = require('../lib/realtime');

const router = express.Router();

router.get('/api/push/vapid-public-key', requireAuth, async (_req, res) => {
  const keys = await ensureWebPushConfigured();
  res.json({
    data: {
      publicKey: keys?.publicKey || null,
      supported: Boolean(keys?.publicKey),
    },
  });
});

router.post('/api/push/subscribe', requireAuth, async (req, res) => {
  try {
    const sub = req.body?.subscription || req.body || {};
    const endpoint = String(sub.endpoint || '').trim();
    const p256dh = String(sub.keys?.p256dh || '').trim();
    const auth = String(sub.keys?.auth || '').trim();

    if (!endpoint || !p256dh || !auth) {
      return res.status(400).json({ error: 'Abonnement Web Push incomplet.', code: 'INVALID_SUBSCRIPTION' });
    }

    const id = `psh-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    await query(
      `INSERT INTO push_subscriptions (id, user_id, session_id, venue_id, endpoint, p256dh, auth, user_agent, is_active, updated_at, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, NOW(), NULL)
       ON CONFLICT (endpoint) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         session_id = EXCLUDED.session_id,
         venue_id = EXCLUDED.venue_id,
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         user_agent = EXCLUDED.user_agent,
         is_active = TRUE,
         updated_at = NOW(),
         revoked_at = NULL`,
      [
        id,
        String(req.user.id),
        req.session?.id || null,
        req.user.venue_id ? String(req.user.venue_id) : null,
        endpoint,
        p256dh,
        auth,
        String(req.headers['user-agent'] || '').slice(0, 300),
      ]
    );

    const badgeCount = req.user.venue_id ? await getVenuePendingOrdersCount(req.user.venue_id) : 0;
    const unreadMessages = await getUnreadMessagesCount(req.user.id);
    return res.status(201).json({ data: { subscribed: true, badgeCount, unreadMessages } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'PUSH_SUBSCRIBE_ERROR' });
  }
});

router.post('/api/push/unsubscribe', requireAuth, async (req, res) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  if (endpoint) {
    await query(
      `UPDATE push_subscriptions SET is_active = FALSE, revoked_at = NOW() WHERE endpoint = $1 AND user_id = $2`,
      [endpoint, String(req.user.id)]
    );
  } else if (req.session?.id) {
    await query(
      `UPDATE push_subscriptions SET is_active = FALSE, revoked_at = NOW() WHERE session_id = $1`,
      [req.session.id]
    );
  }
  res.json({ data: { unsubscribed: true } });
});

async function handleBadgeSync(req, res) {
  const venueId = req.user.venue_id || req.query.venueId || null;
  const badgeCount = venueId ? await getVenuePendingOrdersCount(venueId) : 0;
  const unreadMessages = await getUnreadMessagesCount(req.user.id);
  res.json({
    data: {
      badgeCount,
      unhandledOrders: badgeCount,
      pendingOrdersCount: badgeCount,
      unreadMessages,
      unreadMessagesCount: unreadMessages,
      badgeTotal: badgeCount + unreadMessages,
      syncedAt: new Date().toISOString(),
    },
  });
}

router.get('/api/push/badge-state', requireAuth, handleBadgeSync);
router.get('/api/push/badge-sync', requireAuth, handleBadgeSync);

module.exports = router;
