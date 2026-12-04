'use strict';

const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const { requireAuth, ROLE_LABELS, getManagerVenueIds } = require('../lib/permissions');
const { logAudit } = require('../lib/audit');
const {
  userMessageStreams,
  merchantAnnouncementStreams,
  addToMapSet,
  initSseResponse,
  sendSseEvent,
  broadcastUserMessageEvent,
  getUnreadMessagesCount,
} = require('../lib/realtime');

const router = express.Router();

/**
 * Calcule la liste stricte des correspondants autorisés pour `user` (Point 1C & Point 5D).
 * Isolation stricte entre établissements : un Marchand A ne voit jamais un Marchand B ni son équipe.
 */
async function getAuthorizedCorrespondents(user) {
  if (!user) return [];

  // 1. PDG : peut communiquer avec tous les établissements, gestionnaires, gérants et fournisseurs
  if (user.is_platform_admin || user.role === 'admin') {
    const res = await query(
      `SELECT u.id, u.display_name, u.role, u.venue_id,
              v.name AS venue_name,
              sp.company_name AS supplier_company
       FROM users u
       LEFT JOIN venues v ON v.id::text = u.venue_id::text
       LEFT JOIN supplier_profiles sp ON sp.user_id::text = u.id::text
       WHERE u.id <> $1 AND u.status = 'active'
         AND u.role IN ('manager', 'merchant', 'general_manager', 'supplier', 'admin')
       ORDER BY u.role ASC, u.display_name ASC`,
      [String(user.id)]
    );
    return res.rows.map(formatCorrespondent);
  }

  // 2. Gestionnaire : voit le PDG et uniquement les établissements sous sa responsabilité
  if (user.role === 'manager') {
    const venueIds = await getManagerVenueIds(user.id);
    const res = await query(
      `SELECT u.id, u.display_name, u.role, u.venue_id,
              v.name AS venue_name,
              NULL::text AS supplier_company
       FROM users u
       LEFT JOIN venues v ON v.id::text = u.venue_id::text
       WHERE u.id <> $1 AND u.status = 'active'
         AND (
           u.is_platform_admin = TRUE OR u.role = 'admin'
           OR (u.venue_id = ANY($2::text[]) AND u.role IN ('merchant', 'general_manager'))
         )
       ORDER BY u.role ASC, u.display_name ASC`,
      [String(user.id), venueIds]
    );
    return res.rows.map(formatCorrespondent);
  }

  // 3. Fournisseur : voit le PDG et uniquement les Marchands / Gérants des établissements auxquels il est associé
  if (user.role === 'supplier') {
    const supRes = await query(`SELECT id FROM supplier_profiles WHERE user_id = $1 LIMIT 1`, [String(user.id)]);
    const supId = supRes.rows[0]?.id || '';
    const linkRes = await query(
      `SELECT venue_id FROM supplier_venue_links WHERE supplier_id = $1 AND status = 'active'`,
      [supId]
    );
    const linkedVenues = linkRes.rows.map((r) => String(r.venue_id));

    const res = await query(
      `SELECT u.id, u.display_name, u.role, u.venue_id,
              v.name AS venue_name,
              NULL::text AS supplier_company
       FROM users u
       LEFT JOIN venues v ON v.id::text = u.venue_id::text
       WHERE u.id <> $1 AND u.status = 'active'
         AND (
           u.is_platform_admin = TRUE OR u.role = 'admin'
           OR (u.venue_id = ANY($2::text[]) AND u.role IN ('merchant', 'general_manager'))
         )
       ORDER BY u.role ASC, u.display_name ASC`,
      [String(user.id), linkedVenues]
    );
    return res.rows.map(formatCorrespondent);
  }

  // 4. Marchand / Gérant Général / Personnel autorisé d'un établissement
  const venueId = user.venue_id ? String(user.venue_id) : '';
  if (!venueId) return [];

  const [mgrLinksRes, supLinksRes] = await Promise.all([
    query(
      `SELECT manager_user_id AS id FROM manager_venues WHERE venue_id = $1
       UNION
       SELECT manager_user_id AS id FROM venues WHERE id = $1 AND manager_user_id IS NOT NULL`,
      [venueId]
    ),
    query(
      `SELECT sp.user_id AS id
       FROM supplier_venue_links svl
       JOIN supplier_profiles sp ON sp.id = svl.supplier_id
       WHERE svl.venue_id = $1 AND svl.status = 'active' AND sp.status = 'active' AND sp.user_id IS NOT NULL`,
      [venueId]
    ),
  ]);

  const allowedManagerIds = mgrLinksRes.rows.map((r) => String(r.id));
  const allowedSupplierUserIds = supLinksRes.rows.map((r) => String(r.id));

  const res = await query(
    `SELECT u.id, u.display_name, u.role, u.venue_id,
            v.name AS venue_name,
            sp.company_name AS supplier_company
     FROM users u
     LEFT JOIN venues v ON v.id::text = u.venue_id::text
     LEFT JOIN supplier_profiles sp ON sp.user_id::text = u.id::text
     WHERE u.id <> $1 AND u.status = 'active'
       AND (
         u.is_platform_admin = TRUE OR u.role = 'admin'
         OR u.id = ANY($2::text[])
         OR u.id = ANY($3::text[])
         OR (u.venue_id = $4 AND u.role IN ('merchant', 'general_manager', 'waiter', 'waitress', 'cashier', 'stock_clerk'))
       )
     ORDER BY u.role ASC, u.display_name ASC`,
    [String(user.id), allowedManagerIds, allowedSupplierUserIds, venueId]
  );

  return res.rows.map(formatCorrespondent);
}

