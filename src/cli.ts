import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Local } from "./local.js";
import { Memory } from "./memory.js";
import { localModel } from "./e5.js";
import { backup, restore } from "./backup.js";
const [cmd, arg, path] = process.argv.slice(2);
const file = process.env.MEMORY_DB ?? "memory.sqlite";
async function run() {
  if ((cmd === "restore" || cmd === "backup") && !existsSync(file))
    throw Error();
  const db = new Local(file),
    m = new Memory(db, localModel());
  const key = Buffer.from(process.env.BACKUP_KEY ?? "", "hex");
  switch (cmd) {
    case "save":
      return m.save({ key: crypto.randomUUID(), body: arg });
    case "search":
      return m.search({ query: arg });
    case "reindex":
      await m.reindex();
      return "queued";
    case "replay":
      return m.rows(
        "UPDATE jobs SET state='pending',attempt=0,due=0 WHERE id=? AND state='dead' RETURNING id",
        arg,
      );
    case "status":
      return m.rows(
        "SELECT id,state,attempt,due FROM jobs WHERE state!='done' ORDER BY due LIMIT 50",
      );
    case "work":
      for (let i = 0; i < 50 && (await m.work()); i++) {}
      return m.rows("SELECT state,count(*) n FROM jobs GROUP BY state");
    case "remove":
      return m.remove(arg);
    case "backup":
      writeFileSync(arg, await backup(db, key), { flag: "wx" });
      return "ok";
    case "restore":
      if (!path || existsSync(path)) throw Error();
      return restore(new Local(path), readFileSync(arg), key, db, m.ai);
    default:
      return "save TEXT | work | reindex | status | replay UUID | search QUERY | remove UUID | backup FILE | restore FILE NEW.sqlite";
  }
}
run()
  .then(console.log)
  .catch(() => {
    console.error("Операция не выполнена. Проверьте аргументы, путь и ключ.");
    process.exitCode = 1;
  });
