-- Undoes 0044_camp_key_gender.sql: distributors go back to all their room type's rooms.
ALTER TABLE camp_leader_codes DROP COLUMN scope_gender;
DELETE FROM d1_migrations WHERE name = '0044_camp_key_gender.sql';
