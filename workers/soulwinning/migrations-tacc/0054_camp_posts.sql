-- A coordinator's long message or one with photos: kept once, and each person's notification opens it.
CREATE TABLE camp_posts (
  id TEXT PRIMARY KEY,
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  photos_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
ALTER TABLE camp_scheduled_sends ADD COLUMN photos_json TEXT;
