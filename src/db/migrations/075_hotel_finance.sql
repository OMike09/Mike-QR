-- Les encaissements 073 restent dans hotel_receipts pour éviter une double reprise.
CREATE TABLE hotel_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 reservation_id uuid NOT NULL REFERENCES hotel_room_schedule(id),
 actor_id uuid NOT NULL REFERENCES users(id),
 amount_xof integer NOT NULL CHECK(amount_xof>0),
 method text NOT NULL CHECK(method IN ('cash','transfer','card','mobile','other')),
 operation_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(reservation_id,operation_id)
);
CREATE TABLE hotel_expenses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 venue_id uuid NOT NULL REFERENCES hotel_activities(venue_id),
 actor_id uuid NOT NULL REFERENCES users(id),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 160),
 amount_xof integer NOT NULL CHECK(amount_xof>0),
 expense_day date NOT NULL,
 operation_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(venue_id,operation_id)
);
CREATE INDEX hotel_expenses_period ON hotel_expenses(venue_id,expense_day);
