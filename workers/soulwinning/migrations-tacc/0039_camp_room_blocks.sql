-- Blocks under a room type (e.g. "David Yaw Anti Owusu Block"); a room can sit in one.
-- Undo with migrations-tacc/down/0039_camp_room_blocks.down.sql.
CREATE TABLE camp_room_blocks (
  id TEXT PRIMARY KEY,
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  room_type_id TEXT NOT NULL REFERENCES camp_room_types (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (room_type_id, name COLLATE NOCASE)
);
CREATE INDEX camp_room_blocks_type_idx ON camp_room_blocks (room_type_id);

-- Deleting a block leaves its rooms without one.
ALTER TABLE camp_rooms ADD COLUMN block_id TEXT REFERENCES camp_room_blocks (id) ON DELETE SET NULL;
CREATE INDEX camp_rooms_block_idx ON camp_rooms (block_id);
