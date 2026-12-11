ALTER TABLE camp_complaints DROP COLUMN category;
DELETE FROM d1_migrations WHERE name = '0056_camp_complaint_category.sql';
