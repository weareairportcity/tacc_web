-- Half price for a late arrival day, and rooms a coordinator keeps back.
-- Undo with migrations-tacc/down/0047_camp_half_day_reserved.down.sql.
--
-- camps.half_price_day: the arrival day that pays half ('' = no such day).
-- camp_registrations.full_price_pesewas: the room type's price as agreed.
-- price_pesewas stays "what they have to pay", and every page keeps using it:
-- on the half day it is half, or what they had already paid if that is more
-- (never above the full price), so nobody is owed money back and nobody who
-- changes to an earlier day escapes the difference. Triggers keep it right
-- whichever path changes the day, the money or the room type.
ALTER TABLE camps ADD COLUMN half_price_day TEXT NOT NULL DEFAULT '';
ALTER TABLE camp_registrations ADD COLUMN full_price_pesewas INTEGER;
UPDATE camp_registrations SET full_price_pesewas = price_pesewas;

-- A reserved room is filled by coordinators only (check-in, roommate links and
-- "Fill rooms for me" skip it).
ALTER TABLE camp_rooms ADD COLUMN reserved_at TEXT;
ALTER TABLE camp_rooms ADD COLUMN reserved_by TEXT;

CREATE TRIGGER camp_registrations_full_price_new AFTER INSERT ON camp_registrations
BEGIN
  UPDATE camp_registrations SET full_price_pesewas = NEW.price_pesewas WHERE id = NEW.id;
END;

CREATE TRIGGER camp_registrations_half_day_new AFTER INSERT ON camp_registrations
WHEN (SELECT half_price_day FROM camps WHERE id = NEW.camp_id) <> ''
BEGIN
  -- Its own copy of the full price, so it does not depend on which trigger ran first.
  UPDATE camp_registrations SET full_price_pesewas = NEW.price_pesewas WHERE id = NEW.id;
  UPDATE camp_registrations SET price_pesewas = CASE WHEN arrival_day <> '' AND arrival_day = (SELECT c.half_price_day FROM camps c WHERE c.id = camp_registrations.camp_id)
    THEN MAX(full_price_pesewas / 2, MIN(paid_pesewas, full_price_pesewas))
    ELSE full_price_pesewas END
  WHERE id = NEW.id AND status <> 'cancelled' AND full_price_pesewas IS NOT NULL;
  UPDATE camp_registrations SET status = CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END
  WHERE id = NEW.id AND status <> 'cancelled' AND status <> CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END;
END;

-- Moving room type sets price_pesewas to the new type's full price.
CREATE TRIGGER camp_registrations_full_price_move AFTER UPDATE OF room_type_id ON camp_registrations
WHEN NEW.room_type_id <> OLD.room_type_id
BEGIN
  UPDATE camp_registrations SET full_price_pesewas = NEW.price_pesewas WHERE id = NEW.id;
  UPDATE camp_registrations SET price_pesewas = CASE WHEN arrival_day <> '' AND arrival_day = (SELECT c.half_price_day FROM camps c WHERE c.id = camp_registrations.camp_id)
    THEN MAX(full_price_pesewas / 2, MIN(paid_pesewas, full_price_pesewas))
    ELSE full_price_pesewas END
  WHERE id = NEW.id AND (SELECT half_price_day FROM camps WHERE id = NEW.camp_id) <> '' AND status <> 'cancelled' AND full_price_pesewas IS NOT NULL;
  UPDATE camp_registrations SET status = CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END
  WHERE id = NEW.id AND (SELECT half_price_day FROM camps WHERE id = NEW.camp_id) <> '' AND status <> 'cancelled' AND status <> CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END;
END;

CREATE TRIGGER camp_registrations_half_day_follow AFTER UPDATE OF arrival_day, paid_pesewas ON camp_registrations
WHEN (SELECT half_price_day FROM camps WHERE id = NEW.camp_id) <> ''
BEGIN
  UPDATE camp_registrations SET price_pesewas = CASE WHEN arrival_day <> '' AND arrival_day = (SELECT c.half_price_day FROM camps c WHERE c.id = camp_registrations.camp_id)
    THEN MAX(full_price_pesewas / 2, MIN(paid_pesewas, full_price_pesewas))
    ELSE full_price_pesewas END
  WHERE id = NEW.id AND status <> 'cancelled' AND full_price_pesewas IS NOT NULL;
  UPDATE camp_registrations SET status = CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END
  WHERE id = NEW.id AND status <> 'cancelled' AND status <> CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END;
END;

CREATE TRIGGER camps_half_price_day_set AFTER UPDATE OF half_price_day ON camps
WHEN NEW.half_price_day <> OLD.half_price_day
BEGIN
  UPDATE camp_registrations SET price_pesewas = CASE WHEN arrival_day <> '' AND arrival_day = (SELECT c.half_price_day FROM camps c WHERE c.id = camp_registrations.camp_id)
    THEN MAX(full_price_pesewas / 2, MIN(paid_pesewas, full_price_pesewas))
    ELSE full_price_pesewas END
  WHERE camp_id = NEW.id AND status <> 'cancelled' AND full_price_pesewas IS NOT NULL;
  UPDATE camp_registrations SET status = CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END
  WHERE camp_id = NEW.id AND status <> 'cancelled' AND status <> CASE WHEN paid_pesewas >= price_pesewas THEN 'fully_paid' WHEN paid_pesewas > 0 THEN 'partially_paid' ELSE 'registered' END;
END;
