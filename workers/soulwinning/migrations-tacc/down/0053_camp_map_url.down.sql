ALTER TABLE camps DROP COLUMN map_url;
DELETE FROM d1_migrations WHERE name = '0053_camp_map_url.sql';
