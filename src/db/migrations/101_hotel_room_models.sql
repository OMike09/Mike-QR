CREATE TABLE hotel_room_models (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES venues(id),
 name text NOT NULL,
 UNIQUE (venue_id,id)
);
CREATE TABLE hotel_room_variants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL,
 model_id uuid NOT NULL,
 label text NOT NULL,
 UNIQUE (venue_id,id),
 FOREIGN KEY (venue_id,model_id) REFERENCES hotel_room_models(venue_id,id)
);
ALTER TABLE hotel_rooms ADD COLUMN model_variant_id uuid;
ALTER TABLE hotel_rooms ADD FOREIGN KEY (venue_id,model_variant_id) REFERENCES hotel_room_variants(venue_id,id);
CREATE INDEX hotel_rooms_variant_live ON hotel_rooms(venue_id,model_variant_id,id) WHERE archived_at IS NULL AND model_variant_id IS NOT NULL;
