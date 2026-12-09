-- Duplicates: a pair a coordinator has looked at and said is two different people.
-- a_id < b_id, so each pair is stored once.
CREATE TABLE camp_duplicate_dismissals (
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  a_id TEXT NOT NULL REFERENCES camp_registrations (id) ON DELETE CASCADE,
  b_id TEXT NOT NULL REFERENCES camp_registrations (id) ON DELETE CASCADE,
  dismissed_by TEXT NOT NULL,
  dismissed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (a_id, b_id),
  CHECK (a_id < b_id)
);
CREATE INDEX camp_duplicate_dismissals_camp ON camp_duplicate_dismissals (camp_id);
