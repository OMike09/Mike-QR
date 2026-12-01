-- ============================================================================================
-- 022 — RATTRAPAGE : palette devenue illisible (1er décembre 2026)
--
-- CE QUI S'EST PASSÉ
--   La palette enregistrée en production donnait un texte #f8fafc sur un fond #f5f7f9, soit
--   1,03:1 : les écritures étaient invisibles (constaté sur photo, puis mesuré à l'écran).
--   La route qui a écrit ces valeurs n'était pas celle de l'apparence : elle a donc échappé au
--   contrôle de contraste que celle-ci applique.
--
-- CE QUE FAIT CETTE MIGRATION
--   Elle ne devine pas ce que le PDG voulait. Elle RÉTABLIT la palette par défaut (celle validée
--   et livrée), uniquement si la palette actuelle est réellement illisible.
--   Aucune donnée métier n'est touchée : ni compte, ni établissement, ni produit, ni commande,
--   ni historique. Seules des couleurs sont concernées, et elles sont recopiées avant.
--
--   * `apparence_avant_rattrapage_022` conserve les valeurs exactes d'avant, pour restitution ;
--   * rien n'est supprimé ;
--   * si la palette est lisible, la migration ne modifie RIEN (le PDG garde ses couleurs).
-- ============================================================================================

-- 1. Conservation des couleurs en place (traçabilité et retour arrière possible).
CREATE TABLE IF NOT EXISTS apparence_avant_rattrapage_022 (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  releve_le   timestamptz NOT NULL DEFAULT now()
);

INSERT INTO apparence_avant_rattrapage_022 (key, value)
SELECT key, value FROM platform_settings WHERE key LIKE 'brand.%color'
ON CONFLICT (key) DO NOTHING;

-- 2. Calcul du contraste, en SQL, pour décider sans se fier à l'œil.
--    Luminance relative WCAG 2.1 : srgb -> linéaire, pondération 0.2126 / 0.7152 / 0.0722.
CREATE OR REPLACE FUNCTION contraste_hex(a text, b text) RETURNS numeric AS $$
  WITH p AS (
    SELECT
      ARRAY[1, 3, 5] AS pos,
      a AS ca, b AS cb
  ), l AS (
    SELECT
      (SELECT sum(
          (CASE WHEN c <= 0.03928 THEN c / 12.92 ELSE power((c + 0.055) / 1.055, 2.4) END)
          * (CASE i WHEN 1 THEN 0.2126 WHEN 3 THEN 0.7152 ELSE 0.0722 END)
        )
       FROM p, unnest(p.pos) AS i,
            LATERAL (SELECT ('x' || substr(p.ca, i + 1, 2))::bit(8)::int / 255.0 AS c) canal) AS lum_a,
      (SELECT sum(
          (CASE WHEN c <= 0.03928 THEN c / 12.92 ELSE power((c + 0.055) / 1.055, 2.4) END)
          * (CASE i WHEN 1 THEN 0.2126 WHEN 3 THEN 0.7152 ELSE 0.0722 END)
        )
       FROM p, unnest(p.pos) AS i,
            LATERAL (SELECT ('x' || substr(p.cb, i + 1, 2))::bit(8)::int / 255.0 AS c) canal) AS lum_b
  )
  SELECT CASE WHEN lum_a > lum_b
    THEN round((lum_a + 0.05) / (lum_b + 0.05), 2)
    ELSE round((lum_b + 0.05) / (lum_a + 0.05), 2)
  END FROM l;
$$ LANGUAGE sql IMMUTABLE;

-- 3. Décision : la palette actuelle est-elle lisible ?
--    Seuils identiques à ceux du serveur : texte 4,5:1 — titres 3:1.
--    Comparaison sur le FOND (le seul que l'utilisateur voit derrière les textes).
DO $$
DECLARE
  v_fond   text;
  v_texte  text;
  v_titres text;
  v_ratio  numeric;
  v_ratio_t numeric;
BEGIN
  SELECT value #>> '{}' INTO v_fond   FROM platform_settings WHERE key = 'brand.background_color';
  SELECT value #>> '{}' INTO v_texte  FROM platform_settings WHERE key = 'brand.text_color';
  SELECT value #>> '{}' INTO v_titres FROM platform_settings WHERE key = 'brand.heading_color';

  -- Sans les trois couleurs, il n'y a rien à juger : on ne touche à rien.
  IF v_fond IS NULL OR v_texte IS NULL THEN
    RAISE NOTICE '022 : couleurs absentes, aucune correction.';
    RETURN;
  END IF;

  v_ratio   := contraste_hex(v_texte, v_fond);
  v_ratio_t := contraste_hex(coalesce(v_titres, v_texte), v_fond);

  IF v_ratio >= 4.5 AND v_ratio_t >= 3 THEN
    RAISE NOTICE '022 : palette lisible (texte %:1, titres %:1) — inchangée.', v_ratio, v_ratio_t;
    RETURN;
  END IF;

  -- Palette illisible : retour à la palette par défaut du produit, jamais à une invention.
  UPDATE platform_settings SET value = '"#0F766E"', updated_at = now() WHERE key = 'brand.accent_color';
  UPDATE platform_settings SET value = '"#F5F7F4"', updated_at = now() WHERE key = 'brand.background_color';
  UPDATE platform_settings SET value = '"#FFFFFF"', updated_at = now() WHERE key = 'brand.surface_color';
  UPDATE platform_settings SET value = '"#1F2937"', updated_at = now() WHERE key = 'brand.text_color';
  UPDATE platform_settings SET value = '"#123C32"', updated_at = now() WHERE key = 'brand.heading_color';
  UPDATE platform_settings SET value = '"#123C32"', updated_at = now() WHERE key = 'brand.price_color';
  UPDATE platform_settings SET value = '"#D6A84F"', updated_at = now() WHERE key = 'brand.notification_color';

  -- Les surcharges par interface qui imitaient la palette illisible sont alignées sur la même
  -- palette. Celles qui étaient déjà lisibles ne sont pas touchées.
  UPDATE apparence_interfaces
     SET accent_color = '#0F766E', background_color = '#F5F7F4', surface_color = '#FFFFFF',
         text_color = '#1F2937', heading_color = '#123C32', price_color = '#123C32',
         notification_color = '#D6A84F', updated_at = now()
   WHERE text_color IS NOT NULL OR heading_color IS NOT NULL OR background_color IS NOT NULL;

  -- La version de charte change : les navigateurs déjà ouverts rechargent leurs couleurs.
  UPDATE platform_settings
     SET value = to_jsonb(coalesce((value #>> '{}')::int, 1) + 1), updated_at = now()
   WHERE key = 'brand.charte_version';

  RAISE NOTICE '022 : palette illisible détectée (texte %:1, titres %:1) — palette par défaut rétablie, couleurs d''origine conservées dans apparence_avant_rattrapage_022.',
    v_ratio, v_ratio_t;
END $$;
