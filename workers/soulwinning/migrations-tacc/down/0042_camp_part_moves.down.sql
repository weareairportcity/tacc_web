-- Undoes 0042_camp_part_moves.sql. Balances then ignore any parts that were
-- moved, so only run it while camp_part_moves is empty.
DROP TRIGGER camp_payments_no_overpay;
DROP TRIGGER camp_refunds_not_more;
DROP TRIGGER camp_payments_no_move_after_part;
DROP TABLE camp_part_moves;

CREATE TRIGGER camp_refunds_not_more BEFORE INSERT ON camp_refunds
WHEN NEW.amount_pesewas > (
  SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_payments
  WHERE registration_id = NEW.registration_id AND status = 'success'
) - (
  SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_refunds WHERE registration_id = NEW.registration_id
)
BEGIN
  SELECT RAISE(ABORT, 'refund is more than was paid');
END;

CREATE TRIGGER camp_payments_no_overpay BEFORE UPDATE OF status ON camp_payments
WHEN NEW.status = 'success' AND OLD.status <> 'success'
BEGIN
  SELECT RAISE(ABORT, 'payment would exceed the registration price')
  WHERE (
    SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_payments
    WHERE registration_id = NEW.registration_id AND status = 'success'
  ) - (
    SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_refunds WHERE registration_id = NEW.registration_id
  ) + NEW.amount_pesewas > (
    SELECT price_pesewas FROM camp_registrations WHERE id = NEW.registration_id
  );
END;

DELETE FROM d1_migrations WHERE name = '0042_camp_part_moves.sql';
