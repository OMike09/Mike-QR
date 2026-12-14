CREATE TABLE hotel_staff_message_reads (
 stay_id uuid NOT NULL REFERENCES hotel_room_schedule(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 read_at timestamptz NOT NULL,
 PRIMARY KEY (stay_id,user_id)
);
ALTER TABLE hotel_room_schedule ADD COLUMN guest_chat_read_at timestamptz;
CREATE INDEX hotel_guest_messages_unread_idx ON hotel_guest_messages(stay_id,author_kind,created_at);
