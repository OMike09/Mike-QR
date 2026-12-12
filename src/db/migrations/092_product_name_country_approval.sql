CREATE TABLE product_name_country_approvals (
 gallery_entry_id uuid NOT NULL REFERENCES qr_gallery_entries(id),
 country_code text NOT NULL REFERENCES platform_countries(code),
 approved_by uuid NOT NULL REFERENCES users(id),
 approved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (gallery_entry_id,country_code)
);
