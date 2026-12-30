CREATE TABLE IF NOT EXISTS password_login_window (
  id INTEGER PRIMARY KEY CHECK(id=1),
  started INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts BETWEEN 1 AND 8)
);
