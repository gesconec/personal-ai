import { getPlatformProxy } from "wrangler";
import worker from "../.wrangler/check/worker.js";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
const key = randomBytes(32).toString("hex");
const mf = await getPlatformProxy({
  configPath: "wrangler.local.jsonc",
  persist: false,
});
const env = { DB: mf.env.DB, OWNER_API_SECRET: key };
try {
  const db = env.DB;
  await db.exec(
    readFileSync("migrations/0001.sql", "utf8")
      .replaceAll("\n", " ")
      .replaceAll(";", ";\n"),
  );
  await db.exec(
    readFileSync("migrations/0004.sql", "utf8")
      .replaceAll("\n", " ")
      .replaceAll(";", ";\n"),
  );
  const call = async (path, payload) => {
    const r = await worker.fetch(
      new Request("http://localhost/v1/" + path, {
        method: "POST",
        headers: { authorization: "Bearer " + key },
        body: JSON.stringify(payload),
      }),
      env,
    );
    assert.equal(r.status, 200);
    return r.json();
  };
  const input = { key: "smoke", body: "!Город: Орёл" };
  const { id } = await call("messages", input);
  assert.equal((await call("messages", input)).id, id);
  assert.equal(
    (await call("memory/search", { query: "Orel" })).sources[0].id,
    id,
  );

  await worker.scheduled({ cron: "*/5 * * * *" }, env);
  assert.equal(
    (await call("memory/search", { query: "город", mode: "aggregate" })).total,
    1,
  );
  await call("memory/deletions", { id });
  assert.equal(
    (await call("memory/search", { query: "Orel" })).sources.length,
    0,
  );
  console.log("Local Worker D1 smoke passed");
} finally {
  await mf.dispose();
}
