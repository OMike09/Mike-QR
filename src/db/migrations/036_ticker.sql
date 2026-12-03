CREATE TABLE ticker_state (id integer PRIMARY KEY CHECK(id=1), draft jsonb NOT NULL DEFAULT '{}'::jsonb, live jsonb, history jsonb NOT NULL DEFAULT '[]'::jsonb);
INSERT INTO ticker_state(id) VALUES(1);
