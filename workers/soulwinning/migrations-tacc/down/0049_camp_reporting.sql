ALTER TABLE camps DROP COLUMN reporting;
DELETE FROM d1_migrations WHERE name = '0049_camp_reporting.sql';
