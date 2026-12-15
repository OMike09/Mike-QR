ALTER TABLE hotel_directory_preparation ADD COLUMN access_mode text NOT NULL DEFAULT 'code_preview' CHECK(access_mode IN ('code','code_preview','electronic_preview'));
UPDATE hotel_directory_preparation SET access_code_required=true,price_xof=500,revision=revision+1 WHERE singleton;
CREATE TABLE hotel_directory_print_qrs (
 venue_id uuid PRIMARY KEY REFERENCES venues(id),
 public_code varchar(24) UNIQUE NOT NULL,
 created_by uuid REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO roles(code,label,scope) VALUES ('platform_agent','Agent Klean Services','platform') ON CONFLICT DO NOTHING;
CREATE TABLE platform_agent_tasks (
 user_id uuid PRIMARY KEY REFERENCES users(id),
 supervisor_id uuid NOT NULL REFERENCES users(id),
 create_merchant boolean NOT NULL DEFAULT false,
 create_reservation_qr boolean NOT NULL DEFAULT false,
 CHECK(user_id<>supervisor_id)
);
