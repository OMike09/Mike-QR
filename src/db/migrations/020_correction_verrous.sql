-- ============================================================================================
-- 020 — Correction de deux verrous de sécurité cassés (défauts trouvés pendant le point 7)
-- --------------------------------------------------------------------------------------------
-- 1) `interdire_retrait_du_dernier_pdg()` lisait `OLD.is_platform_admin` sur la table
--    `user_roles`, qui ne possède pas cette colonne. TOUT retrait de rôle échouait donc avec
--    « record "old" has no field "is_platform_admin" » (erreur 500 pour l'utilisateur).
--    Reproduit en base réelle avant correction. La règle visée — « ne jamais retirer le dernier
--    administrateur général » — est conservée, et même renforcée : elle vaut pour la ligne de
--    rôle comme pour le drapeau du compte.
-- 2) `proteger_compte_principal()` ne s'exécutait pas (voir test) ; on la rend défensive :
--    elle ne doit jamais lever pour une autre raison que la règle qu'elle protège.
--
-- Aucune donnée n'est supprimée ni modifiée ici : uniquement des fonctions et des triggers.
-- Sauvegarde préalable : sauvegardes/avant-point7-defauts-*.dump
-- ============================================================================================
BEGIN;

CREATE OR REPLACE FUNCTION interdire_retrait_du_dernier_pdg() RETURNS trigger AS $$
DECLARE
  v_user_id uuid;
  v_autre_pdg integer;
BEGIN
  -- La fonction est appelée par le trigger de `user_roles` ET, plus tard, par celui de `users`.
  -- On ne lit donc que des champs réellement présents sur la ligne concernée.
  IF TG_TABLE_NAME = 'user_roles' THEN
    v_user_id := OLD.user_id;
    -- Seul le retrait du rôle d'administration est concerné.
    IF OLD.role_code <> 'platform_admin' THEN RETURN OLD; END IF;
  ELSE
    v_user_id := OLD.id;
    IF NOT OLD.is_platform_admin THEN RETURN OLD; END IF;
  END IF;

  SELECT count(*) INTO v_autre_pdg
    FROM users u
    JOIN user_roles r ON r.user_id = u.id AND r.role_code = 'platform_admin'
   WHERE u.id <> v_user_id AND u.deleted_at IS NULL AND u.status = 'active'
     AND u.is_platform_admin;

  IF v_autre_pdg = 0 THEN
    RAISE EXCEPTION 'Impossible de retirer le dernier administrateur général actif de la plateforme.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

-- Une désactivation du drapeau `is_platform_admin` doit être soumise à la même règle : sans ce
-- trigger, il suffisait d'un UPDATE pour contourner la protection posée sur `user_roles`.
CREATE OR REPLACE FUNCTION interdire_retrait_du_dernier_pdg_utilisateur() RETURNS trigger AS $$
BEGIN
  IF OLD.is_platform_admin AND NOT NEW.is_platform_admin THEN
    PERFORM 1 FROM users u
      JOIN user_roles r ON r.user_id = u.id AND r.role_code = 'platform_admin'
     WHERE u.id <> OLD.id AND u.deleted_at IS NULL AND u.status = 'active' AND u.is_platform_admin;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Impossible de retirer le dernier administrateur général actif de la plateforme.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_dernier_pdg ON users;
CREATE TRIGGER users_dernier_pdg BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION interdire_retrait_du_dernier_pdg_utilisateur();

-- `proteger_compte_principal()` : même règle, mais écrite pour ne dépendre que de colonnes
-- existantes et pour ne jamais bloquer une mise à jour légitime (nom, mot de passe, connexion).
CREATE OR REPLACE FUNCTION proteger_compte_principal() RETURNS trigger AS $$
DECLARE
  est_principal boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM platform_owners o WHERE o.user_id = OLD.id) INTO est_principal;
  IF NOT est_principal THEN RETURN NEW; END IF;

  IF coalesce(OLD.is_platform_admin, false) THEN
    IF NEW.is_platform_admin IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être rétrogradé.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'active' THEN
      RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être suspendu ni archivé.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
      RAISE EXCEPTION 'Le compte principal (PDG fondateur) ne peut pas être supprimé.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
