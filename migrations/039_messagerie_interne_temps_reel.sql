-- Migration 039 : Messagerie interne professionnelle temps réel (PDG, Gestionnaires, Marchands, Gérants, Fournisseurs)

CREATE TABLE IF NOT EXISTS internal_conversations (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  venue_id TEXT,
  supplier_id TEXT,
  kind TEXT NOT NULL DEFAULT 'direct',
  created_by_user_id TEXT NOT NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_message_preview TEXT,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_venue ON internal_conversations(venue_id);
CREATE INDEX IF NOT EXISTS idx_conv_last_msg ON internal_conversations(last_message_at DESC);

CREATE TABLE IF NOT EXISTS internal_conversation_participants (
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_label TEXT,
  venue_id TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_read_at TIMESTAMPTZ,
  last_delivered_at TIMESTAMPTZ,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_part_user ON internal_conversation_participants(user_id);

CREATE TABLE IF NOT EXISTS internal_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  sender_user_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  venue_id TEXT,
  body TEXT NOT NULL,
  client_message_id TEXT,
  has_attachments BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_idempotency
  ON internal_messages(sender_user_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_msg_conv_created ON internal_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS internal_message_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  data_url TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_msg_attach_msg ON internal_message_attachments(message_id);

CREATE TABLE IF NOT EXISTS internal_message_status (
  message_id TEXT NOT NULL,
  recipient_user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent', -- 'sent' | 'delivered' | 'read'
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  PRIMARY KEY (message_id, recipient_user_id)
);

CREATE INDEX IF NOT EXISTS idx_msg_status_recipient ON internal_message_status(recipient_user_id, status);
