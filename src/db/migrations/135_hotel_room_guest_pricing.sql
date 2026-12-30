-- Les routes Hôtellerie utilisent ces colonnes depuis l'ajout du tarif invité.
-- Conservation des anciennes chambres : NULL reprend la capacité normale, 0 n'ajoute aucun frais.
ALTER TABLE hotel_rooms
  ADD COLUMN IF NOT EXISTS included_guests integer CHECK (included_guests BETWEEN 1 AND 100),
  ADD COLUMN IF NOT EXISTS extra_guest_nightly_xof integer NOT NULL DEFAULT 0
    CHECK (extra_guest_nightly_xof BETWEEN 0 AND 100000000);
