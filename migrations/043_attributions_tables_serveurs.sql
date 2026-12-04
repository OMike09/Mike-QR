-- Migration 043 : Attribution des tables aux serveurs/serveuses, mode partagé & historique

ALTER TABLE venues ADD COLUMN IF NOT EXISTS shared_table_mode BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS table_server_assignments (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL,
  service_point_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_display_name TEXT NOT NULL,
  role_code TEXT DEFAULT 'waiter',
  note TEXT,
  assigned_by_user_id TEXT,
  assigned_by_name TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  ended_by_user_id TEXT,
  ended_note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_table_assign_active ON table_server_assignments(venue_id, service_point_id, is_active);
CREATE INDEX IF NOT EXISTS idx_table_assign_user ON table_server_assignments(venue_id, user_id, is_active);
