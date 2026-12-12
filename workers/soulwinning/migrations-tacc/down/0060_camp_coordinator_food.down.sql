-- Undoes 0060_camp_coordinator_food.sql.
ALTER TABLE camps DROP COLUMN coordinator_food;

DELETE FROM d1_migrations WHERE name = '0060_camp_coordinator_food.sql';
