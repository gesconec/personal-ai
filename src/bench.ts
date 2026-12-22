import { Local } from "./local.js";
import { Memory } from "./memory.js";
const m = new Memory(new Local());
let n = 0;
for (const size of [1000, 10000, 100000]) {
  for (; n < size; n++)
    await m.save({
      key: String(n),
      created: new Date(Date.UTC(2004 + (n % 20), n % 12, 1)).toISOString(),
      body: "Поездка Антон маршрут" + n + " машина" + (n % 41),
    });
  const times: number[] = [];
  for (let i = 0; i < 100; i++) {
    const j = (i * 997 + 17) % size;
    const start = performance.now();
    const r = await m.search({ query: "маршрут" + j, mode: "lexical" });
    times.push(performance.now() - start);
    if (!r.sources[0]?.body?.toString().includes("маршрут" + j + " "))
      throw Error();
  }
  times.sort((a, b) => a - b);
  console.log({ size, p50: times[49], p95: times[94] });
}
