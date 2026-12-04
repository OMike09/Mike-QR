-- Migration 037 : Tables d'archivage / sauvegarde non destructives avant évolution des modules
-- (Consignation, Stocks & Dépenses, Fournisseurs, Annonces)

CREATE TABLE IF NOT EXISTS backup_v070_snapshots (
  id TEXT PRIMARY KEY,
  source_table TEXT NOT NULL,
  row_data JSONB NOT NULL,
  backed_up_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_backup_v070_source ON backup_v070_snapshots(source_table);
