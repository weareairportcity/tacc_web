-- Undoes 0061_camp_attendance.sql.
DROP INDEX IF EXISTS camp_attendance_camp_idx;
DROP TABLE IF EXISTS camp_attendance;

DELETE FROM d1_migrations WHERE name = '0061_camp_attendance.sql';
