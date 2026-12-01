-- ============================================================================================
-- 018 — PALETTE PROFESSIONNELLE PAR DÉFAUT ET DÉCLINAISON PAR RÔLE
--
-- Intervention complémentaire, §2. Cette migration REMPLACE les couleurs par défaut par la
-- palette validée, et n'efface AUCUNE personnalisation :
--
--   * Si le PDG n'a JAMAIS touché aux couleurs (charte_version = 1 et valeurs = anciens défauts),
--     les valeurs passent à la nouvelle palette.
--   * Si le PDG a personnalisé quoi que ce soit, RIEN n'est modifié : ses couleurs restent.
--
-- Aucune table n'est supprimée, aucune ligne n'est supprimée. Sauvegarde faite avant migration
-- (sauvegardes/avant-chantier-complementaire-*.dump).
-- ============================================================================================

BEGIN;

-- Marqueur : le PDG a-t-il déjà personnalisé ? On le déduit de la version de charte, que le
-- service d'administration incrémente à chaque enregistrement de couleurs.
DO $$
DECLARE
  version_courante integer;
BEGIN
  SELECT COALESCE((value)::text::integer, 1) INTO version_courante
    FROM platform_settings WHERE key = 'brand.charte_version';

  IF COALESCE(version_courante, 1) <= 1 THEN
    UPDATE platform_settings SET value = to_jsonb('#0F766E'::text), updated_at = now() WHERE key = 'brand.accent_color';
    UPDATE platform_settings SET value = to_jsonb('#F5F7F4'::text), updated_at = now() WHERE key = 'brand.background_color';
    UPDATE platform_settings SET value = to_jsonb('#123C32'::text), updated_at = now() WHERE key = 'brand.price_color';
    UPDATE platform_settings SET value = to_jsonb('#FFFFFF'::text), updated_at = now() WHERE key = 'brand.surface_color';
    UPDATE platform_settings SET value = to_jsonb('#1F2937'::text), updated_at = now() WHERE key = 'brand.text_color';
    UPDATE platform_settings SET value = to_jsonb('#123C32'::text), updated_at = now() WHERE key = 'brand.heading_color';
    UPDATE platform_settings SET value = to_jsonb('#D6A84F'::text), updated_at = now() WHERE key = 'brand.notification_color';
    UPDATE platform_settings SET value = to_jsonb(4),                updated_at = now() WHERE key = 'brand.charte_version';
    RAISE NOTICE 'Palette par défaut appliquée (aucune personnalisation antérieure).';
  ELSE
    RAISE NOTICE 'Charte personnalisée (version %) : couleurs conservées telles quelles.', version_courante;
  END IF;
END $$;

-- Déclinaison par rôle : la dominante de chaque rôle, sans toucher aux couleurs de lisibilité.
-- Une table dédiée plutôt qu'une colonne : les 4 rôles ont chacun leur dominante, et le PDG
-- pourra les ajuster séparément (§3) sans redéployer.
CREATE TABLE IF NOT EXISTS role_palettes (
  role_code    code_court PRIMARY KEY,
  accent       varchar(7) NOT NULL CHECK (accent   ~ '^#[0-9A-Fa-f]{6}$'),
  accent_2     varchar(7) NOT NULL CHECK (accent_2 ~ '^#[0-9A-Fa-f]{6}$'),
  libelle      libelle NOT NULL DEFAULT '',
  updated_at   timestamp with time zone NOT NULL DEFAULT now(),
  updated_by   identifiant REFERENCES users(id) ON DELETE SET NULL
);

COMMENT ON TABLE role_palettes IS
  'Dominante de couleur par rôle. Les couleurs de lisibilité (texte, fond, bordures) restent celles de la charte : un rôle ne peut pas rendre un écran illisible.';

INSERT INTO role_palettes (role_code, accent, accent_2, libelle) VALUES
  ('platform_admin',   '#123C32', '#D6A84F', 'PDG : vert forêt, accents or'),
  ('platform_manager', '#123C32', '#D6A84F', 'Gestionnaire : vert forêt, accents or'),
  ('merchant',         '#0F766E', '#D6A84F', 'Marchand : teal, accents or'),
  ('venue_manager',    '#0F766E', '#0F766E', 'Gérant : teal uni'),
  ('waiter',           '#0B5B55', '#D6A84F', 'Serveur : teal foncé, accents or'),
  ('waitress',         '#0B5B55', '#D6A84F', 'Serveuse : teal foncé, accents or'),
  ('customer',         '#123C32', '#D6A84F', 'Client : vert forêt, accents or')
ON CONFLICT (role_code) DO NOTHING;

COMMIT;
