import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID as id } from "node:crypto";
import { Local } from "./local.js";
import { Memory, DailyLimit } from "./memory.js";
import { handle } from "./worker.js";
import { backup, restore } from "./backup.js";

function client(m: Memory) {
  const origin = "https://life.test",
    key = randomBytes(32).toString("hex");
  const request = (
    path: string,
    data: unknown = {},
    cookie = "",
    site = origin,
  ) =>
    handle(
      new Request(origin + "/v1/" + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: site,
          ...(cookie === "owner"
            ? { authorization: "Bearer " + key }
            : { cookie }),
        },
        body: JSON.stringify(data),
      }),
      key,
      m,
    );
  const post = async (path: string, data: unknown = {}, cookie = "owner") => {
    const r = await request(path, data, cookie);
    assert.equal(r.status, 200, path);
    return r.json();
  };
  return { request, post };
}
test("one-use login, expiry, origin, admin boundary and session revocation", async () => {
  let now = Date.now();
  const { request, post } = client(new Memory(new Local(), {}, () => now));
  assert.equal((await request("life/list")).status, 401);
  const old = await post("access/code");
  now += 300001;
  assert.equal((await request("access/login", old)).status, 401);
  const data = await post("access/code");
  assert.equal(
    (await request("access/login", data, "", "https://other.test")).status,
    403,
  );
  const login = await request("access/login", data);
  assert.equal(login.status, 200);
  const header = login.headers.get("set-cookie")!;
  assert.match(header, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = header.split(";")[0];
  assert.equal((await request("access/login", data)).status, 401);
  await post("life/list", {}, cookie);
  assert.equal(
    (await request("life/list", {}, cookie, "https://other.test")).status,
    403,
  );
  assert.equal((await request("access/code", {}, cookie)).status, 401);
  assert.equal((await request("messages", {}, cookie)).status, 403);
  await post("access/logout", {}, cookie);
  assert.equal((await request("life/list", {}, cookie)).status, 401);
});
test("owner finds private notes but AI cannot read or publish them without explicit sharing", async () => {
  const m = new Memory(new Local());
  const { request, post } = client(m);
  const note = {
    key: id(),
    kind: "note",
    private: true,
    body: "Шёпот в шкафу",
  };
  const saved = await post("life/save", note);
  assert.equal((await post("life/save", note)).id, saved.id);
  assert.equal(
    (await post("life/find", { query: "ШЕПОТ" })).items[0].id,
    saved.id,
  );
  assert.equal(
    (await post("memory/search", { query: "Шёпот" })).sources.length,
    0,
  );
  assert.equal((await m.rows("SELECT * FROM jobs")).length, 0);
  const edit = { ...note, key: id(), revision: saved.id, private: false };
  assert.equal((await request("life/save", edit, "owner")).status, 409);
  const updated = await post("life/save", { ...edit, share: true });
  assert.equal(
    (await post("memory/search", { query: "Шёпот" })).sources[0].id,
    updated.id,
  );
  assert.equal((await post("life/versions", { id: updated.id })).length, 2);
});
test("revisions hide stale evidence, erasure covers references, repeated writes cannot resurrect data", async () => {
  const m = new Memory(new Local());
  const { request, post } = client(m);
  const first = {
    key: id(),
    kind: "memory",
    private: false,
    body: "Компас лежит на окне",
  };
  const saved = await post("life/save", first);
  let calls = 0;
  m.ai.respond = async ({ evidence }) => {
    calls++;
    return { answer: "На окне", ids: [String(evidence[0].id)] };
  };
  const talk = { thread: id(), key: id(), query: "Где компас?" };
  const reply = await post("life/talk", talk);
  assert.equal((await post("life/talk", talk)).id, reply.id);
  assert.equal(calls, 1);
  assert.equal((await post("life/list")).items[0].body, "На окне");
  const change = await post("life/save", {
    ...first,
    key: id(),
    revision: saved.id,
    body: "Компас теперь в сумке",
  });
  assert.deepEqual(
    (await post("memory/search", { query: "компас" })).sources.map(
      (x: { id: string }) => x.id,
    ),
    [change.id],
  );
  await post("life/delete", { id: change.id });
  assert.equal((await post("life/list")).items.length, 1);
  assert.equal((await request("life/save", first, "owner")).status, 409);
  assert.equal((await m.rows("SELECT * FROM terms")).length, 0);
  assert.equal((await m.rows("SELECT * FROM tombstones")).length, 3);
});
test("preferences persist, conflicts fail, restore preserves type, time and identity without sessions", async () => {
  const db = new Local(),
    m = new Memory(db);
  const { request, post } = client(m);
  const value = {
    theme: "dark",
    language: "Русский",
    name: "Луна",
    style: "Кратко",
    zone: "UTC",
    start: "note",
    order: ["home", "note"],
    hidden: ["home"],
    wide: ["task"],
    widgets: ["task"],
  };
  const initial = { key: id(), version: null, value };
  const prev = await post("life/settings", initial);
  const after = {
    ...initial,
    key: id(),
    version: prev.id,
    value: { ...value, name: "Заря" },
  };
  await post("life/settings", after);
  assert.equal(
    (await request("life/settings", { ...after, key: id() }, "owner")).status,
    409,
  );
  await post("life/save", {
    key: id(),
    body: "Музей",
    kind: "event",
    date: "2027-01-01",
    time: "11:30",
    private: false,
  });
  await post("access/code");
  const key = randomBytes(32),
    target = new Local();
  await restore(target, await backup(db, key), key, db);
  const restored = new Memory(target);
  const list = await client(restored).post("life/list");
  assert.deepEqual(list.settings, after.value);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].meta.time, "11:30");
  assert.equal((await restored.rows("SELECT * FROM web_auth")).length, 0);
  const thread = id();
  await client(restored).post("life/talk", {
    query: "Как тебя зовут?",
    key: id(),
    thread,
  });
  assert.match(
    (await client(restored).post("life/list", { thread })).items[0].body,
    /Заря/,
  );
});
test("a statement links candidate facts to quotes, correction retires derived data and keeps the thread", async () => {
  const quote = "Ника — моя сестра";
  const m = new Memory(new Local(), {
    extract: async () => ({
      facts: [{ quote, value: "Ника", field: "сестра" }],
    }),
  });
  const { post, request } = client(m);
  const thread = id();
  await post("life/talk", { thread, key: id(), query: quote + "." });
  const source = (await post("life/list", { section: "memory" })).items[0];
  assert.equal((await post("life/facts", { id: source.id })).state, "pending");
  const other = await post("life/save", {
    key: id(),
    body: "!Марка: Лира",
    private: false,
    kind: "memory",
  });
  const immediate = await post("life/facts", {
    id: other.id,
    processNow: true,
  });
  assert.equal(immediate.state, "done");
  assert.equal((await post("life/facts", { id: source.id })).state, "pending");
  await post("life/delete", { id: other.id });
  await m.work();
  const facts = await post("life/facts", { id: source.id });
  assert.deepEqual(facts.facts, [
    { quote, value: "Ника", field: "сестра", status: "candidate" },
  ]);
  const change = await post("life/save", {
    key: id(),
    kind: "memory",
    body: "Это был пример.",
    private: true,
    revision: source.id,
  });
  assert.equal((await post("life/list", { thread })).items[0].id, change.id);
  assert.equal(
    (await post("life/list", { section: "memory" })).items.length,
    0,
  );
  assert.equal(
    (await request("life/facts", { id: change.id }, "owner")).status,
    404,
  );
  for (const table of ["facts", "terms", "chunks", "jobs"])
    assert.equal((await m.rows("SELECT id FROM " + table)).length, 0);
});
test("deletion during generation prevents a late reply from restoring a deleted conversation", async () => {
  const m = new Memory(new Local()),
    { post, request } = client(m);
  const thread = id();
  m.ai.respond = async () => {
    const entry = (await post("life/list", { thread })).items[0];
    await post("life/delete", { id: entry.id });
    return { answer: "Задержанный ответ", ids: [] };
  };
  assert.equal(
    (
      await request(
        "life/talk",
        { thread, key: id(), query: "Проверка" },
        "owner",
      )
    ).status,
    409,
  );
  assert.equal((await post("life/list", { thread })).items.length, 0);
});
test("daily limit still permits unverified links to non-private sources in Georgian queries", async () => {
  const m = new Memory(new Local(), {
    respond: async () => {
      throw new DailyLimit();
    },
  });
  const { post } = client(m),
    thread = id();
  await post("life/save", {
    key: id(),
    kind: "note",
    body: "ჩემი ძმა ირაკლია",
    private: true,
  });
  const source = await post("life/save", {
    key: id(),
    kind: "note",
    body: "Мой брат Леван",
    private: false,
  });
  await post("life/talk", { thread, key: id(), query: "ვინ არის ჩემი ძმა" });
  const answer = (await post("life/list", { thread })).items[0];
  assert.deepEqual(answer.meta.refs, [source.id]);
  assert.match(answer.body, /суточный лимит/);
  assert.match(answer.body, /не проверен/);
});
test("unavailable provider preserves chat and unsupported references are rejected", async () => {
  const m = new Memory(new Local()),
    { post } = client(m);
  const thread = id();
  await post("life/talk", { key: id(), thread, query: "Привет" });
  assert.match((await post("life/list")).items[0].body, /недоступен/);
  m.ai.respond = async () => ({ answer: "Придумано", ids: [id()] });
  await post("life/talk", { key: id(), thread, query: "Где маяк?" });
  assert.match((await post("life/list")).items[0].body, /нет подтверждения/);
});
