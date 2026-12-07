-- Undoes 0045_read_indexes.sql.
DROP INDEX IF EXISTS camp_registrations_type_paid_idx;
DROP INDEX IF EXISTS camp_audit_log_camp_action_idx;
DROP INDEX IF EXISTS camp_audit_log_camp_actor_idx;
DROP INDEX IF EXISTS camp_inbox_unread_idx;
DELETE FROM d1_migrations WHERE name = '0045_read_indexes.sql';
