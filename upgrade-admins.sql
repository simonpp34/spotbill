-- Run once, and only on a database made before other admins could be added. Existing data goes to the main admin.
-- Afterwards run schema.sql, which adds the missing table and indexes.
ALTER TABLE routers ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE packages ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE payments ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 1;
DROP INDEX payments_paid;

CREATE TABLE settings_new (owner_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (owner_id, key));
INSERT INTO settings_new SELECT 1, key, value FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;

CREATE TABLE accounts_new (
  id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL, username TEXT, pass TEXT, phone TEXT,
  package_id INTEGER NOT NULL, router_id INTEGER, mac TEXT,
  created_at INTEGER NOT NULL, activated_at INTEGER, expires_at INTEGER,
  paused INTEGER NOT NULL DEFAULT 0, day INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0,
  UNIQUE (owner_id, username)
);
INSERT INTO accounts_new (id,kind,username,pass,phone,package_id,router_id,mac,created_at,activated_at,expires_at,paused,day,used)
  SELECT id,kind,username,pass,phone,package_id,router_id,mac,created_at,activated_at,expires_at,paused,day,used FROM accounts;
DROP TABLE accounts;
ALTER TABLE accounts_new RENAME TO accounts;
