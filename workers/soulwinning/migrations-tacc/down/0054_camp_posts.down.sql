ALTER TABLE camp_scheduled_sends DROP COLUMN photos_json;
DROP TABLE camp_posts;
DELETE FROM d1_migrations WHERE name = '0054_camp_posts.sql';
