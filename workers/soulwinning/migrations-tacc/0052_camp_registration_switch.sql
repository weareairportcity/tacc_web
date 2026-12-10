-- A coordinator's switch for registration: 'open' or 'closed' by hand; empty follows the dates.
ALTER TABLE camps ADD COLUMN registration_switch TEXT CHECK (registration_switch IN ('open', 'closed'));
