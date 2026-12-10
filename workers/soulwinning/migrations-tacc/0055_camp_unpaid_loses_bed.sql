-- No bed without full payment. When someone stops being fully paid (money moved away, refunded, or a
-- dearer room type) and has not checked in, their bed and group place are freed. Someone already at
-- camp keeps both, and the coordinator is warned.

-- A closed group's lock now only holds people who are fully paid.
DROP TRIGGER camp_group_members_leave;
CREATE TRIGGER camp_group_members_leave BEFORE DELETE ON camp_group_members
WHEN EXISTS (
  SELECT 1 FROM camp_groups g JOIN camps c ON c.id = g.camp_id
  WHERE g.id = OLD.group_id AND (g.locked_at IS NOT NULL OR date('now') > c.roommate_deadline_on)
) AND EXISTS (
  SELECT 1 FROM camp_registrations r JOIN camp_groups g ON g.id = OLD.group_id
  WHERE r.id = OLD.registration_id AND r.status = 'fully_paid' AND r.room_type_id = g.room_type_id AND r.gender = g.gender
)
BEGIN
  SELECT RAISE(ABORT, 'this group is locked');
END;

CREATE TRIGGER camp_registrations_unpaid_release AFTER UPDATE OF status ON camp_registrations
WHEN OLD.status = 'fully_paid' AND NEW.status NOT IN ('fully_paid', 'cancelled') AND NEW.checked_in_at IS NULL
BEGIN
  INSERT INTO camp_audit_log (camp_id, actor, action, entity, entity_id, before_json, after_json)
    SELECT NEW.camp_id, 'system', 'room.unassign', 'room', a.room_id,
      json_object('registration_id', NEW.id), json_object('reason', 'no longer fully paid')
    FROM camp_room_assignments a WHERE a.registration_id = NEW.id;
  DELETE FROM camp_room_assignments WHERE registration_id = NEW.id;
  UPDATE camp_groups SET owner_registration_id = (
      SELECT m.registration_id FROM camp_group_members m
      WHERE m.group_id = camp_groups.id AND m.registration_id <> NEW.id ORDER BY m.joined_at, m.rowid LIMIT 1)
    WHERE owner_registration_id = NEW.id
      AND EXISTS (SELECT 1 FROM camp_group_members m WHERE m.group_id = camp_groups.id AND m.registration_id <> NEW.id);
  DELETE FROM camp_group_members WHERE registration_id = NEW.id;
  DELETE FROM camp_groups WHERE owner_registration_id = NEW.id
    AND NOT EXISTS (SELECT 1 FROM camp_group_members m WHERE m.group_id = camp_groups.id);
END;
