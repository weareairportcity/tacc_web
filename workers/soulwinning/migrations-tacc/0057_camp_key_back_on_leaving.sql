-- A room's key goes back to the key distributors when the person holding it
-- leaves that room, however they leave it: moved, swapped, unplaced, a room
-- type change, a cancellation. Written as a History line under "Commune".
CREATE TRIGGER camp_room_assignments_key_back
AFTER DELETE ON camp_room_assignments
WHEN EXISTS (SELECT 1 FROM camp_room_keys WHERE room_id = OLD.room_id AND bearer_id = OLD.registration_id)
BEGIN
  INSERT INTO camp_audit_log (camp_id, actor, action, entity, entity_id, before_json, after_json)
  SELECT k.camp_id, 'Commune', 'key.take', 'room', OLD.room_id,
    json_object('bearer_id', OLD.registration_id,
                'bearer_name', (SELECT full_name FROM camp_registrations WHERE id = OLD.registration_id),
                'room', (SELECT label FROM camp_rooms WHERE id = OLD.room_id)),
    json_object('reason', 'left the room')
  FROM camp_room_keys k WHERE k.room_id = OLD.room_id;
  UPDATE camp_room_keys SET bearer_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE room_id = OLD.room_id AND bearer_id = OLD.registration_id;
END;
