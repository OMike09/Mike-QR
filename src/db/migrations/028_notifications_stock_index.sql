-- ============================================================================================
-- 028 — INDEX DES NOTIFICATIONS NON LUES PAR ÉTABLISSEMENT ET DESTINATAIRE
-- Les alertes de rupture sont persistantes et interrogées depuis les espaces marchand/personnel.
-- Aucun message ni compte existant n'est modifié.
-- ============================================================================================

CREATE INDEX IF NOT EXISTS notifications_venue_user_unread_idx
  ON notifications (venue_id, user_id, created_at DESC)
  WHERE read_at IS NULL;
