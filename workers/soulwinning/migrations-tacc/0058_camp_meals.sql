-- Food: the camp pass is scanned once per person per day for a meal.
-- The day is the date in Ghana (UTC), so one row per person per day.
CREATE TABLE camp_meals (
  registration_id TEXT NOT NULL REFERENCES camp_registrations (id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  given_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  given_by TEXT NOT NULL,
  PRIMARY KEY (registration_id, day)
);
CREATE INDEX camp_meals_day_idx ON camp_meals (camp_id, day, given_at);

-- A running total per day, so a scanning phone's refresh reads one row
-- (added and taken away in the same step as the scan, like camp_scan_counts).
CREATE TABLE camp_meal_counts (
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (camp_id, day)
);
