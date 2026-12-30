import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { Store, Statement, Row } from "./memory.js";
export class Local implements Store {
  db: DatabaseSync;
  private cache = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  constructor(file = ":memory:") {
    this.db = new DatabaseSync(file);
    this.db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;",
    );
    this.db.exec(
      readFileSync(new URL("../migrations/0001.sql", import.meta.url), "utf8"),
    );
    if (
      !this.db
        .prepare(
          "SELECT name FROM pragma_table_info('messages') WHERE name='meta'",
        )
        .get()
    )
      this.db.exec(
        readFileSync(
          new URL("../migrations/0004.sql", import.meta.url),
          "utf8",
        ),
      );
    this.db.exec(
      readFileSync(new URL("../migrations/0005.sql", import.meta.url), "utf8"),
    );
    this.db.exec(
      readFileSync(new URL("../migrations/0006.sql", import.meta.url), "utf8"),
    );
    if (
      !this.db
        .prepare(
          "SELECT name FROM pragma_table_info('reminder_delivery') WHERE name='last_error'",
        )
        .get()
    )
      this.db.exec(
        readFileSync(
          new URL("../migrations/0007.sql", import.meta.url),
          "utf8",
        ),
      );
    this.db.exec(
      readFileSync(new URL("../migrations/0008.sql", import.meta.url), "utf8"),
    );
    this.db.exec(
      readFileSync(new URL("../migrations/0009.sql", import.meta.url), "utf8"),
    );
  }
  async batch(list: Statement[]) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = list.map(([sql, ...params]) => {
        let statement = this.cache.get(sql);
        if (!statement) {
          statement = this.db.prepare(sql);
          if (this.cache.size >= 128) this.cache.clear();
          this.cache.set(sql, statement);
        }
        return statement.all(...params) as Row[];
      });
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
