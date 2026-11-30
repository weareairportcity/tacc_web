-- Which provider takes camp payments: 'off' (under maintenance), 'moolre' or 'expresspay'.
-- One row. Starts 'off' while Moolre is built and tested.
-- Undo with migrations-tacc/down/0038_camp_payment_switch.down.sql.
CREATE TABLE camp_payment_switch (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  provider TEXT NOT NULL CHECK (provider IN ('off', 'moolre', 'expresspay')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT ''
);
INSERT INTO camp_payment_switch (id, provider) VALUES (1, 'off');
