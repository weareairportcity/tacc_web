-- Undoes 0038_camp_payment_switch.sql.
DROP TABLE camp_payment_switch;

DELETE FROM d1_migrations WHERE name = '0038_camp_payment_switch.sql';
