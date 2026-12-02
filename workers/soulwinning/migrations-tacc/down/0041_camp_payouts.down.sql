-- Undoes 0041_camp_payouts.sql.
DROP TRIGGER camp_payments_no_move_during_payout;
DROP TRIGGER camp_refunds_not_during_payout;
DROP TABLE camp_payouts;
ALTER TABLE camp_payments DROP COLUMN pay_channel;
ALTER TABLE camp_payments DROP COLUMN pay_phone;

DELETE FROM d1_migrations WHERE name = '0041_camp_payouts.sql';
