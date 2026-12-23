import assert from "node:assert/strict";
import { Local } from "./local.js";
import { Memory } from "./memory.js";
import { localModel } from "./e5.js";

type Scenario = {
  query: string;
  evidence: string[];
  distractors: string[];
  kind: string;
};
const manual: [string, string, string, string[]][] = [
  [
    "Мира хранит договор аренды студии в жёлтой папке.",
    "Мира отдала договор аренды гаража бухгалтеру.",
    "lease",
    [
      "Where does Mira keep her studio lease?",
      "¿Dónde guarda Mira el contrato de alquiler del estudio?",
      "Где искать договор об аренде студии Миры?",
    ],
  ],
  [
    "Я забрал очки для чтения из мастерской на Садовой.",
    "Я заказал солнцезащитные очки в магазине на Лесной.",
    "glasses",
    [
      "Which workshop had my reading glasses?",
      "Откуда я забрал очки для чтения?",
      "Wo habe ich meine Lesebrille abgeholt?",
    ],
  ],
  [
    "Датчик теплицы Липа-418 работает от двух батареек AAA.",
    "Датчик Липа-419 питается от USB.",
    "sensor",
    [
      "How do I power Lipa 418 greenhouse sensor?",
      "Чем питается датчик ٤١٨?",
      "Quelle alimentation utilise le capteur Lipa-418 ?",
    ],
  ],
  [
    "Прогулку с Линой в Батуми отменили из-за ливня.",
    "С Линой в Батуми сходили в музей во вторник.",
    "cancel",
    [
      "Why was the walk with Lina in Batumi cancelled?",
      "Что помешало прогулке с Линой в Батуми?",
      "¿Por qué se canceló el paseo con Lina en Batumi?",
    ],
  ],
  [
    "Квитанция за ремонт велосипеда лежит в верхнем ящике.",
    "Чек за покупку велосипеда лежит в коробке с инструментами.",
    "bicycle",
    [
      "Where is the receipt for the bike repair?",
      "自転車修理の領収書はどこ？",
      "Где квитанция мастерской за велосипед?",
    ],
  ],
  [
    "Пробный урок у Олега перенесли на четверг в 18:40.",
    "Урок у Ирины начнётся в четверг в 16:20.",
    "lesson",
    [
      "When does Oleg's trial lesson start?",
      "Во сколько пробное занятие с Олегом?",
      "Wann beginnt die Probestunde bei Oleg?",
    ],
  ],
  [
    "Смена аккумулятора фургона обошлась в 260 лари.",
    "За замену аккумулятора мотоцикла заплатил 145 лари.",
    "battery",
    [
      "How much did I pay to replace the van battery?",
      "Сколько стоил новый аккумулятор для фургона?",
      "كم دفعت لتغيير بطارية الشاحنة الصغيرة؟",
    ],
  ],
  [
    "Сменный картридж фильтра Буревестник-714 лежит на антресоли.",
    "Фильтр Буревестник-741 ждёт возврата в прихожей.",
    "filter",
    [
      "Где запасной картридж для Буревестника 714?",
      "Where is the spare filter cartridge 714?",
      "Где картридж ７１４?",
    ],
  ],
  [
    "Перец для супа кладу в конце варки.",
    "Соль для супа кладу в начале варки.",
    "soup",
    [
      "When do I add pepper to soup?",
      "Когда я добавляю перец в суп?",
      "汤里的胡椒什么时候加？",
    ],
  ],
  [
    "Образцы глины отправил в Кутаиси почтой.",
    "Керамический кувшин привёз из Кутаиси на автобусе.",
    "clay",
    [
      "Как я отправил пробники глины в Кутаиси?",
      "How did I ship the clay samples to Kutaisi?",
      "¿Cómo envié las muestras de arcilla a Kutaisi?",
    ],
  ],
  [
    "Нине я вернул зарядное устройство в кофейне у вокзала.",
    "Нина ещё не вернула мне адаптер для монитора.",
    "charger",
    [
      "Where did I give Nina her charger back?",
      "Где я отдал Нине зарядку?",
      "Wo habe ich Nina ihr Ladegerät zurückgegeben?",
    ],
  ],
  [
    "Илья отказался от маршрута на море и выбрал пеший поход в горы.",
    "Илья предложил поездку на озеро, но её пока не согласовали.",
    "hike",
    [
      "Which trip did Ilya actually choose?",
      "Какой вариант поездки Илья в итоге выбрал?",
      "¿Qué viaje eligió al final Ilya?",
    ],
  ],
];
const names = [
  "Агат",
  "Бриз",
  "Вектор",
  "Гранит",
  "Дюна",
  "Ель",
  "Жасмин",
  "Зенит",
  "Искра",
  "Кедр",
  "Лотос",
  "Маяк",
  "Нектар",
  "Озон",
  "Парус",
  "Риф",
  "Скат",
  "Туман",
  "Утёс",
  "Фьорд",
  "Холм",
  "Циркон",
  "Чайка",
  "Штиль",
  "Щит",
  "Эхо",
  "Юг",
  "Янтарь",
];
const split = process.argv.includes("--development")
  ? "development"
  : "evaluation";
