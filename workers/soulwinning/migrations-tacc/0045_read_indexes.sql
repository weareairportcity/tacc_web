-- Fewer rows read (D1 free tier: 5M a day; 82% used on 6 Dec 2026).
-- Undo with migrations-tacc/down/0045_read_indexes.down.sql.

-- Room types count fully paid men and women per type on every camp page:
-- this lets each count read only those people, not everyone of the type.
CREATE INDEX camp_registrations_type_paid_idx ON camp_registrations (room_type_id, gender, status) WHERE deleted_at IS NULL;

-- Who made each room (Keys) and who to filter History by: one camp's
-- actions or actors, not the camp's whole audit log.
CREATE INDEX camp_audit_log_camp_action_idx ON camp_audit_log (camp_id, action);
CREATE INDEX camp_audit_log_camp_actor_idx ON camp_audit_log (camp_id, actor);

-- The unread badge on every page: only unread rows.
CREATE INDEX camp_inbox_unread_idx ON camp_inbox (owner) WHERE read_at IS NULL;
