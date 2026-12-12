-- Attendance (Dec 2026): leaders (their own people) and the food team mark who has
-- arrived at camp. It gives no room: only a coordinator's or key distributor's
-- check-in does. Once per person. Checked in counts as present too. A pass scanned
-- again is flagged: repeats counts the extra scans (who and when are in History).
CREATE TABLE camp_attendance (
  registration_id TEXT PRIMARY KEY REFERENCES camp_registrations(id) ON DELETE CASCADE,
  camp_id TEXT NOT NULL REFERENCES camps(id) ON DELETE CASCADE,
  marked_at TEXT NOT NULL,
  marked_by TEXT NOT NULL,
  repeats INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX camp_attendance_camp_idx ON camp_attendance (camp_id, marked_at);
