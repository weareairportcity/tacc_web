-- Complaints say what they're about: their room, or something else.
-- Coordinators filter and export by it.
ALTER TABLE camp_complaints ADD COLUMN category TEXT NOT NULL DEFAULT 'other' CHECK (category IN ('room', 'other'));

-- Earlier complaints had no choice: the ones that read like a room problem count as room.
UPDATE camp_complaints SET category = 'room'
WHERE lower(body) LIKE '%room%' OR lower(body) LIKE '%light%' OR lower(body) LIKE '%water%' OR lower(body) LIKE '%fan%'
   OR lower(body) LIKE '%tap%' OR lower(body) LIKE '%washroom%' OR lower(body) LIKE '%toilet%' OR lower(body) LIKE '%bed%'
   OR lower(body) LIKE '%door%' OR lower(body) LIKE '%key%' OR lower(body) LIKE '% ac %' OR lower(body) LIKE 'the ac %'
   OR lower(body) LIKE '%socket%' OR lower(body) LIKE '%shower%';
