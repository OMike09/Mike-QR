-- Catalogue de types. Les modules métier restent explicitement activés.
CREATE TABLE venue_types (
 code code_court PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{0,39}$'),
 label varchar(100) NOT NULL CHECK (length(btrim(label)) > 0),
 profile varchar(16) NOT NULL DEFAULT 'common' CHECK (profile IN ('common','food_service','hotel')),
 registration_enabled boolean NOT NULL DEFAULT false
);
INSERT INTO venue_types(code,label,profile,registration_enabled) VALUES
 ('maquis','Maquis','food_service',true),('bar','Bar','food_service',true),
 ('restaurant','Restaurant','food_service',true),('hotel','Hôtellerie','hotel',true),
 ('fast_food','Restauration rapide','food_service',false),('cafe','Café','food_service',false),
 ('shop','Boutique','common',false),('store','Magasin','common',false),('other','Autre','common',false);
ALTER TABLE venues ADD CONSTRAINT venues_venue_type_registry_fkey FOREIGN KEY (venue_type) REFERENCES venue_types(code);
ALTER TABLE venues DROP CONSTRAINT venues_venue_type_check;
