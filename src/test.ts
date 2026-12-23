import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Local } from "./local.js";
import { Memory, unit } from "./memory.js";
import { backup, restore } from "./backup.js";
import { handle, deepseek, reserveCall } from "./worker.js";
import { readFileSync } from "node:fs";
test("DeepSeek budget limits requests and preserves vector indexing", async () => {
  const db = new Local();
  db.db.exec(readFileSync("migrations/0003.sql", "utf8"));
  const m = new Memory(db);
  const original = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (_, init) => {
      calls++;
      const request = JSON.parse(String(init?.body));
      assert.equal(request.model, "deepseek-flash");
      assert.equal(request.thinking.type, "disabled");
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ ids: [] }) } }],
      });
    };
    m.ai = {
      ...deepseek(
        { DEEPSEEK_API_KEY: "mock", DEEPSEEK_MODEL: "deepseek-flash" },
        () => reserveCall(m, 1),
      ),
      profile: "test",
      embed: async () => [1],
    };
    assert.deepEqual(await m.ai.choose!("question", []), []);
    await m.save({ key: "limit", body: "Синтетическая запись" });
    await m.work();
    assert.equal((await m.rows("SELECT state FROM jobs"))[0].state, "pending");
    assert.equal(
      (await m.search({ query: "test", mode: "semantic" })).sources.length,
      1,
    );
    assert.equal(await m.work(), false);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = original;
  }
});
const sample = { key: "test", body: "!Город: Орёл" };
const memory = () => new Memory(new Local());
test("restore cannot reactivate corrected facts", async () => {
  const db = new Local(),
    m = new Memory(db),
    key = randomBytes(32);
  const id = String((await m.save(sample)).id);
  const bytes = await backup(db, key);
  await m.save({ key: "new", body: "!Город: Омск" }, id);
  const dest = new Local();
  await restore(dest, bytes, key, db);
  assert.equal(
    (await new Memory(dest).search({ query: "Орёл" })).sources.length,
    0,
  );
});
test("UTC range, inclusive start and exclusive end", async () => {
  const m = memory();
  await m.save({ ...sample, created: "2020-02-01T00:00:00Z" });
  const query = "Орёл",
    date = "2020-02-01T00:00:00.000Z";
  assert.equal(
    (await m.search({ query, filters: { from: date } })).sources.length,
    1,
  );
  assert.equal(
    (await m.search({ query, filters: { to: date } })).sources.length,
    0,
  );
});
test("rollback if job fails", async () => {
  const db = new Local();
  db.db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT,'test'); END",
  );
  const m = new Memory(db);
  await assert.rejects(m.save(sample));
  assert.equal((await m.rows("SELECT * FROM messages")).length, 0);
});
test("duplicate, conflict and immediate transliteration", async () => {
  const m = memory();
  const a = await m.save(sample);
  assert.equal((await m.save(sample)).id, a.id);
  await assert.rejects(m.save({ ...sample, body: "другое" }));
  assert.equal((await m.search({ query: "Orel" })).sources[0].id, a.id);
  assert.equal((await m.rows("SELECT * FROM jobs")).length, 1);
});
test("correction, history and count", async () => {
  const m = memory(),
    id = String((await m.save(sample)).id);
  await m.work();
  const results = await Promise.allSettled(
    ["Омск", "Пермь"].map((name, i) =>
      m.save({ key: String(i), body: "!Город: " + name }, id),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  await m.work();
  assert.equal(
    (await m.search({ query: "город", mode: "aggregate" })).total,
    1,
  );
  assert.equal(
    (await m.search({ query: "город", mode: "exact" })).sources.length,
    1,
  );
  assert.equal((await m.search({ query: "орел" })).sources.length, 0);
  assert.equal((await m.rows("SELECT * FROM messages")).length, 2);
});
test("hide private and detected secrets", async () => {
  const m = memory();
  await m.save({ ...sample, private: true });
  await m.save({ key: "2", body: "пароль тест" });
  assert.equal(await m.work(), false);
  assert.equal((await m.search({ query: "орел тест" })).sources.length, 0);
});
test("no retrieval for general question", async () => {
  const m = memory();
  await m.save(sample);
  assert.equal((await m.search({ query: "Объясни город" })).route, "none");
});
test("vector failure falls back and bad vectors fail", async () => {
  const m = memory();
  await m.save(sample);
  assert.equal(
    (await m.search({ mode: "semantic", query: "орел" })).sources.length,
    1,
  );
  for (const v of [[NaN], [0], []]) assert.throws(() => unit(v));
});
test("cosine retrieval, no invented source", async () => {
  const m = memory();
  m.ai = {
    profile: "fake",
    embed: async (s) => (s.includes("река") ? [1, 0] : [0, 1]),
    choose: async () => [crypto.randomUUID()],
  };
  await m.save(sample);
  await m.save({ key: "2", body: "река" });
  while (await m.work()) {}
  assert.equal(
    (await m.search({ query: "населенный пункт", mode: "semantic" })).sources[0]
      .body,
    sample.body,
  );
  assert.equal((await m.chat({ query: "город" })).sources.length, 0);
});
test("delete during embedding", async () => {
  const m = memory(),
    id = String((await m.save(sample)).id);
  m.ai = {
    embed: async () => {
      await m.remove(id);
      return [1];
    },
  };
  await m.work();
  for (const t of ["jobs", "messages", "terms", "facts", "chunks"])
    assert.equal((await m.rows("SELECT * FROM " + t)).length, 0);
  await assert.rejects(m.save(sample));
});
test("bad evidence retries then dead letter", async () => {
  const m = memory();
  let now = 1;
  m.now = () => now;
  m.ai = {
    extract: async () => ({
      facts: [{ quote: "fake", value: "fake", field: "name" }],
    }),
  };
  await m.save({ key: "1", body: "Синтетика" });
  for (let i = 0; i < 5; i++) {
    await m.work();
    now += 150000;
  }
  assert.equal((await m.rows("SELECT state FROM jobs"))[0].state, "dead");
  assert.equal((await m.rows("SELECT * FROM facts")).length, 0);
});
test("expired lease is reclaimed", async () => {
  const m = memory();
  await m.save(sample);
  await m.rows("UPDATE jobs SET state='running',due=1");
  assert.ok(await m.work());
  assert.ok(!(await m.work()));
});
test("restore, deletion ledger and tampering", async () => {
  const db = new Local(),
    m = new Memory(db),
    key = randomBytes(32);
  const id = String((await m.save(sample)).id);
  await m.save({ key: "other", body: "Липецк" });
  const bytes = await backup(db, key);
  await m.remove(id);
  const dest = new Local();
  await restore(dest, bytes, key, db);
  const r = new Memory(dest);
  assert.equal((await r.search({ query: "Липецк" })).sources.length, 1);
  assert.equal((await r.search({ query: "Орёл" })).sources.length, 0);
  bytes[50] ^= 4;
  await assert.rejects(restore(new Local(), bytes, key, db));
});
test("auth defaults closed, rejects unknown fields", async () => {
  const key = randomBytes(32).toString("hex"),
    m = memory();
  const call = (auth: string, body: unknown, owner?: string) =>
    handle(
      new Request("https://localhost/v1/messages", {
        method: "POST",
        headers: { authorization: "Bearer " + auth },
        body: JSON.stringify(body),
      }),
      owner,
      m,
    );
  assert.equal((await call(key, sample)).status, 401);
  assert.equal((await call("wrong", sample, key)).status, 401);
  assert.equal((await call(key, { ...sample, owner: 2 }, key)).status, 400);
  assert.equal((await call(key, sample, key)).status, 200);
});
test("provider faults", async () => {
  const original = globalThis.fetch;
  try {
    const ai = deepseek({ DEEPSEEK_MODEL: "mock", DEEPSEEK_API_KEY: "mock" });
    for (const status of [429, 500, 200, 408]) {
      globalThis.fetch = async () => new Response("bad", { status });
      await assert.rejects(ai.extract!("test"));
    }
  } finally {
    globalThis.fetch = original;
  }
});
