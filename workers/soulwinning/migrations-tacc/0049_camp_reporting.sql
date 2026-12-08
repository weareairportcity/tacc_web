-- Report a problem: NULL opens by itself on the first day of camp; 1 and 0 are the coordinators' switch.
ALTER TABLE camps ADD COLUMN reporting INTEGER CHECK (reporting IN (0, 1));
