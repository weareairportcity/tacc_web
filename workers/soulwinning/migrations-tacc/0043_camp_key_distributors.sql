-- Key distributors (Dec 2026): a sign-in code per person ('keys', scope_value
-- = the room type id, holder_name = their name). They check in people of that
-- room type and hand out its room keys. Undo with
-- migrations-tacc/down/0043_camp_key_distributors.down.sql. Ids and hashes are
-- copied as they are, so everyone signed in stays signed in.
CREATE TABLE camp_leader_codes_new (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('fellowship', 'pfcc', 'group', 'medical', 'keys')),
  scope_value TEXT NOT NULL,
  holder_name TEXT,
  code_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
INSERT INTO camp_leader_codes_new (id, created_at, scope_kind, scope_value, holder_name, code_hash, created_by, last_used_at, revoked_at)
  SELECT id, created_at, scope_kind, scope_value, holder_name, code_hash, created_by, last_used_at, revoked_at FROM camp_leader_codes;
DROP INDEX IF EXISTS camp_leader_codes_active_idx;
DROP TABLE camp_leader_codes;
ALTER TABLE camp_leader_codes_new RENAME TO camp_leader_codes;
CREATE UNIQUE INDEX camp_leader_codes_active_idx ON camp_leader_codes (scope_kind, scope_value, COALESCE(holder_name, '')) WHERE revoked_at IS NULL;

-- Where each room's key is. No row means it's still with the key
-- distributors. bearer_id set: handed to that person, by given_by (an actor:
-- 'leader:keys:<name>' or a coordinator's email) whose app is given_owner
-- ('leader:<code id>' or 'staff:<email>'), so they hear when it's taken back.
-- bearer_id NULL with a row: taken back, with the distributors again. Every change is also
-- in camp_audit_log ('key.give' / 'key.take', entity 'room') for the history.
CREATE TABLE camp_room_keys (
  room_id TEXT PRIMARY KEY REFERENCES camp_rooms (id) ON DELETE CASCADE,
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  bearer_id TEXT REFERENCES camp_registrations (id) ON DELETE SET NULL,
  given_by TEXT,
  given_owner TEXT,
  given_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX camp_room_keys_camp_idx ON camp_room_keys (camp_id);
