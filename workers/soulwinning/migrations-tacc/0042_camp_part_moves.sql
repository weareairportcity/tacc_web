-- Moving part of a payment to another person. Undo with
-- migrations-tacc/down/0042_camp_part_moves.down.sql.
--
-- The payment itself is never split or edited, so it still matches the
-- provider and its receipt. Each row says that this much of it now counts
-- towards someone else. What a registration has paid is: successful payments,
-- minus refunds, plus parts moved in, minus parts moved out.

CREATE TABLE camp_part_moves (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  camp_id TEXT NOT NULL REFERENCES camps (id) ON DELETE CASCADE,
  payment_id TEXT NOT NULL REFERENCES camp_payments (id) ON DELETE CASCADE,
  from_registration_id TEXT NOT NULL REFERENCES camp_registrations (id) ON DELETE CASCADE,
  to_registration_id TEXT NOT NULL REFERENCES camp_registrations (id) ON DELETE CASCADE,
  amount_pesewas INTEGER NOT NULL CHECK (amount_pesewas > 0),
  moved_by TEXT NOT NULL,
  CHECK (from_registration_id <> to_registration_id)
);
CREATE INDEX camp_part_moves_from_idx ON camp_part_moves (from_registration_id);
CREATE INDEX camp_part_moves_to_idx ON camp_part_moves (to_registration_id);
CREATE INDEX camp_part_moves_payment_idx ON camp_part_moves (payment_id);

CREATE TRIGGER camp_part_moves_final BEFORE UPDATE ON camp_part_moves
BEGIN
  SELECT RAISE(ABORT, 'a recorded move is final');
END;

-- Money being refunded through Moolre stays where it is until Moolre answers.
CREATE TRIGGER camp_part_moves_not_during_payout BEFORE INSERT ON camp_part_moves
WHEN EXISTS (SELECT 1 FROM camp_payouts WHERE registration_id = NEW.from_registration_id AND status = 'pending')
BEGIN
  SELECT RAISE(ABORT, 'a transfer to this person is still on the way');
END;

-- Once part of a payment has moved, the payment can't also move whole.
CREATE TRIGGER camp_payments_no_move_after_part BEFORE UPDATE OF registration_id ON camp_payments
WHEN EXISTS (SELECT 1 FROM camp_part_moves WHERE payment_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'part of this payment has already moved');
END;

-- 0008's two backstops, now counting moved parts.
DROP TRIGGER camp_refunds_not_more;
CREATE TRIGGER camp_refunds_not_more BEFORE INSERT ON camp_refunds
WHEN NEW.amount_pesewas > (
  SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_payments
  WHERE registration_id = NEW.registration_id AND status = 'success'
) - (
  SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_refunds WHERE registration_id = NEW.registration_id
) + (
  SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE to_registration_id = NEW.registration_id
) - (
  SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE from_registration_id = NEW.registration_id
)
BEGIN
  SELECT RAISE(ABORT, 'refund is more than was paid');
END;

DROP TRIGGER camp_payments_no_overpay;
CREATE TRIGGER camp_payments_no_overpay BEFORE UPDATE OF status ON camp_payments
WHEN NEW.status = 'success' AND OLD.status <> 'success'
BEGIN
  SELECT RAISE(ABORT, 'payment would exceed the registration price')
  WHERE (
    SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_payments
    WHERE registration_id = NEW.registration_id AND status = 'success'
  ) - (
    SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_refunds WHERE registration_id = NEW.registration_id
  ) + (
    SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE to_registration_id = NEW.registration_id
  ) - (
    SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE from_registration_id = NEW.registration_id
  ) + NEW.amount_pesewas > (
    SELECT price_pesewas FROM camp_registrations WHERE id = NEW.registration_id
  );
END;