const m = new Memory(new Local(), localModel());
assert.ok(m.ai.embed && m.ai.rerank, "Run model.ps1 before evaluation");
const cases: Scenario[] = [];
const saved = new Map<string, string>();
async function save(
  key: string,
  body: string,
  created = "2025-01-01T00:00:00Z",
) {
  const { id } = await m.save({ key, body, created });
  saved.set(key, String(id));
}
for (const [i, name] of names.entries()) {
  const number = 1700 + i * 7;
  const relevant: string[] = [];
  const distractors: string[] = [];
  for (let j = 0; j < 5; j++) {
    const key = "delivery-" + i + "-" + j;
    await save(
      key,
      `Заказ ${name} №${number}. Поставщик ${["Линия", "Лён", "Бук", "Нота", "Окно"][j]} подтвердил передачу партии на склад. Получено ${j + 2} коробок.`,
    );
    relevant.push(key);
  }
  for (const [j, status] of [
    "отменён до отправки",
    "запланирован на следующий месяц",
  ].entries()) {
    const key = "excluded-" + i + "-" + j;
    await save(
      key,
      `Заказ ${name} №${number} ${status}. Товар ещё не получен.`,
    );
    distractors.push(key);
  }
  if (i < 6 === (split === "development")) {
    const queries = [
      `Какие партии по заказу ${name} ${number} уже получены?`,
      `Полученные коробки заказа №${number}`,
      `Which shipments for order ${number} actually arrived?`,
      `¿Qué lotes del pedido ${number} llegaron al almacén?`,
      `Quelles livraisons de la commande ${number} ont déjà été reçues ?`,
      `订单 ${number} 中哪些货物已经到达仓库？`,
    ];
    for (const query of queries)
      cases.push({
        query,
        evidence: relevant,
        distractors,
        kind: "deliveries",
      });
  }
}
for (const [i, [body, negative, key, queries]] of manual.entries()) {
  await save(key, body);
  await save(key + "-other", negative);
  if (i < 3 === (split === "development"))
    for (const query of queries)
      cases.push({
        query,
        evidence: [key],
        distractors: [key + "-other"],
        kind: "manual",
      });
}
const pairs = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [8, 9],
  [10, 11],
];
if (split === "evaluation") {
  for (const [a, b] of pairs)
    cases.push({
      query: manual[a][3][1] + " " + manual[b][3][1],
      evidence: [manual[a][2], manual[b][2]],
      distractors: [manual[a][2] + "-other", manual[b][2] + "-other"],
      kind: "multiple",
    });
  for (const [i, name] of [
    "Тимбукту",
    "Фарадей",
    "Атлас",
    "Орбита",
    "Яшма",
    "Орех",
    "Монтана",
    "Сирень",
    "Гелиос",
    "Волна",
    "Клён",
    "Шафран",
  ].entries()) {
    await save(
      "region" + i,
      `Заметка из поездки. Стенд «${name}» стоит у главного входа.`,
    );
    await save(
      "region" + i + "-year",
      `Стенд «${name}» временно находился на втором этаже.`,
      "2024-01-03T00:00:00Z",
    );
    cases.push({
      query: "Где стенд " + name + "?",
      evidence: ["region" + i],
      distractors: ["region" + i + "-year"],
      kind: "dates",
    });
  }
}
while (await m.work()) {}
assert.equal(
  (await m.rows("SELECT count(*) n FROM jobs WHERE state!='done'"))[0].n,
  0,
);
const noMemory = [
  "Объясни фотосинтез",
  "Переведи на английский слово «дерево»",
  "Напиши стихи про маяк",
  "Сколько будет 42 плюс 8?",
  "What is a solar eclipse?",
  "What is a prime number?",
  "Explain how tides work",
  "Translate 'good morning' into Italian",
  "Write a poem about the moon",
  "How many minutes are in two hours?",
  "Explica cómo funciona un telescopio",
  "Écris un poème sur la lune",
  "Erkläre, wie ein Regenbogen entsteht",
  "明日の天気の仕組みを説明して",
  "اشرح كيف تتشكل الغيوم",
  "O que é fotossíntese?",
];
const personal = [
  "What is my sensor model?",
  "What is the status of my order?",
  "Сколько будет стоить мой ремонт?",
  "Напиши, где мои документы",
  "Explain what happened to my delivery",
  "Translate my note about the van",
  "¿Qué pedido mío llegó al almacén?",
  "Erkläre, was mit meinem Auftrag passiert ist",
];
let skipped = 0,
  falseSkips = 0;
