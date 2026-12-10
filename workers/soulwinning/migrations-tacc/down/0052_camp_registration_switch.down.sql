ALTER TABLE camps DROP COLUMN registration_switch;
DELETE FROM d1_migrations WHERE name = '0052_camp_registration_switch.sql';