function formatCorrespondent(row) {
  const roleLabel = ROLE_LABELS[row.role] || row.role;
  const org = row.supplier_company || row.venue_name || 'Plateforme MikeDigital';
  return {
    id: row.id,
    displayName: row.display_name,
    role: row.role,
    roleLabel,
    venueId: row.venue_id || null,
    venueName: row.venue_name || null,
    supplierCompany: row.supplier_company || null,
    label: `${row.display_name} — ${roleLabel} (${org})`,
  };
}

async function markDeliveredForUser(userId) {
  const updated = await query(
    `UPDATE internal_message_status
     SET status = 'delivered', delivered_at = COALESCE(delivered_at, NOW())
     WHERE recipient_user_id = $1 AND status = 'sent'
     RETURNING message_id`,
    [String(userId)]
  );
  if (updated.rows.length) {
    const msgIds = updated.rows.map((r) => r.message_id);
    const senders = await query(
      `SELECT DISTINCT sender_user_id, conversation_id FROM internal_messages WHERE id = ANY($1::text[])`,
      [msgIds]
    );
    for (const s of senders.rows) {
      broadcastUserMessageEvent(s.sender_user_id, 'statut_message', {
        conversationId: s.conversation_id,
        status: 'delivered',
        recipientId: userId,
        at: new Date().toISOString(),
      });
    }
  }
}

router.get('/api/messages/unread-count', requireAuth, async (req, res) => {
  const count = await getUnreadMessagesCount(req.user.id);
  res.json({ data: { unreadCount: count } });
});

router.get('/api/messages/correspondents', requireAuth, async (req, res) => {
  const list = await getAuthorizedCorrespondents(req.user);
  res.json({ data: { correspondents: list } });
});

router.get('/api/messages/contacts', requireAuth, async (req, res) => {
  const list = await getAuthorizedCorrespondents(req.user);
  const enriched = list.map((c) => ({
    ...c,
    display_name: c.displayName || c.display_name,
    role_label: c.roleLabel || c.role_label,
    venue_name: c.venueName || c.venue_name || null,
  }));
  res.json({ data: enriched });
});

