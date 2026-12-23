CREATE TABLE IF NOT EXISTS reminder_delivery (
  schedule TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('waiting','sent','failed')),
  attempts INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  lease TEXT
);
CREATE INDEX IF NOT EXISTS reminder_due ON messages(json_extract(meta,'$.reminderDue'))
WHERE active=1 AND json_extract(meta,'$.reminderDue') IS NOT NULL;
