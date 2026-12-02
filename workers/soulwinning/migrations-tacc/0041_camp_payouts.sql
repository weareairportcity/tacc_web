-- Refunds sent through Moolre's Transfer API. Undo with
-- migrations-tacc/down/0041_camp_payouts.down.sql.

-- The number and network a Moolre payment was asked of, so a refund can go back
-- to it. Older payments only have the number, inside raw_json.
ALTER TABLE camp_payments ADD COLUMN pay_phone TEXT;
ALTER TABLE camp_payments ADD COLUMN pay_channel TEXT;

-- One row per transfer. 'pending' means money may have left: it holds the
-- amount until Moolre says success or failed. Only success writes a camp_refunds row.
CREATE TABLE camp_payouts (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  registration_id TEXT NOT NULL REFERENCES camp_registrations (id) ON DELETE CASCADE,
  request_id TEXT,
  -- Our externalref at Moolre, also sent as the Idempotency-Key.
  reference TEXT NOT NULL UNIQUE,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  phone TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('MTN', 'TELECEL', 'AT')),
  receiver_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed', 'reversed')),
  -- Why it failed, in Moolre's words.
  problem TEXT NOT NULL DEFAULT '',
  transaction_id TEXT,
  fee_pesewas INTEGER,
  refund_id TEXT,
  requested_by TEXT NOT NULL,
  checked_at TEXT,
  completed_at TEXT,
  raw_json TEXT
);
CREATE INDEX camp_payouts_registration_idx ON camp_payouts (registration_id, created_at);
CREATE INDEX camp_payouts_status_idx ON camp_payouts (status, created_at);
-- Never two transfers on the way to the same person.
CREATE UNIQUE INDEX camp_payouts_one_pending ON camp_payouts (registration_id) WHERE status = 'pending';

-- While a transfer is on the way, no other refund can be recorded (it could pay
-- them twice) and none of their money can move to someone else.
CREATE TRIGGER camp_refunds_not_during_payout BEFORE INSERT ON camp_refunds
WHEN EXISTS (SELECT 1 FROM camp_payouts WHERE registration_id = NEW.registration_id AND status = 'pending')
BEGIN
  SELECT RAISE(ABORT, 'a transfer to this person is still on the way');
END;

CREATE TRIGGER camp_payments_no_move_during_payout BEFORE UPDATE OF registration_id ON camp_payments
WHEN EXISTS (SELECT 1 FROM camp_payouts WHERE registration_id = OLD.registration_id AND status = 'pending')
BEGIN
  SELECT RAISE(ABORT, 'a transfer to this person is still on the way');
END;