router.get('/api/messages/events', requireAuth, async (req, res) => {
  initSseResponse(req, res);
  const cleanup = addToMapSet(userMessageStreams, req.user.id, res);
  req.on('close', cleanup);

  await markDeliveredForUser(req.user.id);
  const unreadCount = await getUnreadMessagesCount(req.user.id);
  sendSseEvent(res, 'compteur_non_lus', { unreadCount });
  sendSseEvent(res, 'unread_count', { unreadCount });

  // Récupération des messages manqués après reconnexion (?since=ISO)
  if (req.query.since) {
    const sinceDate = new Date(String(req.query.since));
    if (!Number.isNaN(sinceDate.getTime())) {
      const missedRes = await query(
        `SELECT m.*
         FROM internal_messages m
         JOIN internal_conversation_participants cp ON cp.conversation_id = m.conversation_id
         WHERE cp.user_id = $1 AND m.created_at > $2
         ORDER BY m.created_at ASC LIMIT 50`,
        [String(req.user.id), sinceDate.toISOString()]
      );
      if (missedRes.rows.length) {
        sendSseEvent(res, 'rattrapage', { messages: missedRes.rows, unreadCount });
      }
    }
  }
});

async function handleListConversations(req, res) {
  try {
    await markDeliveredForUser(req.user.id);
    const folder = String(req.query.folder || 'all'); // 'inbox' | 'sent' | 'all' | 'supervision'
    const q = String(req.query.q || '').trim();
    const interlocutorId = String(req.query.interlocutorId || '').trim();
    const userId = String(req.user.id);

    const params = [userId];
    let accessClause = `EXISTS (
      SELECT 1 FROM internal_conversation_participants cp
      WHERE cp.conversation_id = c.id AND cp.user_id = $1
    )`;

    // Le PDG peut superviser les conversations d'établissement autorisées dans l'onglet supervision
    if (folder === 'supervision' && (req.user.is_platform_admin || req.user.role === 'admin')) {
      accessClause = `TRUE`;
    } else if (folder === 'inbox') {
      accessClause += ` AND EXISTS (
        SELECT 1 FROM internal_messages m
        WHERE m.conversation_id = c.id AND m.sender_user_id <> $1
      )`;
    } else if (folder === 'sent') {
      accessClause += ` AND EXISTS (
        SELECT 1 FROM internal_messages m
        WHERE m.conversation_id = c.id AND m.sender_user_id = $1
      )`;
    }

    if (interlocutorId) {
      params.push(interlocutorId);
      accessClause += ` AND EXISTS (
        SELECT 1 FROM internal_conversation_participants cp2
        WHERE cp2.conversation_id = c.id AND cp2.user_id = $${params.length}
      )`;
    }

    if (q) {
      params.push(`%${q}%`);
      const idx = params.length;
      accessClause += ` AND (
        c.subject ILIKE $${idx}
        OR EXISTS (
          SELECT 1 FROM internal_messages m2
          WHERE m2.conversation_id = c.id AND (m2.body ILIKE $${idx} OR m2.sender_name ILIKE $${idx})
        )
      )`;
    }

    const convRes = await query(
      `SELECT c.*,
              v.name AS venue_name,
              (
                SELECT COUNT(*)::int
                FROM internal_messages m
                JOIN internal_message_status ms ON ms.message_id = m.id
                WHERE m.conversation_id = c.id
                  AND ms.recipient_user_id = $1
                  AND ms.status <> 'read'
              ) AS unread_count
       FROM internal_conversations c
       LEFT JOIN venues v ON v.id::text = c.venue_id::text
       WHERE c.is_archived = FALSE AND ${accessClause}
       ORDER BY c.last_message_at DESC
       LIMIT 150`,
      params
    );

    const convIds = convRes.rows.map((c) => c.id);
    const partMap = new Map();
    if (convIds.length) {
      const pRes = await query(
        `SELECT cp.conversation_id, cp.user_id, u.display_name, u.role
         FROM internal_conversation_participants cp
         JOIN users u ON u.id::text = cp.user_id::text
         WHERE cp.conversation_id = ANY($1::text[])`,
        [convIds]
      );
      for (const p of pRes.rows) {
        if (!partMap.has(p.conversation_id)) partMap.set(p.conversation_id, []);
        partMap.get(p.conversation_id).push({
          id: p.user_id,
          displayName: p.display_name,
          role: p.role,
          roleLabel: ROLE_LABELS[p.role] || p.role,
        });
      }
    }

    const conversations = convRes.rows.map((c) => {
      const participants = partMap.get(c.id) || [];
      const others = participants.filter((p) => String(p.id) !== userId);
      const participantsSummary = others.map((o) => `${o.displayName} (${o.roleLabel})`).join(', ') || 'Conversation';
      return {
        id: c.id,
        subject: c.subject,
        venueId: c.venue_id,
        venue_id: c.venue_id,
        venueName: c.venue_name,
        venue_name: c.venue_name,
        kind: c.kind,
        lastMessageAt: c.last_message_at,
        last_message_at: c.last_message_at,
        lastMessagePreview: c.last_message_preview || '',
        last_message_preview: c.last_message_preview || '',
        unreadCount: Number(c.unread_count || 0),
        unread_count: Number(c.unread_count || 0),
        participants,
        interlocutorsLabel: participantsSummary,
        participants_summary: participantsSummary,
      };
    });

    const unreadCount = await getUnreadMessagesCount(userId);
    return res.json({ data: { conversations, threads: conversations, unreadCount } });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'CONVERSATIONS_ERROR' });
  }
}

