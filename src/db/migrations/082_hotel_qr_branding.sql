ALTER TABLE hotel_activities ADD COLUMN qr_image_source text CHECK (qr_image_source IN ('simple','logo','photo'));
