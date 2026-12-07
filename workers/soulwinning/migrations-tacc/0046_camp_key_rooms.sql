-- Key distributors can split a room type room by room (Dec 2026). A row says
-- which distributor (by name, so a replaced code keeps the rooms) holds that
-- room. No row: as before, whoever covers the room type (and gender half).
-- Undo with migrations-tacc/down/0046_camp_key_rooms.down.sql.
CREATE TABLE camp_key_rooms (
  room_id TEXT PRIMARY KEY REFERENCES camp_rooms (id) ON DELETE CASCADE,
  holder_name TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A row only counts while that distributor still has a code for the room's type.
CREATE VIEW camp_key_owners AS
SELECT kr.room_id, kr.holder_name
FROM camp_key_rooms kr JOIN camp_rooms x ON x.id = kr.room_id
WHERE EXISTS (
  SELECT 1 FROM camp_leader_codes k
  WHERE k.scope_kind = 'keys' AND k.scope_value = x.room_type_id AND k.holder_name = kr.holder_name AND k.revoked_at IS NULL
);
