import test from "node:test";
import assert from "node:assert/strict";
import { Memory } from "./memory.js";
import { Local } from "./local.js";
import { cloudModel } from "./worker.js";
test("reranker can reorder candidates but cannot introduce new evidence", async () => {
  const m = new Memory(new Local(), {
    profile: "test",
    embed: async (s) => (s === "cat" ? [1, 1] : [1, 0]),
    rerank: async (_, items) => items.map((t) => (t === "cat" ? 1 : 0)),
  });
  await m.save({ key: "1", body: "dog" });
  await m.save({ key: "2", body: "cat" });
  while (await m.work()) {}
  assert.equal((await m.search({ query: "кот" })).sources[0].body, "cat");
  m.ai.rerank = async () => [NaN];
  const result = await m.search({ query: "кот" });
  assert.deepEqual(result.partial, ["rerank"]);
  assert.equal(result.sources[0].body, "dog");
});
test("query and passage tags, reindex and privacy", async () => {
  const m = new Memory(new Local());
  const calls: string[] = [];
  await m.save({ body: "договор", key: "1" });
  await m.save({ body: "скрыто", key: "2", private: true });
  await m.work();
  m.ai = {
    profile: "test",
    embed: async (_, kind) => {
      calls.push(kind ?? "passage");
      return [1];
    },
  };
  await m.reindex();
  while (await m.work()) {}
  assert.equal(
    (await m.search({ query: "contract" })).sources[0].body,
    "договор",
  );
  assert.deepEqual(calls, ["passage", "query"]);
});
test("number systems, compound IDs and CJK fragments", async () => {
  const m = new Memory(new Local());
  await m.save({ key: "a", body: "Invoice123 отправлен" });
  await m.save({ key: "b", body: "Invoice124 оплачен" });
  await m.save({ key: "c", body: "我在北京工作" });
  for (const query of ["Invoice １２３", "invoice ١٢٣", "счёт 123"])
    assert.equal(
      (await m.search({ query })).sources[0].body,
      "Invoice123 отправлен",
    );
  assert.equal(
    (await m.search({ query: "北京" })).sources[0].body,
    "我在北京工作",
  );
});
test("cloud embedding shape and failure fallback", async () => {
  const m = new Memory(
    new Local(),
    cloudModel({ run: async () => ({ data: [[1, 2, 3]] }) }),
  );
  await m.save({ key: "a", body: "東京" });
  await m.work();
  assert.equal((await m.search({ query: "Tokyo" })).sources.length, 1);
  m.ai = cloudModel({ run: async () => ({ data: [[1]] }) });
  const r = await m.search({ query: "東京" });
  assert.deepEqual(r.partial, ["vector"]);
  assert.equal(r.sources.length, 1);
});
test("a similar vector alone is not a verified answer", async () => {
  const m = new Memory(new Local(), {
    profile: "fake",
    embed: async () => [1],
  });
  await m.save({ key: "a", body: "неверный ответ" });
  await m.work();
  const r = await m.chat({ query: "weather in Kyoto" });
  assert.ok("answer" in r && !String(r.answer).includes("неверный ответ"));
});
