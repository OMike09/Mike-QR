CREATE TABLE kit77_mouvements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id uuid NOT NULL,
  boisson_id uuid NOT NULL,
  boisson_nom text NOT NULL,
  acteur_id uuid NOT NULL,
  acteur_nom text NOT NULL,
  nature text NOT NULL CHECK (nature IN ('reapprovisionnement','initialisation','ajustement')),
  avant integer NOT NULL CHECK (avant >= 0),
  apres integer NOT NULL CHECK (apres >= 0),
  date_mouvement timestamptz NOT NULL DEFAULT now(),
  requete_id uuid,
  FOREIGN KEY (venue_id,boisson_id) REFERENCES kit76_boissons(venue_id,id),
  CHECK (avant <> apres),
  CHECK (nature <> 'reapprovisionnement' OR (requete_id IS NOT NULL AND apres > avant)),
  UNIQUE (venue_id,requete_id)
);
CREATE INDEX kit77_mouvements_jour ON kit77_mouvements(venue_id,date_mouvement DESC,id DESC);