for (const query of noMemory)
  if ((await m.search({ query })).route === "none") skipped++;
for (const query of personal)
  if ((await m.search({ query })).route === "none") falseSkips++;
console.log(
  JSON.stringify({
    split,
    records: saved.size,
    router: {
      skipped,
      total: noMemory.length,
      falseSkips,
      personal: personal.length,
    },
  }),
);
let aggregateMatches = 0;
for (const [i, name] of names.slice(0, 12).entries()) {
  const field = "партии " + name;
  await save(
    "count-" + i + "-a",
    "!" + field + ": 2 коробки",
    "2025-01-01T00:00:00Z",
  );
  await save(
    "count-" + i + "-b",
    "!" + field + ": 3 коробки",
    "2025-06-01T00:00:00Z",
  );
  await save(
    "count-" + i + "-archive",
    "!" + field + ": 99 коробок",
    "2024-06-01T00:00:00Z",
  );
}
const encoder = m.ai;
m.ai = {};
while (await m.work()) {}
m.ai = encoder;
for (const name of names.slice(0, 12)) {
  const result = await m.search({
    query: "партии " + name,
    mode: "aggregate",
    filters: { from: "2025-01-01T00:00:00Z", to: "2026-01-01T00:00:00Z" },
  });
  if (result.total === 2) aggregateMatches++;
}
console.log(JSON.stringify({ aggregateMatches, aggregateCases: 12 }));
const modes = process.argv.includes("--ablation")
  ? ["lexical", "semantic", "mixed-only", "mixed"]
  : ["mixed"];
for (const mode of modes) {
  m.ai = mode === "mixed-only" ? { ...encoder, rerank: undefined } : encoder;
  const summary = new Map<
    string,
    {
      q: number;
      gold: number;
      recall: number;
      covered: number;
      top1: number;
      precisionHits: number;
      precisionSlots: number;
      distractorTop1: number;
      latency: number[];
    }
  >();
  for (const c of cases) {
    const stats = summary.get(c.kind) ?? {
      q: 0,
      gold: 0,
      recall: 0,
      covered: 0,
      top1: 0,
      precisionHits: 0,
      precisionSlots: 0,
      distractorTop1: 0,
      latency: [],
    };
    summary.set(c.kind, stats);
    const gold = new Set(c.evidence.map((key) => saved.get(key)));
    const negatives = new Set(c.distractors.map((key) => saved.get(key)));
    const start = performance.now();
    const r = await m.search({
      query: c.query,
      mode: mode === "mixed-only" ? "mixed" : mode,
      ...(c.kind === "dates"
        ? {
            filters: {
              from: "2025-01-01T00:00:00Z",
              to: "2026-01-01T00:00:00Z",
            },
          }
        : {}),
    });
    stats.latency.push(performance.now() - start);
    assert.ok(r.partial.length === 0, JSON.stringify(r.partial));
    const ranked = r.ranked ?? [];
    stats.q++;
    stats.gold += gold.size;
    stats.recall += ranked.filter((id) => gold.has(id)).length;
    stats.covered += r.sources.filter((s) => gold.has(String(s.id))).length;
    stats.top1 += Number(gold.has(ranked[0]));
    stats.distractorTop1 += Number(negatives.has(ranked[0]));
    if (gold.size >= 5) {
      stats.precisionSlots += 5;
      stats.precisionHits += ranked
        .slice(0, 5)
        .filter((id) => gold.has(id)).length;
    }
  }
  for (const [kind, stats] of summary) {
    const latency = stats.latency.sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        mode,
        kind,
        ...stats,
        latency: undefined,
        p50: +latency[Math.ceil(latency.length * 0.5) - 1].toFixed(2),
        p95: +latency[Math.ceil(latency.length * 0.95) - 1].toFixed(2),
      }),
    );
  }
}
