-- After-camp feedback also rates the Commune app. Older answers have none.
-- Undo with migrations-tacc/down/0062_camp_feedback_app_rating.down.sql.

ALTER TABLE camp_feedback ADD COLUMN app_rating INTEGER CHECK (app_rating BETWEEN 1 AND 5);
