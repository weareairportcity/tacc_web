-- A practice camp's starting point (who was checked in, beds, keys), so "Reset" can put it back.
CREATE TABLE camp_practice_start (
  camp_id TEXT PRIMARY KEY REFERENCES camps (id) ON DELETE CASCADE,
  snapshot TEXT NOT NULL,
  saved_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
