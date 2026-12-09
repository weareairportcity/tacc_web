-- Key distributors who see every room and key but act only on rooms given to them.
CREATE TABLE camp_key_owned_only (
  holder_name TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Key hand-outs sent from a phone that was offline: each has its own id, so sending twice does it once.
CREATE TABLE camp_key_ops (
  id TEXT PRIMARY KEY,
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX camp_key_ops_camp ON camp_key_ops (camp_id, created_at);
