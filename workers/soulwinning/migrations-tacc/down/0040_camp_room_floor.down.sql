-- Undoes 0040_camp_room_floor.sql.
ALTER TABLE camp_rooms DROP COLUMN floor;

DELETE FROM d1_migrations WHERE name = '0040_camp_room_floor.sql';
