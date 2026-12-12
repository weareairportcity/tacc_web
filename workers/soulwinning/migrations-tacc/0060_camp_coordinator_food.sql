-- Settings can take the Food tab off coordinators' scanners (Dec 2026): the food
-- team and leaders scan food, and coordinators keep to check-in. 1: shown.
ALTER TABLE camps ADD COLUMN coordinator_food INTEGER NOT NULL DEFAULT 1 CHECK (coordinator_food IN (0, 1));
