INSERT INTO roles(code,label,scope,description) VALUES('hotel_employee','Employé hôtelier','staff','Accès aux seules permissions hôtelières attribuées pour un établissement.');
CREATE TABLE hotel_housekeeping (
 venue_id uuid NOT NULL,
 room_id uuid NOT NULL,
 user_id uuid NOT NULL,
 assigned_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(room_id),
 FOREIGN KEY(room_id,venue_id) REFERENCES hotel_rooms(id,venue_id),
 FOREIGN KEY(venue_id,user_id) REFERENCES venue_members(venue_id,user_id)
);
