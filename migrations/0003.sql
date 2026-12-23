CREATE TABLE IF NOT EXISTS provider_usage (
 owner_id TEXT NOT NULL CHECK(owner_id='local'),
 day TEXT NOT NULL,
 calls INTEGER NOT NULL CHECK(calls>=0),
 PRIMARY KEY(owner_id,day)
);
