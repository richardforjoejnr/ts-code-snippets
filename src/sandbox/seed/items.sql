-- Safe to run again: existing rows are left alone.
INSERT INTO items (name) VALUES ('Apple'), ('Banana'), ('Cherry')
ON CONFLICT (name) DO NOTHING;
