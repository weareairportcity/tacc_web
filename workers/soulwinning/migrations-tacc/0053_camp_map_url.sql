-- The venue's exact pin on Google Maps. Empty falls back to a search for the venue's name.
ALTER TABLE camps ADD COLUMN map_url TEXT;
