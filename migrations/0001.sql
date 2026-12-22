CREATE TABLE IF NOT EXISTS messages(
 owner_id TEXT NOT NULL CHECK(owner_id='local'), id TEXT PRIMARY KEY,
 external_id TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL,
 private INTEGER NOT NULL CHECK(private IN(0,1)), revision TEXT UNIQUE,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
 UNIQUE(owner_id,external_id));
CREATE INDEX IF NOT EXISTS timeline ON messages(owner_id,active,created);
CREATE TABLE IF NOT EXISTS tombstones(owner_id TEXT NOT NULL,id TEXT PRIMARY KEY,external_id TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(owner_id TEXT NOT NULL,id TEXT PRIMARY KEY REFERENCES messages ON DELETE CASCADE,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','done','dead')),attempt INTEGER DEFAULT 0,
 due INTEGER DEFAULT 0,lease TEXT);
CREATE INDEX IF NOT EXISTS pending ON jobs(state,due);
CREATE TABLE IF NOT EXISTS terms(owner_id TEXT NOT NULL,term TEXT NOT NULL,id TEXT REFERENCES messages ON DELETE CASCADE,PRIMARY KEY(owner_id,term,id));
CREATE INDEX IF NOT EXISTS by_message ON terms(id);
CREATE TABLE IF NOT EXISTS chunks(owner_id TEXT NOT NULL,id TEXT REFERENCES messages ON DELETE CASCADE, pos INTEGER,body TEXT NOT NULL,vector TEXT,profile TEXT,PRIMARY KEY(id,pos));
CREATE TABLE IF NOT EXISTS facts(owner_id TEXT NOT NULL,id TEXT REFERENCES messages ON DELETE CASCADE,field TEXT NOT NULL,value TEXT NOT NULL,quote TEXT NOT NULL,status TEXT CHECK(status IN ('candidate','confirmed')),PRIMARY KEY(id,field,value));
