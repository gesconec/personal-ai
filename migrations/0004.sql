ALTER TABLE messages ADD COLUMN meta TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(meta));
CREATE INDEX IF NOT EXISTS life_kind ON messages(json_extract(meta,'$.kind'),active,created);
CREATE INDEX IF NOT EXISTS life_thread ON messages(json_extract(meta,'$.thread'),created);
CREATE TABLE IF NOT EXISTS web_auth (
 owner_id TEXT NOT NULL CHECK(owner_id='local'), digest TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('code','session')), expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS auth_expiry ON web_auth(expires);
CREATE UNIQUE INDEX IF NOT EXISTS first_settings ON messages(owner_id) WHERE revision IS NULL AND json_extract(meta,'$.kind')='settings';
