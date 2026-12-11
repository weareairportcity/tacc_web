-- The food team (Dec 2026): eight sign-in codes ('food', scope_value 'Food
-- team 1'…'Food team 8'). Whoever types one gives their name (holder_name),
-- and the food scans they make carry it. Only the allowed kinds change: ids,
-- hashes and every column are copied as they are, so nobody is signed out.
DROP VIEW IF EXISTS camp_key_owners;
CREATE TABLE camp_leader_codes_new (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('fellowship', 'pfcc', 'group', 'medical', 'keys', 'food')),
  scope_value TEXT NOT NULL,
  holder_name TEXT,
  code_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  scope_gender TEXT CHECK (scope_gender IN ('male', 'female'))
);
INSERT INTO camp_leader_codes_new (id, created_at, scope_kind, scope_value, holder_name, code_hash, created_by, last_used_at, revoked_at, scope_gender)
  SELECT id, created_at, scope_kind, scope_value, holder_name, code_hash, created_by, last_used_at, revoked_at, scope_gender FROM camp_leader_codes;
DROP INDEX IF EXISTS camp_leader_codes_active_idx;
DROP TABLE camp_leader_codes;
ALTER TABLE camp_leader_codes_new RENAME TO camp_leader_codes;
CREATE UNIQUE INDEX camp_leader_codes_active_idx ON camp_leader_codes (scope_kind, scope_value, COALESCE(holder_name, '')) WHERE revoked_at IS NULL;

-- camp_key_owners reads this table: dropped first, made again as it was.
CREATE VIEW camp_key_owners AS
SELECT kr.room_id, kr.holder_name
FROM camp_key_rooms kr JOIN camp_rooms x ON x.id = kr.room_id
WHERE EXISTS (
  SELECT 1 FROM camp_leader_codes k
  WHERE k.scope_kind = 'keys' AND k.scope_value = x.room_type_id AND k.holder_name = kr.holder_name AND k.revoked_at IS NULL
);
