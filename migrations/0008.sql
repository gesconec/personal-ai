CREATE TABLE IF NOT EXISTS assistant_model_settings (
  id INTEGER PRIMARY KEY CHECK(id=1),
  active TEXT CHECK(active IN ('deepseek','gemini','openai')),
  profiles TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(profiles)),
  version TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO assistant_model_settings(id) VALUES(1);
