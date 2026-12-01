-- ============================================================================================
-- 021 — Personnalisation par INTERFACE (point 3 de l'intervention complémentaire)
-- --------------------------------------------------------------------------------------------
-- Le PDG choisit déjà 7 couleurs GLOBALES (depuis la phase 6.5). Il doit pouvoir aller plus loin :
-- une interface peut avoir sa propre apparence sans casser les autres, et un réglage global doit
-- pouvoir être « forcé » (le marchand ne l'écrase pas).
--
-- Deux besoins distincts :
--   1. des COULEURS par interface  → table dédiée, une ligne par interface, colonnes facultatives
--      (NULL = « on prend la valeur globale »). Aucune couleur existante n'est recopiée ni perdue ;
--   2. des RÉGLAGES DE FORME (typo, boutons, cartes, bordures, menus, notifications, statuts) qui
--      peuvent être globaux OU propres à une interface → même table, colonnes typées.
--
-- ADD-only : aucune colonne supprimée, aucune valeur écrasée, aucun compte touché.
-- Sauvegarde préalable : sauvegardes/avant-point3-*.dump
-- ============================================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS apparence_interfaces (
  -- « global » = la charte commune ; les autres valeurs correspondent aux 6 interfaces réelles.
  interface       text PRIMARY KEY
                  CHECK (interface IN ('global','connexion','client','inscription','administration','marchand','equipe')),
  -- Couleurs : NULL signifie « hérite du global ». Une valeur = cette interface l'impose.
  accent_color    text CHECK (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  background_color text CHECK (background_color ~ '^#[0-9a-fA-F]{6}$'),
  surface_color   text CHECK (surface_color ~ '^#[0-9a-fA-F]{6}$'),
  text_color      text CHECK (text_color ~ '^#[0-9a-fA-F]{6}$'),
  heading_color   text CHECK (heading_color ~ '^#[0-9a-fA-F]{6}$'),
  notification_color text CHECK (notification_color ~ '^#[0-9a-fA-F]{6}$'),
  price_color     text CHECK (price_color ~ '^#[0-9a-fA-F]{6}$'),
  -- Formes : une seule valeur par réglage et par interface (le global sert de défaut).
  police          text CHECK (police IN ('systeme','serif','arrondie')),
  taille_texte    text CHECK (taille_texte IN ('normale','grande')),
  boutons         text CHECK (boutons IN ('arrondis','carres')),
  cartes          text CHECK (cartes IN ('ombrées','plates','bordées')),
  bordures        text CHECK (bordures IN ('fine','marquee','aucune')),
  menu            text CHECK (menu IN ('sombre','clair')),
  notifications   text CHECK (notifications IN ('pastille','bandeau')),
  statuts         text CHECK (statuts IN ('pastilles','etiquettes')),
  -- Traçabilité : qui a modifié, quand. Utile au PDG et à l'audit.
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid REFERENCES users(id) ON DELETE SET NULL
);

-- Une ligne par interface, avec les valeurs par défaut du global (aucune couleur forcée au départ :
-- NULL = hérite). Aucune personnalisation existante n'est touchée.
INSERT INTO apparence_interfaces (interface) VALUES
  ('global'), ('connexion'), ('client'), ('inscription'), ('administration'), ('marchand'), ('equipe')
ON CONFLICT (interface) DO NOTHING;

-- Journal des applications : le PDG doit pouvoir savoir ce qui a été appliqué, quand, et à quoi.
-- (L'audit_log général garde déjà une trace ; cette table sert à l'écran « Apparence ».)
CREATE TABLE IF NOT EXISTS apparence_historique (
  id           bigserial PRIMARY KEY,
  interface    text NOT NULL,
  portee       text NOT NULL CHECK (portee IN ('interface','toutes')),
  valeurs      jsonb NOT NULL,
  applique_par uuid REFERENCES users(id) ON DELETE SET NULL,
  applique_le  timestamptz NOT NULL DEFAULT now()
);

COMMIT;
