CREATE TABLE vector_queue(owner_id TEXT NOT NULL, id TEXT NOT NULL, pos INTEGER NOT NULL, revision TEXT NOT NULL, PRIMARY KEY(id,pos));
CREATE TRIGGER vector_insert AFTER INSERT ON chunks WHEN NEW.vector IS NOT NULL BEGIN
 INSERT OR REPLACE INTO vector_queue VALUES(NEW.owner_id,NEW.id,NEW.pos,hex(randomblob(16)));
END;
CREATE TRIGGER vector_remove AFTER DELETE ON chunks BEGIN
 INSERT OR REPLACE INTO vector_queue VALUES(OLD.owner_id,OLD.id,OLD.pos,hex(randomblob(16)));
END;
INSERT INTO vector_queue SELECT owner_id,id,pos,hex(randomblob(16)) FROM chunks WHERE vector IS NOT NULL;
