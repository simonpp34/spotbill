-- Safe to run again: nothing here overwrites existing data.
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS routers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
  iface TEXT NOT NULL, admin_mac TEXT NOT NULL DEFAULT '', info TEXT NOT NULL DEFAULT '',
  live TEXT NOT NULL DEFAULT '{}', hosts TEXT NOT NULL DEFAULT '{}', seen_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, mbps REAL NOT NULL, price INTEGER NOT NULL,
  hours INTEGER NOT NULL, cap_mb INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
);

-- One row is one right to use the internet: an M-Pesa purchase, a voucher, a username or a PPPoE login.
-- username holds the voucher code too, and the code that moves an M-Pesa purchase to another device.
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, username TEXT UNIQUE, pass TEXT, phone TEXT,
  package_id INTEGER NOT NULL, router_id INTEGER, mac TEXT,
  created_at INTEGER NOT NULL, activated_at INTEGER, expires_at INTEGER,
  paused INTEGER NOT NULL DEFAULT 0, day INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS accounts_live ON accounts (router_id, expires_at);
CREATE INDEX IF NOT EXISTS accounts_pppoe ON accounts (router_id) WHERE kind='pppoe';

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, hook TEXT NOT NULL UNIQUE,
  router_id INTEGER NOT NULL, mac TEXT NOT NULL, phone TEXT NOT NULL,
  package_id INTEGER NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  account_id INTEGER, checkout_id TEXT, receipt TEXT, error TEXT,
  created_at INTEGER NOT NULL, checked_at INTEGER NOT NULL DEFAULT 0, paid_at INTEGER
);
CREATE INDEX IF NOT EXISTS payments_status ON payments (status, created_at);
CREATE INDEX IF NOT EXISTS payments_paid ON payments (paid_at);

CREATE INDEX IF NOT EXISTS payments_receipt ON payments (receipt);

CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL);

-- Starting packages. Change prices, hours and daily caps on the admin website.
INSERT INTO packages (name, mbps, price, hours, cap_mb)
SELECT * FROM (SELECT 'Basic', 3, 50, 24, 5000 UNION ALL SELECT 'Plus', 5, 80, 24, 10000 UNION ALL SELECT 'Max', 10, 150, 24, 20000)
WHERE NOT EXISTS (SELECT 1 FROM packages);
