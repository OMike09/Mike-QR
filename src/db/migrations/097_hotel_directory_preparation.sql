CREATE TABLE hotel_directory_preparation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 price_xof integer CHECK (price_xof BETWEEN 1 AND 1000000),
 pass_minutes integer NOT NULL DEFAULT 120 CHECK (pass_minutes BETWEEN 1 AND 10080),
 updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO hotel_directory_preparation(singleton) VALUES (true);
