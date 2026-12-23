import test from "node:test";
import assert from "node:assert/strict";
import { Memory } from "./memory.js";
import { Local } from "./local.js";
import { cloudModel } from "./worker.js";
import { sync, nearest, type Index } from "./vectorize.js";
import { readFileSync } from "node:fs";
test("Russian, Georgian and English retrieval works before embedding and respects Georgian negation", async () => {
  const m = new Memory(new Local());
  const sister = await m.save({ key: "s", body: "ჩემი და ნინოა." });
  await m.save({ key: "b", body: "ჩემი ძმა ლევანია." });
  const named = await m.save({ key: "t", body: "თამარი ბათუმში ცხოვრობს." });
  for (const query of [
    "Как зовут мою сестру?",
    "Who is my sister?",
    "ვინ არის ჩემი და?",
  ])
    assert.equal((await m.search({ query })).sources[0]?.id, sister.id);
  for (const query of ["Tamari", "Тамари"])
    assert.equal((await m.search({ query })).sources[0]?.id, named.id);
  assert.equal(
    (await m.search({ query: "რა არის გრავიტაცია?" })).route,
    "none",
  );
  assert.equal(
    (await m.search({ query: "რა არის ჩემი მისამართი?" })).route,
    "mixed",
  );
  const ok = await m.save({ key: "a", body: "Order 5538 arrived." });
  await m.save({ key: "c", body: "შეკვეთა 5538 ჯერ არ მიმიღია." });
  assert.equal(
    (await m.search({ query: "მივიღე შეკვეთა 5538?" })).sources[0]?.id,
    ok.id,
  );
});
test("known delivery status breaks ties within the requested order", async () => {
  const m = new Memory(new Local(), {
    profile: "test",
    embed: async (text) => (text.includes("подтверждена") ? [1, 1] : [1, 0]),
  });
  const { id: cancelled } = await m.save({
    key: "cancelled",
    body: "Заказ 6549 отменён. Отправление не получено.",
  });
  const { id: delivered } = await m.save({
    key: "delivered",
    body: "Заказ 6549 получен, доставка подтверждена.",
  });
  await m.save({
    key: "different",
    body: "Заказ 6550 доставлен в понедельник.",
  });
  while (await m.work()) {}
  for (const query of [
    "Was order 6549 delivered?",
    "Ist die Bestellung 6549 eingetroffen?",
    "Доставлен ли заказ 6549?",
  ]) {
    const result = await m.search({ query });
    assert.equal(result.ranked?.[0], delivered);
  }
  const cancelledQuery = await m.search({
    query: "Почему заказ 6549 отменён?",
  });
  assert.equal(cancelledQuery.ranked?.[0], cancelled);
});
test("a long original contributes its relevant excerpt within the budget", async () => {
  const m = new Memory(new Local());
  const body =
    "Предыстория. ".repeat(600) + " Ящик Нептун-853 стоит на балконе.";
  const { id } = await m.save({ key: "long", body });
  const result = await m.search({
    query: "Где ящик Нептун-853?",
    mode: "lexical",
    budget: 600,
  });
  const [source] = result.sources;
  assert.equal(source?.id, id);
  assert.match(String(source.body), /Нептун-853 стоит на балконе/);
  assert.equal(
    body.slice(
      Number(source.offset),
      Number(source.offset) + String(source.body).length,
    ),
    source.body,
  );
  assert.ok(new TextEncoder().encode(JSON.stringify(source)).length < 600);
});
test("a correction received during answer selection invalidates the old answer", async () => {
  const m = new Memory(new Local());
  const { id } = await m.save({
    key: "first",
    body: "Стенд Нептун стоит в холле.",
  });
  m.ai.choose = async () => {
    await m.save(
      { key: "second", body: "Стенд Нептун перенесли на балкон." },
      String(id),
    );
    return [String(id)];
  };
  const result = await m.chat({ query: "Где Нептун?", mode: "lexical" });
  assert.deepEqual(result.sources, []);
  assert.ok("answer" in result && !String(result.answer).includes("в холле"));
});
test("automatic routing keeps personal English and Russian requests", async () => {
  const m = new Memory(new Local());
  for (const query of [
    "What is my sensor model?",
    "Напиши, где мои документы",
    "Explain what happened to my delivery",
  ]) {
    assert.equal((await m.search({ query })).route, "mixed");
  }
  for (const query of [
    "What is a solar eclipse?",
    "Напиши стихи про маяк",
    "Explain how tides work",
  ]) {
    assert.equal((await m.search({ query })).route, "none");
  }
});
test("Vectorize backfill, retries, stale deletion and fallback", async () => {
  const db = new Local();
  let fail = true;
  const ids = new Set<string>();
  const index: Index = {
    upsert: async (rows) => {
      if (fail) throw Error();
      for (const row of rows) {
        assert.equal(row.values.length, 1024);
        ids.add(row.id);
      }
    },
    deleteByIds: async (keys) => keys.forEach((k) => ids.delete(k)),
    query: async () => {
      if (fail) throw Error();
      return { matches: [...ids].map((id) => ({ id, score: 1 })) };
    },
  };
  const m = new Memory(db, {
    profile: "test",
    embed: async () => Array(1024).fill(1),
    nearest: (m, q) => nearest(m, index, q),
  });
  const id = String((await m.save({ key: "one", body: "первый" })).id);
  await m.work();
  db.db.exec(readFileSync("migrations/0002.sql", "utf8"));
  await assert.rejects(sync(m, index));
  const q = { query: "first" };
  assert.equal((await m.search(q)).vectorBackend, "sql");
  fail = false;
  assert.equal((await sync(m, index)).upserts, 1);
  assert.equal((await m.search(q)).vectorBackend, "vectorize");
  await m.remove(id);
  assert.equal((await m.search(q)).sources.length, 0);
  assert.equal((await sync(m, index)).deletions, 1);
  assert.equal(ids.size, 0);
  await m.save({ key: "two", body: "второй" });
  await m.work();
  assert.equal((await sync(m, index)).upserts, 1);
});
test("recent SQL vectors fill a gap in a non-empty ANN result across languages", async () => {
  const m = new Memory(new Local(), {
    profile: "test",
    embed: async (text) => (text === "Старый источник" ? [1, 1] : [1, 0]),
  });
  const old = await m.save({ key: "old", body: "Старый источник" });
  const car = await m.save({ key: "new", body: "У меня автомобиль Лира" });
  await m.save({ key: "hidden", body: "Закрыто", private: true });
  while (await m.work()) {}
  m.ai.nearest = async () => new Map([[String(old.id), 0.707]]);
  for (const query of [
    "რა მანქანა მყავს?",
    "What car do I own?",
    "Какая у меня машина?",
  ]) {
    const hits = await m.search({ query, mode: "semantic" });
    assert.equal(hits.vectorBackend, "vectorize");
    assert.deepEqual(
      hits.sources.map((s) => s.id),
      [car.id, old.id],
    );
  }
  await m.remove(String(car.id));
  assert.deepEqual(
    (await m.search({ query: "my car", mode: "semantic" })).sources.map(
      (s) => s.id,
    ),
    [old.id],
  );
});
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
