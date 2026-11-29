-- ============================================================================================
-- 001 — FONDATIONS : extensions, types, conventions, rôles applicatifs, paramètres.
-- Toute la plateforme repose sur ces objets. Aucune table métier ici.
-- ============================================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid(), digest()
CREATE EXTENSION IF NOT EXISTS citext;     -- e-mails et identifiants insensibles à la casse
CREATE EXTENSION IF NOT EXISTS unaccent;   -- recherche tolérante (menus, établissements)

-- ------------------------------------------------------------------ convention d'identifiants
-- Choix : UUID v4 générés par la base. Jamais d'identifiant séquentiel exposé au client, donc
-- aucune énumération possible d'un établissement à l'autre.
-- ATTENTION : pas de DEFAULT sur le domaine. En PostgreSQL, le DEFAULT d'un domaine s'applique à
-- TOUTES les colonnes de ce type, y compris les clés étrangères nullables : une colonne
-- `granted_by` vide recevrait alors un UUID fantôme. Le défaut est posé colonne par colonne.
CREATE DOMAIN identifiant AS uuid;

-- Statuts et énumérations métier : des domaines texte avec contrainte, plutôt que des types ENUM
-- figés (un ENUM PostgreSQL ne peut pas perdre une valeur sans réécrire la table).
CREATE DOMAIN code_court AS varchar(40);
CREATE DOMAIN libelle AS varchar(160);
CREATE DOMAIN texte_long AS text;
CREATE DOMAIN montant_xof AS bigint CHECK (VALUE >= 0);
CREATE DOMAIN pourcentage AS numeric(5,2) CHECK (VALUE >= 0 AND VALUE <= 100);
CREATE DOMAIN email_normalise AS citext CHECK (VALUE ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
CREATE DOMAIN telephone AS varchar(32) CHECK (VALUE = '' OR VALUE ~ '^[0-9+().\s-]{7,32}$');
CREATE DOMAIN jeton_hash AS char(64) CHECK (VALUE ~ '^[0-9a-f]{64}$');   -- SHA-256 hexadécimal

-- ------------------------------------------------------------------ fonction updated_at commune
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ------------------------------------------------------------------ journal d'audit immuable
-- Une table d'audit ne doit jamais pouvoir être réécrite. Un trigger refuse UPDATE et DELETE :
-- même le propriétaire de la base ne peut pas effacer une trace par une requête ordinaire.
CREATE OR REPLACE FUNCTION refuser_modification_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Le journal d''audit est immuable (tentative de %).', TG_OP;
END $$;

-- ------------------------------------------------------------------ comptes et rôles
CREATE TABLE roles (
  code         code_court PRIMARY KEY,
  label        libelle NOT NULL,
  scope        code_court NOT NULL CHECK (scope IN ('platform','venue','staff','customer')),
  description  text NOT NULL DEFAULT '',
  is_system    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  code         code_court PRIMARY KEY,          -- ex. 'orders.update_status'
  label        libelle NOT NULL,
  category     code_court NOT NULL,
  description  text NOT NULL DEFAULT '',
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Table de liaison : un rôle porte N permissions. Les permissions EFFECTIVES d'un utilisateur
-- sont l'union de son rôle de base et de ses surcharges individuelles (voir user_permissions).
CREATE TABLE role_permissions (
  role_code        code_court NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  permission_code  code_court NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

-- ------------------------------------------------------------------ paramètres de la plateforme
-- Un paramètre = un document JSON versionné. Aucune donnée commerciale ici.
CREATE TABLE platform_settings (
  key         code_court PRIMARY KEY,
  value       jsonb NOT NULL DEFAULT '{}'::jsonb,
  description text NOT NULL DEFAULT '',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