router.get('/api/messages/conversations', requireAuth, handleListConversations);
router.get('/api/messages/threads', requireAuth, handleListConversations);

async function handleGetConversation(req, res) {
  try {
    const convId = String(req.params.id);
    const userId = String(req.user.id);

    const cRes = await query(
      `SELECT c.*, v.name AS venue_name
       FROM internal_conversations c
       LEFT JOIN venues v ON v.id::text = c.venue_id::text
       WHERE c.id = $1 LIMIT 1`,
      [convId]
    );
    const conv = cRes.rows[0];
    if (!conv) return res.status(404).json({ error: 'Conversation introuvable.', code: 'NOT_FOUND' });

    const partRes = await query(
      `SELECT cp.user_id, u.display_name, u.role
       FROM internal_conversation_participants cp
       JOIN users u ON u.id::text = cp.user_id::text
       WHERE cp.conversation_id = $1`,
      [convId]
    );
    const isParticipant = partRes.rows.some((p) => String(p.user_id) === userId);
    let managerAllowed = false;
    if (!isParticipant && req.user.role === 'manager' && conv.venue_id) {
      const mgrVenues = await getManagerVenueIds(userId);
      managerAllowed = mgrVenues.includes(String(conv.venue_id));
    }
    if (!isParticipant && !req.user.is_platform_admin && req.user.role !== 'admin' && !managerAllowed) {
      return res.status(403).json({ error: 'Vous n’avez pas accès à cette conversation.', code: 'FORBIDDEN' });
    }

    // Marquer les messages reçus par cet utilisateur comme « read » (Lu)
    const readRes = await query(
      `UPDATE internal_message_status ms
       SET status = 'read',
           delivered_at = COALESCE(delivered_at, NOW()),
           read_at = COALESCE(read_at, NOW())
       FROM internal_messages m
       WHERE ms.message_id = m.id
         AND m.conversation_id = $1
         AND ms.recipient_user_id = $2
         AND ms.status <> 'read'
       RETURNING m.sender_user_id, m.id AS message_id`,
      [convId, userId]
    );

    if (isParticipant) {
      await query(
        `UPDATE internal_conversation_participants SET last_read_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
        [convId, userId]
      );
    }

    const msgRes = await query(
      `SELECT * FROM internal_messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [convId]
    );
    const msgIds = msgRes.rows.map((m) => m.id);

    const [attRes, statusRes] = await Promise.all([
      msgIds.length
        ? query(`SELECT * FROM internal_message_attachments WHERE message_id = ANY($1::text[])`, [msgIds])
        : Promise.resolve({ rows: [] }),
      msgIds.length
        ? query(
          `SELECT ms.*, u.display_name AS recipient_name
           FROM internal_message_status ms
           JOIN users u ON u.id::text = ms.recipient_user_id::text
           WHERE ms.message_id = ANY($1::text[])`,
          [msgIds]
        )
        : Promise.resolve({ rows: [] }),
    ]);

    const attMap = new Map();
    for (const a of attRes.rows) {
      if (!attMap.has(a.message_id)) attMap.set(a.message_id, []);
      attMap.get(a.message_id).push({
        id: a.id,
        fileName: a.file_name,
        mimeType: a.mime_type,
        sizeBytes: a.size_bytes,
        dataUrl: a.data_url,
      });
    }

    const statMap = new Map();
    for (const st of statusRes.rows) {
      if (!statMap.has(st.message_id)) statMap.set(st.message_id, []);
      statMap.get(st.message_id).push({
        recipientId: st.recipient_user_id,
        recipientName: st.recipient_name,
        status: st.status,
        deliveredAt: st.delivered_at,
        readAt: st.read_at,
      });
    }

    const messages = msgRes.rows.map((m) => {
      const statuses = statMap.get(m.id) || [];
      let overallStatus = 'sent';
      if (statuses.length && statuses.every((s) => s.status === 'read')) overallStatus = 'read';
      else if (statuses.some((s) => s.status === 'read' || s.status === 'delivered')) overallStatus = 'delivered';
      const deliveryStatusFr = overallStatus === 'read' ? 'lu' : (overallStatus === 'delivered' ? 'reçu' : 'envoyé');
      const atts = (attMap.get(m.id) || []).map((a) => ({
        ...a,
        name: a.fileName,
        type: a.mimeType,
        size: a.sizeBytes,
      }));
      return {
        id: m.id,
        conversationId: m.conversation_id,
        senderId: m.sender_user_id,
        sender_user_id: m.sender_user_id,
        senderName: m.sender_name,
        sender_name: m.sender_name,
        senderRole: m.sender_role,
        sender_role: m.sender_role,
        senderRoleLabel: ROLE_LABELS[m.sender_role] || m.sender_role,
        isMine: String(m.sender_user_id) === userId,
        body: m.body,
        createdAt: m.created_at,
        created_at: m.created_at,
        overallStatus, // 'sent' (Envoyé) | 'delivered' (Reçu) | 'read' (Lu)
        delivery_status: deliveryStatusFr,
        statuses,
        attachments: atts,
        attachments_json: atts,
      };
    });

    // Diffuser immédiatement la mise à jour du compteur rouge (disparaît si 0) et l'accusé de lecture
    if (readRes.rows.length) {
      const newUnread = await getUnreadMessagesCount(userId);
      broadcastUserMessageEvent(userId, 'compteur_non_lus', { unreadCount: newUnread });
      broadcastUserMessageEvent(userId, 'unread_count', { unreadCount: newUnread });
      const distinctSenders = new Set(readRes.rows.map((r) => String(r.sender_user_id)));
      for (const sid of distinctSenders) {
        broadcastUserMessageEvent(sid, 'statut_message', {
          conversationId: convId,
          threadId: convId,
          status: 'read',
          readerId: userId,
          at: new Date().toISOString(),
        });
        broadcastUserMessageEvent(sid, 'message_read', {
          conversationId: convId,
          threadId: convId,
          status: 'read',
          readerId: userId,
        });
      }
    }

    const unreadCount = await getUnreadMessagesCount(userId);
    const convObj = {
      id: conv.id,
      subject: conv.subject,
      venueId: conv.venue_id,
      venue_id: conv.venue_id,
      venueName: conv.venue_name,
      venue_name: conv.venue_name,
      participants: partRes.rows.map((p) => ({
        id: p.user_id,
        user_id: p.user_id,
        displayName: p.display_name,
        display_name: p.display_name,
        role: p.role,
        roleLabel: ROLE_LABELS[p.role] || p.role,
      })),
    };
    return res.json({
      data: {
        conversation: convObj,
        thread: convObj,
        messages,
        unreadCount,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 'CONVERSATION_READ_ERROR' });
  }
}

router.get('/api/messages/conversations/:id', requireAuth, handleGetConversation);
router.get('/api/messages/threads/:id', requireAuth, handleGetConversation);

async function appendAndBroadcastMessage({
  conversationId,
  sender,
  body,
  attachments = [],
  clientMessageId = null,
}) {
  const cleanBody = String(body || '').trim();
  const validAttachments = Array.isArray(attachments)
    ? attachments.filter((a) => a && a.dataUrl && String(a.dataUrl).startsWith('data:')).slice(0, 4)
    : [];

  if (!cleanBody && !validAttachments.length) {
    const e = new Error('Écrivez un message ou joignez un document avant d’envoyer.');
    e.status = 400; e.code = 'EMPTY_MESSAGE'; throw e;
  }

  for (const att of validAttachments) {
    if (String(att.dataUrl).length > 7 * 1024 * 1024) {
      const e = new Error('Une pièce jointe dépasse la taille maximale autorisée (5 Mo).');
      e.status = 400; e.code = 'ATTACHMENT_TOO_LARGE'; throw e;
    }
  }

  const txOut = await withTransaction(async (client) => {
    // Protection anti-doublon idempotente
    if (clientMessageId) {
      const dup = await client.query(
        `SELECT * FROM internal_messages WHERE sender_user_id = $1 AND client_message_id = $2 LIMIT 1`,
        [String(sender.id), String(clientMessageId).slice(0, 120)]
      );
      if (dup.rows.length) {
        return { message: dup.rows[0], recipientIds: [], duplicate: true };
      }
    }

    const cRes = await client.query(`SELECT * FROM internal_conversations WHERE id = $1 FOR UPDATE`, [conversationId]);
    const conv = cRes.rows[0];
    if (!conv) {
      const e = new Error('Conversation introuvable.'); e.status = 404; throw e;
    }

    const pRes = await client.query(
      `SELECT user_id FROM internal_conversation_participants WHERE conversation_id = $1`,
      [conversationId]
    );
    const participantIds = pRes.rows.map((r) => String(r.user_id));
    if (!participantIds.includes(String(sender.id))) {
      // Si le PDG répond dans un fil supervisé, l'ajouter proprement aux participants
      if (sender.is_platform_admin || sender.role === 'admin') {
        await client.query(
          `INSERT INTO internal_conversation_participants (conversation_id, user_id, role_label, last_read_at)
           VALUES ($1, $2, $3, NOW()) ON CONFLICT DO NOTHING`,
          [conversationId, String(sender.id), ROLE_LABELS[sender.role] || 'PDG']
        );
        participantIds.push(String(sender.id));
      } else {
        const e = new Error('Vous ne participez pas à cette conversation.');
        e.status = 403; throw e;
      }
    }

    const msgId = `msg-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const preview = (cleanBody || '[Pièce jointe]').slice(0, 140);

    const ins = await client.query(
      `INSERT INTO internal_messages (
         id, conversation_id, sender_user_id, sender_name, sender_role,
         venue_id, body, client_message_id, has_attachments
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        msgId,
        conversationId,
        String(sender.id),
        sender.display_name,
        sender.role,
        conv.venue_id || sender.venue_id || null,
        cleanBody || '(Pièce jointe)',
        clientMessageId ? String(clientMessageId).slice(0, 120) : null,
        validAttachments.length > 0,
      ]
    );

    const savedAttachments = [];
    for (const att of validAttachments) {
      const attId = `att-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const mime = String(att.mimeType || att.type || 'application/octet-stream').slice(0, 100);
      const fname = String(att.fileName || att.name || 'piece-jointe').slice(0, 160);
      const sizeBytes = Math.round((String(att.dataUrl).length * 3) / 4);
      await client.query(
        `INSERT INTO internal_message_attachments (id, message_id, file_name, mime_type, size_bytes, data_url)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [attId, msgId, fname, mime, sizeBytes, String(att.dataUrl)]
      );
      savedAttachments.push({ id: attId, fileName: fname, name: fname, mimeType: mime, type: mime, sizeBytes, size: sizeBytes, dataUrl: att.dataUrl });
    }

    const recipientIds = participantIds.filter((uid) => uid !== String(sender.id));
    for (const rid of recipientIds) {
      const isOnline = userMessageStreams.has(rid) && userMessageStreams.get(rid).size > 0;
      await client.query(
        `INSERT INTO internal_message_status (message_id, recipient_user_id, status, delivered_at)
         VALUES ($1, $2, $3, CASE WHEN $4 THEN NOW() ELSE NULL END)
         ON CONFLICT (message_id, recipient_user_id) DO NOTHING`,
        [msgId, rid, isOnline ? 'delivered' : 'sent', isOnline]
      );
    }

    await client.query(
      `UPDATE internal_conversations
       SET last_message_at = NOW(), last_message_preview = $1
       WHERE id = $2`,
      [preview, conversationId]
    );

    await client.query(
      `UPDATE internal_conversation_participants SET last_read_at = NOW() WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, String(sender.id)]
    );

    await logAudit({
      client,
      venueId: conv.venue_id || sender.venue_id || null,
      actor: sender,
      action: 'message.send',
      entityType: 'conversation',
      entityId: conversationId,
      summary: `Message envoyé par ${sender.display_name} dans « ${conv.subject} »`,
    });

    return {
      message: { ...ins.rows[0], attachments: savedAttachments },
      subject: conv.subject,
      recipientIds,
      duplicate: false,
    };
  });

  if (!txOut.duplicate) {
    for (const rid of txOut.recipientIds) {
      const unreadCount = await getUnreadMessagesCount(rid);
      const evtPayload = {
        conversationId,
        threadId: conversationId,
        subject: txOut.subject,
        message: {
          id: txOut.message.id,
          senderId: sender.id,
          senderName: sender.display_name,
          senderRoleLabel: ROLE_LABELS[sender.role] || sender.role,
          body: txOut.message.body,
          createdAt: txOut.message.created_at,
        },
        unreadCount,
      };
      broadcastUserMessageEvent(rid, 'nouveau_message', evtPayload);
      broadcastUserMessageEvent(rid, 'message_new', evtPayload);
      broadcastUserMessageEvent(rid, 'compteur_non_lus', { unreadCount });
      broadcastUserMessageEvent(rid, 'unread_count', { unreadCount });
    }
  }

  return txOut.message;
}

async function handleCreateConversation(req, res) {
  try {
    const recipientIdsRaw = Array.isArray(req.body?.recipientIds)
      ? req.body.recipientIds
      : (req.body?.recipientId ? [req.body.recipientId] : []);
    const recipientIds = [...new Set(recipientIdsRaw.map((id) => String(id).trim()).filter(Boolean))];
    if (!recipientIds.length) {
      return res.status(400).json({ error: 'Choisissez au moins un destinataire autorisé.', code: 'RECIPIENT_REQUIRED' });
    }

    const authorized = await getAuthorizedCorrespondents(req.user);
    const allowedMap = new Map(authorized.map((c) => [String(c.id), c]));
    for (const rid of recipientIds) {
      if (!allowedMap.has(rid)) {
        return res.status(403).json({
          error: 'Vous n’êtes pas autorisé à communiquer avec ce destinataire.',
          code: 'UNAUTHORIZED_CORRESPONDENT',
        });
      }
    }

    // Déterminer l'établissement de rattachement de la conversation (pour que le Gestionnaire
    // responsable de cet établissement reçoive aussi les échanges s'il est concerné)
    let convVenueId = req.user.venue_id ? String(req.user.venue_id) : null;
    if (!convVenueId) {
      for (const rid of recipientIds) {
        const c = allowedMap.get(rid);
        if (c?.venueId) { convVenueId = String(c.venueId); break; }
      }
    }

    // Si un Marchand échange avec le PDG et qu'un Gestionnaire suit cet établissement, inclure
    // optionnellement le Gestionnaire s'il est autorisé (Point 10 test #6 : réception côté PDG et Gestionnaire autorisé)
    const extraManagerIds = [];
    if (convVenueId && req.body?.includeAssignedManagers !== false) {
      const touchesAdminOrMerchant = req.user.is_platform_admin || req.user.role === 'admin'
        || recipientIds.some((rid) => allowedMap.get(rid)?.role === 'admin');
      if (touchesAdminOrMerchant) {
        const mgrRes = await query(
          `SELECT u.id
           FROM users u
           WHERE u.role = 'manager' AND u.status = 'active'
             AND (
               EXISTS (SELECT 1 FROM manager_venues mv WHERE mv.manager_user_id = u.id AND mv.venue_id = $1)
               OR EXISTS (SELECT 1 FROM venues v WHERE v.id = $1 AND v.manager_user_id = u.id)
             )`,
          [convVenueId]
        );
        for (const m of mgrRes.rows) {
          if (String(m.id) !== String(req.user.id) && !recipientIds.includes(String(m.id))) {
            extraManagerIds.push(String(m.id));
          }
        }
      }
    }

    const allParticipants = [...new Set([String(req.user.id), ...recipientIds, ...extraManagerIds])];
    const subject = String(req.body?.subject || '').trim().slice(0, 180) || 'Conversation MikeDigital';
    const convId = `cnv-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    await withTransaction(async (client) => {
      await client.query(
        `INSERT INTO internal_conversations (id, subject, venue_id, kind, created_by_user_id)
         VALUES ($1, $2, $3, 'direct', $4)`,
        [convId, subject, convVenueId, String(req.user.id)]
      );
      for (const pid of allParticipants) {
        await client.query(
          `INSERT INTO internal_conversation_participants (conversation_id, user_id, venue_id, last_read_at)
           VALUES ($1, $2, $3, CASE WHEN $2 = $4 THEN NOW() ELSE NULL END)
           ON CONFLICT DO NOTHING`,
          [convId, pid, convVenueId, String(req.user.id)]
        );
      }
    });

    const message = await appendAndBroadcastMessage({
      conversationId: convId,
      sender: req.user,
      body: req.body?.body || req.body?.message || '',
      attachments: req.body?.attachments || [],
      clientMessageId: req.body?.clientMessageId || null,
    });

    return res.status(201).json({ data: { id: convId, threadId: convId, conversationId: convId, message } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'MESSAGE_CREATE_ERROR' });
  }
}

router.post('/api/messages/conversations', requireAuth, handleCreateConversation);
router.post('/api/messages/threads', requireAuth, handleCreateConversation);

async function handleReplyConversation(req, res) {
  try {
    const message = await appendAndBroadcastMessage({
      conversationId: String(req.params.id),
      sender: req.user,
      body: req.body?.body || req.body?.message || '',
      attachments: req.body?.attachments || [],
      clientMessageId: req.body?.clientMessageId || null,
    });
    return res.status(201).json({ data: { message } });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message, code: err.code || 'MESSAGE_REPLY_ERROR' });
  }
}

