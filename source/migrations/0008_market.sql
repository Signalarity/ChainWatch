CREATE TABLE IF NOT EXISTS market_samples (time INTEGER PRIMARY KEY, venue TEXT NOT NULL, pair TEXT NOT NULL, last REAL NOT NULL, bid REAL NOT NULL, ask REAL NOT NULL, bid_depth_1pct REAL NOT NULL, ask_depth_1pct REAL NOT NULL, volume_24h REAL NOT NULL);
CREATE TABLE IF NOT EXISTS market_trades (venue TEXT NOT NULL, trade_id TEXT NOT NULL, time INTEGER NOT NULL, side TEXT NOT NULL, price REAL NOT NULL, quantity REAL NOT NULL, PRIMARY KEY(venue,trade_id));
CREATE INDEX IF NOT EXISTS market_trades_time ON market_trades(time);
