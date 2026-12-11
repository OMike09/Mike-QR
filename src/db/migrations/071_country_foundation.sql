CREATE TABLE platform_countries(code varchar(2) PRIMARY KEY CHECK(code ~ '^[A-Z]{2}$'),name text NOT NULL UNIQUE,is_active boolean NOT NULL DEFAULT true);
INSERT INTO platform_countries(code,name) VALUES ('CI','Côte d’Ivoire'),('BF','Burkina Faso'),('ML','Mali'),('TG','Togo');
ALTER TABLE users ADD COLUMN country_code varchar(2) REFERENCES platform_countries(code), ADD CONSTRAINT users_id_country_key UNIQUE(id,country_code);
ALTER TABLE venues ADD COLUMN country_code varchar(2) REFERENCES platform_countries(code);
ALTER TABLE qr_gallery_entries ADD COLUMN country_code varchar(2) REFERENCES platform_countries(code), ADD COLUMN brand_name text NOT NULL DEFAULT '' CHECK (char_length(brand_name)<=120);
CREATE INDEX users_country_manager_idx ON users(country_code,merchant_manager_id) WHERE deleted_at IS NULL;
CREATE INDEX venues_country_owner_idx ON venues(country_code,owner_id) WHERE deleted_at IS NULL;
CREATE INDEX qr_gallery_country_state_idx ON qr_gallery_entries(country_code,state,category,name);
CREATE TABLE country_registration_routing(country_code varchar(2) PRIMARY KEY REFERENCES platform_countries(code),manager_id uuid NOT NULL,updated_by uuid NOT NULL REFERENCES users(id),updated_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(manager_id,country_code) REFERENCES users(id,country_code) ON DELETE CASCADE);

INSERT INTO permissions(code,label,category) VALUES ('gallery.publish_country','Publier dans la galerie de son pays','Galerie');
