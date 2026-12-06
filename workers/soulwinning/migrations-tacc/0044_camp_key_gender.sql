-- Two key distributors can share a room type (Dec 2026): each then looks
-- after its men's or its women's rooms only. NULL: all the room type's rooms.
-- Undo with migrations-tacc/down/0044_camp_key_gender.down.sql.
ALTER TABLE camp_leader_codes ADD COLUMN scope_gender TEXT CHECK (scope_gender IN ('male', 'female'));
