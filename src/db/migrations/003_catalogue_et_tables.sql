-- ============================================================================================
-- 003 — CATALOGUE (catégories, produits, options) ET TABLES / POINTS DE SERVICE.
-- Chaque ligne commerciale porte venue_id : aucune requête ne peut mélanger deux établissements
-- sans le vouloir explicitement.
-- ============================================================================================

CREATE TABLE categories (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  name        libelle NOT NULL,
  description text NOT NULL DEFAULT '',
  position    integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX categories_nom_unique ON categories (venue_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX categories_venue_idx ON categories (venue_id, position) WHERE deleted_at IS NULL;
CREATE TRIGGER categories_updated_at BEFORE UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE products (
  id             identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id       identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  category_id    identifiant REFERENCES categories(id) ON DELETE SET NULL,
  name           libelle NOT NULL,
  description    text NOT NULL DEFAULT '',
  sku            code_court NOT NULL DEFAULT '',
  price_xof      montant_xof NOT NULL,
  compare_at_xof montant_xof,
  cost_xof       montant_xof,
  image_url      text NOT NULL DEFAULT '',
  -- Le stock n'est suivi que si le commerçant le demande : un maquis vend souvent « à la carte ».
  track_stock    boolean NOT NULL DEFAULT false,
  stock_quantity integer NOT NULL DEFAULT 0,
  is_available   boolean NOT NULL DEFAULT true,
  position       integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT products_prix_coherent CHECK (compare_at_xof IS NULL OR compare_at_xof >= price_xof),
  CONSTRAINT products_stock_coherent CHECK (track_stock = false OR stock_quantity >= 0)
);
-- Anti-doublon : un même nom de produit ne peut pas exister deux fois dans le même établissement.
CREATE UNIQUE INDEX products_nom_unique ON products (venue_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX products_venue_idx ON products (venue_id, is_available) WHERE deleted_at IS NULL;
CREATE INDEX products_categorie_idx ON products (category_id) WHERE deleted_at IS NULL;
CREATE INDEX products_recherche_idx ON products USING gin (to_tsvector('french', name || ' ' || description));
CREATE TRIGGER products_updated_at BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Options (taille, accompagnement, suppléments) : le prix final est TOUJOURS recalculé côté serveur.
CREATE TABLE product_options (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  identifiant NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name        libelle NOT NULL,
  price_xof   montant_xof NOT NULL DEFAULT 0,
  is_default  boolean NOT NULL DEFAULT false,
  position    integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (product_id, name)
);

-- ------------------------------------------------------------------ tables et points de service
-- Une table, un comptoir, un salon : le même objet. Le numéro est FOURNI PAR LE SERVEUR et gravé
-- dans le QR ; le client ne choisit jamais sa table.
CREATE TABLE service_points (
  id          identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id    identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  kind        code_court NOT NULL DEFAULT 'table' CHECK (kind IN ('table','counter','salon','room','spot')),
  label       libelle NOT NULL,                 -- « Table 4 », « Comptoir », « Chambre 12 »
  number      integer,                          -- numéro séquentiel fourni par le serveur
  seats       integer CHECK (seats IS NULL OR seats > 0),
  zone        code_court NOT NULL DEFAULT '',
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX service_points_numero_unique ON service_points (venue_id, kind, number)
  WHERE number IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX service_points_venue_idx ON service_points (venue_id) WHERE deleted_at IS NULL;
CREATE TRIGGER service_points_updated_at BEFORE UPDATE ON service_points FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Occupation d'une table : qui, depuis quand. Une libération n'efface jamais la ligne.
CREATE TABLE table_occupations (
  id                identifiant PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id          identifiant NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  service_point_id  identifiant NOT NULL REFERENCES service_points(id) ON DELETE CASCADE,
  opened_by         identifiant REFERENCES users(id) ON DELETE SET NULL,
  opened_at         timestamptz NOT NULL DEFAULT now(),
  closed_at         timestamptz,
  closed_by         identifiant REFERENCES users(id) ON DELETE SET NULL,
  close_reason      code_court NOT NULL DEFAULT '',
  guest_count       integer CHECK (guest_count IS NULL OR guest_count >= 0)
);
-- Une seule occupation ouverte par table, garantie par la base (pas par le code applicatif).
CREATE UNIQUE INDEX table_occupations_une_seule_ouverte
  ON table_occupations (service_point_id) WHERE closed_at IS NULL;
CREATE INDEX table_occupations_venue_idx ON table_occupations (venue_id, opened_at DESC);
