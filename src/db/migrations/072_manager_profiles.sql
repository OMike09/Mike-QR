CREATE TABLE manager_permission_profiles (
 code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{2,39}$'),
 label text NOT NULL CHECK (char_length(label) BETWEEN 3 AND 80),
 permissions text[] NOT NULL DEFAULT '{}',
 updated_by uuid REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO manager_permission_profiles(code,label,permissions) VALUES
 ('lecture_locale','Lecture locale',ARRAY['merchants.view','stats.view_platform','orders.view']),
 ('instruction_locale','Instruction des inscriptions',ARRAY['merchants.view','merchants.validate','merchants.refuse']),
 ('galerie_locale','Gestion de la galerie locale',ARRAY['gallery.publish_country']);

INSERT INTO permissions(code,label,category) VALUES ('merchants.reset_access','Réinitialiser l’accès des Marchands attribués','Marchands');