router.post('/api/messages/conversations/:id/reply', requireAuth, handleReplyConversation);
router.post('/api/messages/threads/:id/messages', requireAuth, handleReplyConversation);

// Compatibilité ascendante avec les annonces officielles existantes (/api/merchant/announcements)
router.get('/api/merchant/announcements', requireAuth, async (req, res) => {
  const venueId = req.user.venue_id ? String(req.user.venue_id) : '';
  const annRes = await query(
    `SELECT a.*,
            EXISTS (
              SELECT 1 FROM announcement_reads ar
              WHERE ar.announcement_id = a.id AND ar.reader_key = $1
            ) AS read
     FROM announcements a
     WHERE a.status = 'published' AND a.audience IN ('all', 'merchants')
     ORDER BY a.published_at DESC LIMIT 50`,
    [`user:${req.user.id}`]
  );
  res.json({ data: annRes.rows, venueId });
});

router.get('/api/merchant/announcements/events', requireAuth, async (req, res) => {
  initSseResponse(req, res);
  const cleanup = addToMapSet(merchantAnnouncementStreams, req.user.id, res);
  req.on('close', cleanup);
  const annRes = await query(
    `SELECT a.*,
            EXISTS (
              SELECT 1 FROM announcement_reads ar
              WHERE ar.announcement_id = a.id AND ar.reader_key = $1
            ) AS read
     FROM announcements a
     WHERE a.status = 'published' AND a.audience IN ('all', 'merchants')
     ORDER BY a.published_at DESC LIMIT 50`,
    [`user:${req.user.id}`]
  ).catch(() => ({ rows: [] }));
  sendSseEvent(res, 'annonces', annRes.rows);
});

router.post('/api/merchant/announcements/:id/read', requireAuth, async (req, res) => {
  await query(
    `INSERT INTO announcement_reads (announcement_id, reader_key) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.params.id, `user:${req.user.id}`]
  );
  res.json({ data: { ok: true } });
});

module.exports = router;
