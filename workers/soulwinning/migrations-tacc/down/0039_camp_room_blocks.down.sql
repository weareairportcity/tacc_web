-- Undoes 0039_camp_room_blocks.sql.
DROP INDEX camp_rooms_block_idx;
ALTER TABLE camp_rooms DROP COLUMN block_id;
DROP TABLE camp_room_blocks;

DELETE FROM d1_migrations WHERE name = '0039_camp_room_blocks.sql';
