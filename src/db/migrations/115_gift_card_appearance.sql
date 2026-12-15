ALTER TABLE venue_gift_controls
 ADD COLUMN card_model text NOT NULL DEFAULT 'classique' CHECK(card_model IN ('classique','ticket','confettis')),
 ADD COLUMN card_color text NOT NULL DEFAULT 'or' CHECK(card_color IN ('or','emeraude','ocean','rubis','violet'));
