-- Which floor a room is on (1 = ground floor), as the venue lists it. Empty until set.
-- Undo with migrations-tacc/down/0040_camp_room_floor.down.sql.
ALTER TABLE camp_rooms ADD COLUMN floor INTEGER CHECK (floor IS NULL OR (floor >= 1 AND floor <= 20));
