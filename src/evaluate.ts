import { Local } from "./local.js";
import { Memory } from "./memory.js";
import { localModel } from "./e5.js";
const hybrid = process.argv.includes("--hybrid");
let clock = Date.UTC(2025, 0, 1);
const m = new Memory(new Local(), hybrid ? localModel() : {}, () => clock++);
const questions: { query: string; gold: string[]; split: string }[] = [];
for (let i = 0; i < 40; i++) {
  const split = i % 4 === 0 ? "development" : "holdout";
  const gold: string[] = [];
  for (let j = 0; j < 5; j++) {
    const { id } = await m.save({
      key: i + "-" + j,
      body:
        "Маршрут" + i + " поездка " + j + " город Орёл билет " + (i * 10 + j),
    });
    gold.push(String(id));
  }
  await m.save({
    key: "negative" + i,
    body: "Маршрут" + i + " отмена поездки бронь снята",
  });
  for (const query of [
    "Маршрут" + i + " билет",
    "Marshrut" + i + " Orel",
    "город Орел маршрут" + i,
    "маршрут" + i + " поездка",
    "Какие билеты по маршруту " + i + "?",
    "route" + i + " travel",
  ])
    questions.push({ query, gold, split });
}
if (hybrid) {
  if (!m.ai.embed) throw Error("missing model");
  while (await m.work()) {}
  if ((await m.rows("SELECT * FROM jobs WHERE state!='done'")).length)
    throw Error("index incomplete");
}
for (const split of ["development", "holdout"]) {
  let recall = 0,
    precision = 0,
    coverage = 0,
    n = 0;
  for (const q of questions.filter((q) => q.split === split)) {
    const r = await m.search({
      query: q.query,
      mode: hybrid ? "mixed" : "lexical",
    });
    if (r.partial.length) throw Error(r.partial.join());
    n += 5;
    for (const id of q.gold) {
      if (r.ranked?.includes(id)) recall++;
      if (r.ranked?.slice(0, 5).includes(id)) precision++;
      if (r.sources.some((s) => s.id === id)) coverage++;
    }
  }
  console.log({ split, n, recall, precision, coverage });
}
