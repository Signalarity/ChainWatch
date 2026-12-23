CREATE TABLE IF NOT EXISTS intel_blocks (height INTEGER PRIMARY KEY, hash TEXT NOT NULL, time INTEGER NOT NULL, tx_count INTEGER NOT NULL, difficulty REAL);
CREATE TABLE IF NOT EXISTS intel_txs (txid TEXT PRIMARY KEY, height INTEGER NOT NULL, time INTEGER NOT NULL, input_count INTEGER NOT NULL, output_count INTEGER NOT NULL, fee INTEGER, coinbase INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS intel_flows (txid TEXT NOT NULL, address TEXT NOT NULL, received INTEGER NOT NULL, spent INTEGER NOT NULL, height INTEGER NOT NULL, time INTEGER NOT NULL, PRIMARY KEY (txid,address));
CREATE INDEX IF NOT EXISTS intel_flows_address_time ON intel_flows(address,time);
CREATE INDEX IF NOT EXISTS intel_flows_time ON intel_flows(time);
