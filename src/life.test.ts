import test from "node:test";
import assert from "node:assert/strict";
import { pbkdf2Sync, randomBytes, randomUUID as id } from "node:crypto";
import { Local } from "./local.js";
import { Memory, DailyLimit, Failure } from "./memory.js";
import { handle, ReminderScheduler, deepseek, searchWeb } from "./worker.js";
import { backup, restore } from "./backup.js";
import { telegram } from "./telegram.js";
import { telegramLogin } from "./auth.js";
import { type Dialogue } from "./life.js";
import { analyticsRequest } from "./analytics.js";
import {
  deliverReminders,
  interpretReminder,
  nextReminderAt,
} from "./reminders.js";

test("reminder requests create the selected section once and show their time on home", async () => {
  const memory = new Memory(
    new Local(),
    {
      planReminder: async ({ query }) => {
        if (query.includes("выставка"))
          return [
            {
              kind: "event",
              title: "Выставка",
              date: "2026-01-14",
              time: "16:00",
            },
          ];
        if (query.includes("звонок"))
          return [
            {
              kind: "task",
              title: "Звонок",
              date: "2026-01-14",
              time: "17:00",
            },
          ];
        if (query.includes("заказ"))
          return [
            {
              kind: "reminder",
              title: "Забрать заказ",
              date: "2026-01-14",
              time: "18:00",
            },
          ];
        return null;
      },
    },
    () => Date.UTC(2026, 0, 13, 10),
  );
  const { post } = client(memory);
  const thread = id();
  for (const query of [
    "Запланируй встречу, выставка завтра",
    "Создай задачу, подготовь звонок ко встрече завтра",
    "Просто напомни завтра в 18:00 забрать заказ",
  ]) {
    const payload = { thread, key: id(), query, zone: "Asia/Tbilisi" };
    const reply = await post("life/talk", payload);
    assert.equal((await post("life/talk", payload)).id, reply.id);
  }
  const home = await post("life/list", { section: "home" });
  assert.deepEqual(
    home.notifications.map((r: { kind: string }) => r.kind),
    ["event", "task", "reminder"],
  );
  assert.equal(home.notifications[2].due, Date.UTC(2026, 0, 14, 14));
  await post("life/talk", {
    thread,
    key: id(),
    query: "Напомни забрать куртку",
  });
  assert.equal((await post("life/notifications")).length, 3);
});

test("short relative delays keep second precision and drive the next alarm", async () => {
  const now = Date.UTC(2026, 0, 13, 10, 0, 0);
  const memory = new Memory(new Local(), {}, () => now);
  const { post } = client(memory);
  const draft = await interpretReminder(
    "Напомни через 15 секунд проверить чайник",
    now,
    "Asia/Tbilisi",
  );
  assert.equal(draft?.time, "14:00:15");
  assert.equal(draft?.date, "2026-01-13");
  const created = await post("life/save", {
    key: id(),
    kind: "reminder",
    body: "Проверить чайник",
    date: "2026-01-13",
    time: "14:00:15",
    zone: "Asia/Tbilisi",
    private: true,
    notify: true,
  });
  const [row] = await memory.rows(
    "SELECT json_extract(meta,'$.reminderDue') AS due FROM messages WHERE id=?",
    created.id,
  );
  assert.equal(Number(row.due), now + 15000);
  assert.equal(await nextReminderAt(memory), now + 15000);
  const received: string[] = [];
  await deliverReminders(memory, async (title) => {
    received.push(title);
  });
  assert.equal(received.length, 0);
  assert.equal(await nextReminderAt(memory), now + 15000);
});

test("short-delay reminders bypass the unified model planner and keep second precision", async () => {
  const now = Date.UTC(2026, 0, 13, 10, 0, 0);
  let planActionsCalls = 0;
  const memory = new Memory(
    new Local(),
    {
      planActions: async () => {
        planActionsCalls++;
        return { finance: [], reminders: [] };
      },
    },
    () => now,
  );
  const { post } = client(memory);
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query: "Напомни встать через 15 секунд",
    zone: "Asia/Tbilisi",
  });
  const body = (await post("life/versions", { id: reply.id }))[0].body;
  assert.match(body, /Напомню/);
  assert.equal(planActionsCalls, 0);
  const home = await post("life/list", { section: "home" });
  assert.equal(home.notifications[0].due, now + 15000);
});

test("the reminder alarm delivers due notifications and reschedules", async () => {
  const local = new Local();
  const memory = new Memory(local, {}, () => Date.UTC(2026, 0, 13, 10));
  const { post } = client(memory);
  const created = await post("life/save", {
    key: id(),
    kind: "reminder",
    body: "Чайник",
    date: "2026-01-13",
    time: "14:00:15",
    zone: "Asia/Tbilisi",
    private: true,
    notify: true,
  });
  await local.batch([
    [
      "UPDATE messages SET meta=json_set(meta,'$.reminderDue',?) WHERE id=?",
      Date.now() - 1000,
      created.id,
    ],
  ]);
  interface FakePrepared {
    sql: string;
    args: unknown[];
    bind(...args: unknown[]): FakePrepared;
  }
  const prepared = (sql: string, args: unknown[] = []): FakePrepared => ({
    sql,
    args,
    bind: (...more) => prepared(sql, [...args, ...more]),
  });
  const DB = {
    prepare: (sql: string) => prepared(sql),
    batch: async (list: unknown[]) =>
      (
        await local.batch(
          (list as { sql: string; args: unknown[] }[]).map(
            ({ sql, args }) =>
              [sql, ...args] as [string, ...(string | number | null)[]],
          ),
        )
      ).map((results) => ({ results })),
  };
  const alarms: number[] = [];
  const scheduler = new ReminderScheduler(
    {
      storage: {
        setAlarm: async (at: number) => {
          alarms.push(at);
        },
      },
    },
    { DB, TELEGRAM_BOT_TOKEN: "local-testing-only", TELEGRAM_OWNER_ID: "4242" },
  );
  const network = globalThis.fetch;
  const sent: string[] = [];
  try {
    globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    }) as typeof globalThis.fetch;
    await scheduler.alarm();
  } finally {
    globalThis.fetch = network;
  }
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Чайник/);
  assert.equal(alarms.length, 0);
});

test("reminder delivery retries failures, ignores cancelled times and sends one notification per schedule", async () => {
  let now = Date.UTC(2026, 0, 13, 10);
  const db = new Local();
  const memory = new Memory(db, {}, () => now);
  const { post } = client(memory);
  const base = {
    date: "2026-01-13",
    time: "15:00",
    zone: "Asia/Tbilisi",
    private: true,
    notify: true,
  };
  const task = { ...base, kind: "task", body: "Тестовая задача" };
  const created = await post("life/save", { ...task, key: id() });
  await post("life/save", {
    ...task,
    key: id(),
    revision: created.id,
    done: true,
  });
  const event = { ...base, kind: "event", body: "Тестовое событие" };
  const initial = await post("life/save", { ...event, key: id() });
  await post("life/save", {
    ...event,
    key: id(),
    revision: initial.id,
    time: "16:00",
  });
  const received: string[] = [];
  const send = async (title: string) => {
    assert.equal(title, "Тестовое событие");
    received.push(title);
  };
  now = Date.UTC(2026, 0, 13, 11);
  await deliverReminders(memory, send);
  assert.equal(received.length, 0);
  now = Date.UTC(2026, 0, 13, 12);
  let errors = 0;
  await deliverReminders(memory, async () => {
    errors++;
    throw Error("Temporary failure");
  });
  assert.equal(errors, 1);
  await deliverReminders(memory, send);
  assert.equal(received.length, 0);
  now += 5 * 60000;
  await Promise.all([
    deliverReminders(memory, send),
    deliverReminders(memory, send),
  ]);
  assert.equal(received.length, 1);
  assert.equal((await post("life/notifications"))[0].status, "sent");
  const archiveKey = randomBytes(32);
  const copy = new Local();
  await restore(copy, await backup(db, archiveKey), archiveKey, new Local());
  await deliverReminders(new Memory(copy, {}, () => now), send);
  assert.equal(received.length, 1);
});

test("financial assistant access is opt-in and revocable without putting entries into memory search", async () => {
  const received: Parameters<Dialogue>[0][] = [];
  const memory = new Memory(
    new Local(),
    {
      respond: async (input) => {
        received.push(input);
        return { answer: "Тестовый ответ", ids: [] };
      },
    },
    () => Date.UTC(2026, 11, 5),
  );
  const { post } = client(memory);
  const book = await post("life/garage");
  const transaction = {
    kind: "finance",
    private: false,
    body: "Покупка синтетического маяка",
    currency: "GEL",
    minor: -4999,
    date: "2026-11-21",
    folder: "Покупки",
    wallet: "Карта",
  };
  const legacy = await memory.save(
    { key: "legacy.finance", body: transaction.body },
    null,
    JSON.stringify({ ...transaction, minor: -1 }),
  );
  const saved = await post("life/save", { ...transaction, key: id() });
  assert.equal(saved.private, 1);
  await post("life/save", {
    ...transaction,
    key: id(),
    currency: "USD",
    minor: 2600,
  });
  await post("life/save", {
    ...transaction,
    key: id(),
    minor: -32000,
    scheduled: true,
  });
  await post("life/save", {
    ...transaction,
    key: id(),
    date: "2026-12-01",
    minor: -9999,
  });
  const thread = id();
  const ask = async (query: string) => {
    const reply = await post("life/talk", { thread, key: id(), query });
    return (await post("life/versions", { id: reply.id }))[0].body;
  };
  assert.match(
    await ask("Какие у меня расходы за ноябрь?"),
    /Доступ ассистента/,
  );
  assert.equal(received.length, 0);
  const enabled = await post("life/book", {
    key: id(),
    version: book.bookVersion,
    value: { ...book.book, assistantAccess: true },
  });
  await ask("Какие у меня расходы за ноябрь?");
  const snapshot = received[0].finances;
  assert.ok(snapshot);
  assert.deepEqual(snapshot.totals, [
    {
      period: "2026-11",
      currency: "GEL",
      income: "0.00",
      spent: "50.00",
      net: "-50.00",
    },
    {
      period: "2026-11",
      currency: "USD",
      income: "26.00",
      spent: "0.00",
      net: "26.00",
    },
  ]);
  assert.equal(snapshot.payments[0].amount, "320.00");
  assert.equal(snapshot.recent.length, 3);
  assert.deepEqual(received[0].evidence, []);
  await ask("Что такое фотосинтез?");
  assert.equal(received[1].finances, undefined);
  assert.equal(
    (
      await post("memory/search", {
        query: "Покупка синтетического маяка",
        mode: "lexical",
      })
    ).sources.some((s: { id: string }) => s.id === legacy.id),
    false,
  );
  await post("life/book", {
    key: id(),
    version: enabled.id,
    value: { ...book.book, assistantAccess: false },
  });
  assert.match(await ask("Сколько у меня на карте?"), /Доступ ассистента/);
  assert.equal(received.length, 2);
});

test("AI resolves unfamiliar phrasing but only a current, same-thread confirmation can post", async () => {
  let now = Date.UTC(2026, 8, 1, 12);
  let classified = 0;
  const memory = new Memory(
    new Local(),
    {
      classifyIntent: async (input) => {
        classified++;
        assert.ok(
          Object.keys(input).every((k) =>
            ["query", "localTime", "previous"].includes(k),
          ),
        );
        if (input.query.includes("кошельки")) return { intent: "balance" };
        if (input.query.includes("удали"))
          return { intent: "delete", id: "unsafe" };
        return { intent: "expense" };
      },
      respond: async () => ({ answer: "Без изменений", ids: [] }),
    },
    () => now,
  );
  const { post } = client(memory),
    thread = id();
  const book = (await post("life/garage")).book;
  const value = {
    ...book,
    assistantAccess: true,
    openings: [{ name: "BOG", currency: "GEL", opening: 10000 }],
  };
  const active = await post("life/book", { key: id(), version: null, value });
  const ask = async (query: string, t = thread, key = id()) => {
    const reply = await post("life/talk", { thread: t, key, query });
    return (await post("life/versions", { id: reply.id }))[0].body;
  };
  const entries = async () =>
    (await post("life/list", { section: "finance" })).items.length;
  const phrase = "Отрази в журнале, с бог ушло 12,50 лари за завтрак";
  assert.match(await ask("Как поживают кошельки?"), /100\.00 GEL/u);
  assert.match(await ask(phrase), /−12\.50 GEL.*BOG/u);
  assert.equal(await entries(), 0);
  assert.match(await ask("Подтверждаю", id()), /Нет активной/u);
  const confirmedKey = id();
  assert.match(await ask("Подтверждаю", thread, confirmedKey), /87\.50 GEL/u);
  await ask("Подтверждаю", thread, confirmedKey);
  await ask("Подтверждаю");
  assert.equal(await entries(), 1);
  assert.equal(classified, 2);
  await ask(phrase);
  await ask("Отмена");
  await ask("Подтверждаю");
  await ask(phrase);
  now += 601000;
  await ask("Подтверждаю");
  for (const query of [
    "Если с BOG ушло 8 GEL",
    "12 GEL с BOG?",
    "удали всё",
    "Десять монет",
    "С BOG ушло 7 и 8 лари",
  ]) {
    await ask(query);
    await ask("Подтверждаю");
  }
  assert.equal(await entries(), 1);
  await ask(phrase);
  await post("life/book", {
    key: id(),
    version: active.id,
    value: { ...value, assistantAccess: false },
  });
  assert.match(await ask("Подтверждаю"), /Доступ ассистента/u);
  assert.match(await ask("Как поживают кошельки?"), /Доступ ассистента/u);
  assert.equal(await entries(), 1);
  assert.equal(
    (await post("life/list", { section: "memory" })).items.length,
    0,
  );
});

test("inferred schedule, notebook, private boundaries and classifier failure", async () => {
  const observed: string[] = [];
  const m = new Memory(
    new Local(),
    {
      classifyIntent: async ({ query, previous }) => {
        if (query.includes("Бумага"))
          return { intent: "note", title: "Бумага 42" };
        if (query.startsWith("Держи"))
          return { intent: "task", title: "Выдуманный заголовок" };
        if (query.startsWith("Впиши"))
          return {
            intent: "event",
            title: "брифинг",
            date: "2099-01-01",
            time: "12:15",
          };
        if (query.includes("распорядок") || query === "А завтра?") {
          observed.push(String(previous));
          return { intent: "agenda", date: "2099-01-01" };
        }
        if (query.startsWith("Поиск")) return { intent: "notes" };
        throw new Error("temporary outage");
      },
      respond: async (input, read) => {
        assert.doesNotMatch(
          JSON.stringify(input.history),
          /Добавлено в раздел|Скрыто/u,
        );
        if (input.module) {
          const rows = await read!(input.module);
          return { answer: JSON.stringify(rows), usedLife: true, ids: [] };
        }
        return { answer: "Обычный диалог", ids: [] };
      },
    },
    () => Date.UTC(2026, 8, 1, 10),
  );
  const { post } = client(m),
    thread = id();
  const ask = async (query: string) => {
    const reply = await post("life/talk", { thread, key: id(), query });
    return (await post("life/versions", { id: reply.id }))[0].body;
  };
  await post("life/save", {
    key: id(),
    private: true,
    kind: "event",
    date: "2026-09-02",
    body: "Скрыто",
  });
  await post("life/save", {
    key: id(),
    private: false,
    kind: "note",
    body: "Общая запись",
  });
  assert.match(await ask("Впиши брифинг завтра в 17:30"), /2026-09-02.*17:30/u);
  assert.match(await ask("Подтверждаю"), /Календарь/u);
  assert.doesNotMatch(await ask("Каков распорядок сегодня?"), /брифинг/u);
  const tomorrow = await ask("А завтра?");
  assert.match(tomorrow, /17:30.*брифинг/u);
  assert.doesNotMatch(tomorrow, /Скрыто/u);
  // The short date follow-up stays on the known schedule without another model call.
  assert.deepEqual(observed, ["agenda"]);
  assert.match(await ask("А послезавтра?"), /2026-09-03/u);
  assert.match(await ask("Tomorrow?"), /17:30.*брифинг/u);
  assert.match(await ask("და ზეგ?"), /2026-09-03/u);
  await ask("Запиши в блокнот Бумага 42");
  assert.match(await ask("Подтверждаю"), /Бумага 42/u);
  assert.equal((await post("life/list", { section: "note" })).items.length, 2);
  const notes = await ask("Поиск по заметкам");
  assert.match(notes, /Общая запись/u);
  assert.doesNotMatch(notes, /Бумага 42/u);
  await ask("Держи в уме важное");
  await ask("Подтверждаю");
  assert.equal((await post("life/list", { section: "task" })).items.length, 0);
  assert.equal(await ask("Расскажи анекдот"), "Обычный диалог");
  const draft = await ask("Занеси в блокнот отдельной заметкой: Маяк 77");
  assert.match(draft, /Маяк 77[\s\S]*Подтверждаю/u);
  await ask("Отмена");
  assert.equal((await post("life/list", { section: "note" })).items.length, 2);
});

async function concierge() {
  let now = Date.UTC(2026, 8, 1, 10);
  const calls: string[] = [];
  const m = new Memory(
    new Local(),
    {
      respond: async (input, read) => {
        calls.push(JSON.stringify(input));
        if (input.query.includes("машины"))
          return {
            answer: JSON.stringify(await read!("garage")),
            usedLife: true,
            ids: [],
          };
        return { answer: "Ответ", ids: [] };
      },
    },
    () => now,
  );
  const { post } = client(m),
    thread = id();
  const value = {
    ...(await post("life/garage")).book,
    assistantAccess: true,
    openings: [
      { name: "BOG", currency: "GEL", opening: 150000 },
      { name: "TBC", currency: "USD", opening: 8700 },
    ],
  };
  const book = await post("life/book", { key: id(), version: null, value });
  const ask = async (query: string, t = thread, key = id()) => {
    const reply = await post("life/talk", { thread: t, key, query });
    return String((await post("life/versions", { id: reply.id }))[0].body);
  };
  const list = async (section = "finance") =>
    (await post("life/list", { section })).items;
  return {
    m,
    ask,
    post,
    thread,
    list,
    calls,
    advance: (ms: number) => {
      now += ms;
    },
    deny: () =>
      post("life/book", {
        key: id(),
        version: book.id,
        value: { ...value, assistantAccess: false },
      }),
  };
}
test("estimates stay hypothetical across turns, re-read balances, confirm once and undo only on approval", async () => {
  const { ask, list, thread, calls } = await concierge();
  assert.match(await ask("Сколько у меня на BOG?"), /1500\.00 GEL/u);
  assert.match(await ask("А если потрачу 300?"), /1200\.00 GEL/u);
  assert.match(await ask("А если 250,50?"), /1249\.50 GEL/u);
  assert.match(
    await ask("Ладно, запиши расход."),
    /250\.50 GEL.*BOG[\s\S]*Подтверждаю/u,
  );
  assert.equal((await list()).length, 0);
  assert.match(await ask("Подтверждаю", id()), /Нет активной/u);
  const key = id();
  const reply = await ask("Подтверждаю", thread, key);
  assert.match(reply, /1249\.50 GEL/u);
  assert.equal(await ask("Подтверждаю", thread, key), reply);
  assert.equal((await list()).length, 1);
  assert.match(await ask("Журнал действий"), /250\.50 GEL/u);
  assert.doesNotMatch(await ask("Отмени последнее действие", id()), /250\.50/u);
  assert.match(await ask("Отмени последний доход"), /Ничего/u);
  assert.match(await ask("Отмени последний расход"), /250\.50 GEL/u);
  await ask("Отмена");
  assert.equal((await list()).length, 1);
  assert.match(await ask("Отмени последнюю операцию"), /Подтверждаю/u);
  const undo = id();
  assert.match(await ask("Подтверждаю", thread, undo), /отменено/u);
  assert.match(await ask("Подтверждаю", thread, undo), /отменено/u);
  assert.equal((await list()).length, 0);
  assert.match(await ask("Журнал действий"), /Отменено/u);
  assert.match(await ask("Сколько на BOG?"), /1500\.00 GEL/u);
  assert.equal(calls.length, 0);
});
test("account scope expires, respects amount, denomination and current permission", async () => {
  const { ask, list, advance, deny } = await concierge();
  await ask("Сколько на BOG?");
  assert.match(await ask("What if I spend 100?"), /1400\.00 GEL/u);
  assert.match(await ask("А если потрачу 20 USD?"), /Уточните/u);
  assert.match(await ask("Запиши расход"), /Уточните/u);
  await ask("Сколько на BOG?");
  advance(601000);
  assert.match(await ask("А если потрачу 300?"), /Уточните/u);
  assert.match(await ask("А если потрачу 20 с TBC?"), /67\.00 USD/u);
  await ask("Запиши расход");
  await ask("Сколько на BOG?");
  await ask("Подтверждаю");
  assert.equal((await list()).length, 0);
  await ask("Добавь 15 лари в бог");
  assert.equal((await list()).length, 1);
  assert.match(await ask("Undo last action"), /15\.00 GEL/u);
  await deny();
  assert.match(await ask("Подтверждаю"), /Доступ ассистента/u);
  assert.doesNotMatch(await ask("Журнал действий"), /BOG|15\.00/u);
  assert.doesNotMatch(await ask("А если потрачу 10 с BOG?"), /1515|1505/u);
  assert.equal((await list()).length, 1);
});
test("undo skips edited private notes, different chats, groups and overdue reminders", async () => {
  const { ask, list, post, advance, m } = await concierge();
  await ask("Добавь заметку: Синяя папка");
  await ask("Подтверждаю");
  const [note] = await list("note");
  assert.match(await ask("Отмени последнюю заметку"), /Синяя папка/u);
  await post("life/save", {
    key: id(),
    kind: "note",
    private: true,
    body: "Обновлено",
    revision: note.id,
  });
  assert.match(await ask("Подтверждаю"), /Не отменил/u);
  assert.equal((await list("note"))[0].body, "Обновлено");
  await ask("Напомни через 5 минут забрать груз");
  assert.ok(await nextReminderAt(m));
  assert.match(await ask("Отмени последнее напоминание"), /Подтверждаю/u);
  advance(301000);
  assert.match(await ask("Подтверждаю"), /Не отменил/u);
  assert.ok(await nextReminderAt(m));
  await ask("Добавь 10 лари на BOG и 20 долларов на TBC");
  assert.equal((await list()).length, 2);
  assert.match(await ask("Отмени последнее действие"), /Ничего/u);
});
test("personal vocabulary is private, correctable and never posts an inferred amount silently", async () => {
  const { ask, list, calls, post, deny } = await concierge();
  assert.match(await ask("Запомни: рыжий — это счёт BOG"), /Запомнил/u);
  assert.match(await ask("Запомни: такси — категория Транспорт"), /Запомнил/u);
  assert.match(await ask("Запомни: отвечай подробно"), /подробно/u);
  assert.match(await ask("Сколько на рыжий?", id()), /1500\.00 GEL/u);
  assert.match(
    await ask("Спиши 12 лари с рыжий за такси"),
    /12\.00 GEL.*BOG.*Транспорт/u,
  );
  assert.equal((await list()).length, 0);
  await ask("Подтверждаю");
  const [entry] = await list();
  assert.equal(entry.meta.folder, "Транспорт");
  assert.equal(entry.meta.wallet, "BOG");
  assert.equal(entry.meta.minor, -1200);
  await ask("Запомни: рыжий — счёт TBC");
  assert.match(await ask("Баланс рыжий"), /87\.00 USD/u);
  assert.match(await ask("Покажи мои предпочтения"), /рыжий → счёт TBC/u);
  await ask("Забудь правило рыжий");
  assert.doesNotMatch(await ask("Мои правила"), /рыжий/u);
  await ask("Объясни радугу");
  assert.match(calls.at(-1)!, /detailed explanations/u);
  assert.doesNotMatch(calls.at(-1)!, /рыжий|Транспорт|такси|1500/u);
  for (const body of ["Лотос", "Сапфир"])
    await post("life/save", { key: id(), private: true, kind: "car", body });
  await ask("Запомни: моя основная машина — Лотос");
  const car = await ask("Какой пробег моей машины?");
  assert.match(car, /Лотос/u);
  assert.doesNotMatch(car, /Сапфир/u);
  await deny();
  assert.doesNotMatch(await ask("Мои правила"), /Транспорт/u);
  assert.equal((await list("memory")).length, 0);
});

test("preview learns only consistent active labels; corrections replace the proposal, never the posted past", async () => {
  const { ask, list, post } = await concierge();
  await ask("Запомни: апельсин — счёт BOG");
  const payload = {
    kind: "finance",
    wallet: "BOG",
    private: true,
    date: "2026-08-08",
    body: "Кофейня",
    currency: "GEL",
    minor: -500,
    folder: "Кафе и рестораны",
  };
  for (let i = 0; i < 2; i++)
    await post("life/save", { ...payload, key: id() });
  const query = "Спиши 15 лари с апельсин за кофейня";
  assert.match(await ask(query), /Кафе и рестораны/u);
  assert.match(await ask("Нет, сумма 11,25"), /11\.25 GEL.*Кафе/u);
  assert.match(await ask("Категория Продукты"), /11\.25 GEL.*Продукты/u);
  assert.equal((await list()).length, 2);
  assert.match(await ask("Подтверждаю"), /11\.25 GEL.*Продукты/u);
  const entries = await list();
  assert.equal(entries.length, 3);
  assert.equal(entries[0].meta.minor, -1125);
  assert.equal(entries[0].meta.folder, "Продукты");
  await post("life/save", { ...payload, key: id(), folder: "Продукты" });
  assert.doesNotMatch(await ask(query), /Кафе и рестораны/u);
  await ask("Счёт TBC");
  await ask("Подтверждаю");
  assert.equal((await list()).length, 4);
});

test("new actions can be cancelled before a reminder is due without affecting other records", async () => {
  const { ask, m, list, advance } = await concierge();
  await ask("Напомни через 10 минут открыть дверь");
  assert.ok(await nextReminderAt(m));
  await ask("Отмени последнее действие");
  assert.match(await ask("Confirm"), /отменено/u);
  assert.equal(await nextReminderAt(m), null);
  await ask("Добавь заметку: Маяк");
  await ask("Подтверждаю");
  await ask("Отмени последнюю заметку");
  advance(601000);
  await ask("Подтверждаю");
  assert.equal((await list("note")).length, 1);
  await ask("გააუქმე ბოლო მოქმედება");
  await ask("ვადასტურებ");
  assert.equal((await list("note")).length, 0);
  assert.match(await ask("Сколько на BOG?"), /1500\.00/u);
  assert.match(await ask("თუ დავხარჯავ 200?"), /1300\.00/u);
  assert.equal((await list()).length, 0);
});
test("a repeated manual send needs confirmation, but an idempotent retry replays the receipt", async () => {
  const { ask, list, thread, advance } = await concierge();
  const cmd = "Добавь 15 лари в бог";
  const key = id();
  const receipt = await ask(cmd, thread, key);
  assert.match(receipt, /1515\.00/u);
  assert.equal(await ask(cmd, thread, key), receipt);
  assert.match(await ask(cmd), /Повторить/u);
  assert.equal((await list()).length, 1);
  assert.match(await ask("Подтверждаю"), /1530\.00/u);
  advance(121000);
  assert.match(await ask(cmd), /1545\.00/u);
  assert.equal((await list()).length, 3);
});
test("one approved service drives Garage, Finance and next service, including replay and undo", async () => {
  const { post, ask, list, thread, calls } = await concierge();
  const car = await post("life/save", {
    key: id(),
    kind: "car",
    body: "BMW X5",
    private: true,
    mileage: 79000,
  });
  const cmd = "Поменял масло в BMW за 250 лари с BOG";
  assert.match(
    await ask(cmd),
    /BMW X5.*Замена масла[\s\S]*250\.00 GEL.*BOG[\s\S]*Подтверждаю/u,
  );
  assert.equal((await list()).length, 0);
  assert.match(
    await ask("Пробег 80 000 км, следующее ТО через 10 000 км или 6 месяцев"),
    /90000 км или 2027-03-01/u,
  );
  const key = id();
  const result = await ask("Подтверждаю", thread, key);
  assert.match(result, /гараж и финансы[\s\S]*1250\.00 GEL[\s\S]*90000 км/u);
  assert.equal(await ask("Подтверждаю", thread, key), result);
  await ask("Подтверждаю");
  const report = await post("life/list", {
    section: "finance",
    filter: { vehicle: car.id },
  });
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].meta.wallet, "BOG");
  assert.equal(report.items[0].meta.minor, -25000);
  assert.equal(report.items[0].private, 1);
  assert.equal(report.cars[0].odometer, 80000);
  assert.equal(report.cars[0].maintenance[0].targetMileage, 90000);
  assert.equal(report.cars[0].maintenance[0].dueDate, "2027-03-01");
  assert.equal(report.totals[0].spent, 25000);
  assert.match(await ask(cmd), /пробег/u);
  const second = await ask("Пробег 89500 км");
  assert.match(second, /99500 км/u);
  assert.match(second, /Похожий расход/u);
  assert.match(await ask("Подтверждаю"), /1000\.00 GEL/u);
  assert.match(await ask("Отмени последний расход"), /Замена масла.*BMW X5/u);
  await ask("Подтверждаю");
  const after = await post("life/garage");
  assert.equal(after.cars[0].maintenance[0].targetMileage, 90000);
  assert.equal(after.balances[0].balance, 125000);
  assert.equal(calls.length, 0);
});
test("vehicle previews check vehicle lifecycle, ambiguity and access, without changing unrelated commands", async () => {
  const { ask, list, post, deny } = await concierge();
  const car = await post("life/save", {
    key: id(),
    kind: "car",
    body: "BMW X5",
    private: true,
  });
  await post("life/save", {
    key: id(),
    kind: "car",
    body: "BMW X3",
    private: true,
  });
  const cmd = "Поменял масло в BMW за 250 лари с BOG";
  assert.match(await ask(cmd), /Уточните автомобиль/u);
  await ask("Подтверждаю");
  const exact = cmd.replace("BMW", "BMW X5");
  assert.match(await ask(exact), /Подтверждаю/u);
  await post("life/save", {
    key: id(),
    kind: "car",
    body: "BMW X5",
    private: true,
    former: true,
    revision: car.id,
  });
  assert.match(await ask("Подтверждаю"), /изменились/u);
  assert.match(await ask(exact), /Уточните/u);
  assert.match(await ask(cmd.replace("BMW", "Audi")), /Уточните/u);
  const active = cmd.replace("BMW", "BMW X3");
  for (const q of [
    active + " и 30 за парковку",
    active + " и TBC",
    active.replace("BOG", "другого счёта"),
    active + "?",
    "А если " + active,
    "Не записывай, " + active,
  ]) {
    await ask(q);
    await ask("Подтверждаю");
  }
  await ask(active);
  await ask("Отмена");
  await ask("Подтверждаю");
  assert.equal((await list()).length, 0);
  assert.match(
    await ask("Спиши 10 лари с BOG за ремонт квартиры"),
    /1490\.00/u,
  );
  assert.equal((await list())[0].meta.vehicle, undefined);
  assert.match(await ask(active), /Подтверждаю/u);
  await deny();
  assert.match(await ask("Подтверждаю"), /Доступ ассистента/u);
  assert.match(await ask(active), /Доступ ассистента/u);
  assert.equal((await list()).length, 1);
});
test("fuel uses existing primary vehicle and aliases, never a service interval", async () => {
  const { ask, post, list } = await concierge();
  const car = await post("life/save", {
    key: id(),
    kind: "car",
    body: "BMW X5",
    private: true,
  });
  await post("life/save", {
    key: id(),
    kind: "car",
    body: "Audi A4",
    private: true,
  });
  await ask("Запомни: моя основная машина — BMW X5");
  await ask("Запомни: рыжий — счёт BOG");
  assert.match(
    await ask("Заправился на 90,50 лари с рыжий"),
    /BMW X5.*Топливо/u,
  );
  assert.match(await ask("Подтверждаю"), /1409\.50/u);
  const [fuel] = await list();
  assert.equal(fuel.meta.vehicle, car.id);
  assert.equal(fuel.meta.service, undefined);
  assert.match(
    await ask("Changed oil on Audi A4 for 35 USD from TBC"),
    /Audi A4.*Замена масла/u,
  );
  assert.match(await ask("Confirm"), /52\.00 USD/u);
  assert.match(
    await ask("შევცვალე ზეთი BMW X5 120 ლარი BOG"),
    /BMW X5.*Замена масла/u,
  );
  assert.match(await ask("ვადასტურებ"), /1289\.50 GEL/u);
  assert.equal((await list()).length, 3);
});
test("service guard rechecks intervals and book, supports multi-turn corrections and keeps unrecognised models out", async () => {
  const { ask, post, list } = await concierge();
  const car = await post("life/save", {
    key: id(),
    kind: "car",
    body: "BMW X5",
    private: true,
  });
  const cmd = "Поменял масло в БМВ за 200 лари с BOG";
  assert.doesNotMatch(
    await ask("Поменял масло в BMW X7 200 лари с BOG"),
    /Подтверждаю/u,
  );
  assert.match(await ask(cmd), /Подтверждаю/u);
  assert.match(await ask("Через 10000 км"), /пробег/u);
  assert.match(await ask("Пробег 90 000 км"), /100000 км/u);
  assert.match(await ask("Нет, сумма 199,99"), /199\.99 GEL/u);
  assert.match(await ask("Подтверждаю"), /1300\.01 GEL/u);
  const [saved] = await list();
  assert.equal(saved.meta.vehicle, car.id);
  assert.equal(saved.meta.intervalKm, 10000);
  assert.equal(saved.meta.minor, -19999);
  const next = cmd + ", пробег 98000 км";
  assert.match(await ask(next), /108000 км/u);
  await post("life/save", {
    key: id(),
    kind: "finance",
    body: "Ручное ТО",
    private: true,
    vehicle: car.id,
    folder: "Замена масла",
    service: true,
    minor: 0,
    currency: "GEL",
    mileage: 92000,
    intervalKm: 5000,
    date: "2026-09-01",
  });
  assert.match(await ask("Подтверждаю"), /изменились/u);
  assert.match(await ask(next), /103000 км/u);
  const { book, bookVersion } = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: bookVersion,
    value: {
      ...book,
      out: book.out.filter((c: string) => c !== "Замена масла"),
    },
  });
  assert.match(await ask("Подтверждаю"), /изменились/u);
  assert.match(await ask(next), /Нет категории/u);
  assert.equal((await list()).length, 2);
});
test("finance analysis forecasts from actual wallets, spots outliers and avoids duplicate recurring bills", async () => {
  const { post, ask, calls, list, deny } = await concierge();
  const save = (
    date: string,
    body: string,
    minor: number,
    folder: string,
    scheduled = false,
  ) =>
    post("life/save", {
      key: id(),
      kind: "finance",
      private: true,
      wallet: "BOG",
      currency: "GEL",
      date,
      body,
      minor,
      folder,
      scheduled,
    });
  for (const month of ["06", "07", "08"]) {
    await save("2026-" + month + "-04", "Домашний интернет", -3000, "Связь");
    await save("2026-" + month + "-05", "Клуб", -1000, "Подписки");
    await save("2026-" + month + "-06", "Хостинг", -400, "Подписки");
  }
  for (let i = 1; i <= 31; i++)
    await save(
      "2026-08-" + String(i).padStart(2, "0"),
      "Овощи",
      -100,
      "Продукты",
    );
  await save("2026-09-01", "Продукты", -900, "Продукты");
  await save("2026-09-01", "Хостинг", -400, "Подписки");
  await save("2026-09-05", "Домашний интернет", -3200, "Связь", true);
  await save("2026-08-30", "Неоплаченный сбор", -200, "Другое", true);
  await save("2026-10-01", "Октябрь", -4500, "Жильё", true);
  const result = await post("life/analytics");
  assert.equal(result.period.remaining, 30);
  const gel = result.reports.find(
    (r: { currency: string }) => r.currency === "GEL",
  );
  assert.equal(gel.balance, 132400);
  assert.equal(gel.planned, 3400);
  assert.equal(gel.overdue, 200);
  assert.equal(gel.expected, 1000);
  assert.equal(gel.free, 128000);
  assert.equal(gel.daily, 4266);
  assert.equal(gel.pace, 100);
  assert.equal(gel.variable, 2900);
  assert.equal(gel.forecast, 125100);
  assert.equal(gel.previousMatched.spent, 100);
  assert.equal(gel.matched.spent, 1300);
  assert.equal(gel.previous.spent, 7500);
  assert.equal(gel.current.spent, 1300);
  assert.equal(gel.recurringCount, 3);
  assert.deepEqual(
    gel.recurring.map((x: { state: string }) => x.state),
    ["planned", "expected", "paid"],
  );
  assert.deepEqual(gel.unusual, [
    { day: "2026-09-01", category: "Продукты", amount: 900, typical: 100 },
  ]);
  assert.equal(gel.focus.example, 90);
  const count = (await list()).length;
  assert.match(
    await ask("Сколько у меня останется к концу месяца?"),
    /1251\.00 GEL/u,
  );
  const follow = await ask("А на BOG?");
  assert.match(follow, /1251\.00 GEL/u);
  assert.doesNotMatch(follow, /USD/u);
  assert.match(await ask("Сколько я могу тратить в день?"), /42\.66 GEL/u);
  assert.match(
    await ask("Какие есть регулярные платежи?"),
    /Клуб.*10\.00 GEL/u,
  );
  assert.match(await ask("Есть необычные траты?"), /Продукты.*9\.00 GEL/u);
  assert.match(await ask("Сравни расходы с прошлым месяцем"), /12\.00 GEL/u);
  assert.match(await ask("На чём можно сэкономить?"), /0\.90 GEL/u);
  assert.match(await ask("Daily budget in USD?"), /2\.90 USD/u);
  assert.match(await ask("დღიური ბიუჯეტი"), /42\.66 GEL/u);
  assert.equal((await list()).length, count);
  assert.equal(calls.length, 0);
  assert.equal((await list("memory")).length, 0);
  await deny();
  assert.match(await ask("Финансовая аналитика"), /Доступ ассистента/u);
  assert.doesNotMatch(await ask("Какой дневной бюджет?"), /42\.66|1251/u);
  assert.equal(
    (await post("life/analytics", { wallet: "BOG" })).reports[0].balance,
    132400,
  );
});
test("finance analysis handles sparse data, calendar boundaries, hidden transfers and paid plans", async () => {
  const m = new Memory(new Local(), {}, () => Date.UTC(2028, 1, 29, 22, 1));
  const { post } = client(m);
  const { book } = await post("life/garage");
  assert.deepEqual((await post("life/analytics")).reports, []);
  await post("life/book", {
    key: id(),
    version: null,
    value: {
      ...book,
      openings: ["A", "B"].map((name) => ({
        name,
        currency: "GEL",
        opening: 5000,
      })),
    },
  });
  const base = {
    kind: "finance",
    private: true,
    wallet: "A",
    currency: "GEL",
    date: "2028-02-29",
    body: "Счёт",
  };
  await post("life/save", { ...base, key: id(), minor: -2000, toWallet: "B" });
  const plan = await post("life/save", {
    ...base,
    key: id(),
    minor: -11000,
    scheduled: true,
  });
  await post("life/save", {
    ...base,
    key: id(),
    wallet: undefined,
    minor: -300,
  });
  const feb = await post("life/analytics", { zone: "UTC" });
  assert.equal(feb.period.remaining, 1);
  assert.equal(feb.period.last, "2028-02-29");
  const r = feb.reports[0];
  assert.equal(r.balance, 10000);
  assert.equal(r.daily, 0);
  assert.equal(r.forecast, null);
  assert.equal(r.free, -1000);
  assert.equal(r.current.spent, 300);
  assert.equal(r.unassigned, 1);
  const a = (await post("life/analytics", { wallet: "A", zone: "UTC" }))
    .reports[0];
  assert.equal(a.balance, 3000);
  assert.equal(a.current.spent, 0);
  await post("life/save", {
    ...base,
    key: id(),
    minor: -11000,
    revision: plan.id,
  });
  const march = await post("life/analytics", { zone: "Asia/Tbilisi" });
  assert.equal(march.period.today, "2028-03-01");
  assert.equal(march.reports[0].planned, 0);
  assert.equal(march.reports[0].previous.spent, 11300);
  assert.equal(march.reports[0].balance, -1000);
});
test("analytics includes entries beyond the list page, excludes undone posts and respects direct commands", async () => {
  const { post, ask } = await concierge();
  for (let i = 0; i < 85; i++)
    await post("life/save", {
      key: id(),
      kind: "finance",
      private: true,
      wallet: "BOG",
      currency: "GEL",
      date: "2026-09-01",
      body: "Билет",
      minor: -10,
    });
  const totals = async () =>
    (await post("life/analytics", { wallet: "BOG" })).reports[0];
  assert.equal((await totals()).current.spent, 850);
  await ask("Спиши 15 лари с BOG за подписки");
  assert.equal((await totals()).current.spent, 2350);
  await ask("Отмени последний расход");
  await ask("Подтверждаю");
  assert.equal((await totals()).current.spent, 850);
  assert.match(await ask("Сколько на BOG?"), /1491\.50 GEL/u);
  assert.match(await ask("Добавь заметку: дневной бюджет"), /Подтверждаю/u);
});
test("current analysis leaves general questions and historical requests to existing handlers", () => {
  for (const q of [
    "Сколько дней до конца месяца?",
    "Сколько воды нужно выпивать в день?",
    "Сколько лари я потратил сегодня?",
    "Сколько денег у меня сегодня на счету?",
    "Какие у меня необычные расходы за ноябрь?",
    "Что такое дневной бюджет?",
    "Сравни цены на бензин с прошлым месяцем",
    "Погода до конца месяца",
    "Добавь заметку: финансовая аналитика",
  ]) {
    assert.equal(analyticsRequest(q), undefined, q);
  }
  assert.equal(
    analyticsRequest("Какая сумма останется к концу месяца?"),
    "forecast",
  );
  assert.equal(analyticsRequest("Сколько можно тратить каждый день?"), "daily");
  assert.equal(analyticsRequest("Какие платежи повторяются?"), "recurring");
  assert.equal(
    analyticsRequest("Сколько останется в конце этого месяца?"),
    "forecast",
  );
});

test("legacy private birthday survives 39 intervening messages and a different chat without indexing or model calls", async () => {
  let now = Date.UTC(2026, 11, 30, 10);
  const m = new Memory(
    new Local(),
    {
      classifyIntent: async () => {
        throw new Error("no classifier expected");
      },
    },
    () => now,
  );
  const thread = id();
  const { post } = client(m);
  const legacy = async (body: string) =>
    m.save(
      { body, key: "chat." + id(), private: true },
      null,
      JSON.stringify({ thread, kind: "user" }),
    );
  await legacy("Сколько мне лет ?");
  const birth = await legacy("Я родился 15.05.1995");
  await legacy("Мой брат родился 01.01.2010");
  await legacy("Представь, я родился 02.01.1990");
  for (let n = 0; n < 37; n++) await legacy("Пример " + n);
  const ask = async (query: string, t = thread) => {
    const answer = await post("life/talk", { key: id(), thread: t, query });
    const record = (await post("life/versions", { id: answer.id }))[0];
    assert.equal(record.meta.protectedLife, true);
    return record.body;
  };
  now = Date.UTC(2027, 0, 1);
  assert.match(await ask("Сколько мне лет?"), /31 год/u);
  now = Date.UTC(2027, 4, 14, 19, 59);
  assert.match(await ask("А сколько мне лет сейчас?", id()), /31 год/u);
  now += 60000;
  assert.match(await ask("сколько мне лет ?", id()), /32 года/u);
  assert.match(await ask("Когда у меня день рождения?"), /15\.05\.1995/u);
  assert.equal(
    (await m.rows("SELECT id FROM terms WHERE id=?", birth.id)).length,
    0,
  );
  assert.equal(
    (await post("life/list", { section: "memory" })).items.length,
    0,
  );
  await post("life/delete", { id: birth.id });
  assert.match(await ask("Сколько мне лет?"), /Уточните/u);
});
test("owner birthday is local, verified, correctable, revocable and never inferred from unrelated dates", async () => {
  let now = Date.UTC(2026, 11, 30, 10);
  let calls = 0;
  const inputs: string[] = [];
  const m = new Memory(
    new Local(),
    {
      classifyIntent: async () => {
        calls++;
        return { intent: "chat" };
      },
      respond: async (input) => {
        inputs.push(JSON.stringify(input));
        return { answer: "Обычный ответ", ids: [] };
      },
    },
    () => now,
  );
  const { post } = client(m);
  const thread = id();
  const ask = async (query: string, t = thread, key = id()) => {
    const reply = await post("life/talk", { key, thread: t, query });
    return String((await post("life/versions", { id: reply.id }))[0].body);
  };
  assert.match(await ask("Сколько мне лет?"), /Уточните/u);
  const key = id();
  const answer = await ask("Я родился 31.12.1995", thread, key);
  assert.match(answer, /Запомнил.*31\.12\.1995[\s\S]*30 лет/u);
  assert.equal(await ask("Я родился 31.12.1995", thread, key), answer);
  assert.match(await ask("Я родился 31.02.2020"), /Не сохранил/u);
  assert.match(await ask("Я родился 01.01.2099"), /Не сохранил/u);
  assert.match(await ask("Какой у меня возраст?", id()), /30 лет/u);
  now += 86400000;
  assert.match(await ask("How old am I?", id()), /31 год/u);
  assert.match(await ask("რამდენი წლის ვარ?", id()), /31 год/u);
  assert.equal(calls, 0);
  assert.equal(inputs.length, 0);
  await ask("Объясни, как устроена радуга");
  assert.doesNotMatch(inputs.at(-1)!, /1995|31 год|2099/u);
  await ask("Моя дочь родилась 12.09.2020");
  await ask("Если бы я родился 01.08.1988");
  await ask("Я родился 24.02.1999?");
  assert.match(await ask("Когда я родился?"), /31\.12\.1995/u);
  assert.match(
    await ask("Исправь мою дату рождения на 29 февраля 2004"),
    /Запомнил.*29\.02\.2004/u,
  );
  assert.match(await ask("Моя дата рождения?", id()), /29\.02\.2004/u);
  assert.match(await ask("Забудь мою дату рождения"), /Больше не использую/u);
  assert.match(await ask("Мой возраст?", id()), /Уточните/u);
  assert.equal(
    (
      await m.rows(
        "SELECT id FROM messages WHERE json_extract(meta,'$.ownerBirthday') IS NOT NULL AND private=0",
      )
    ).length,
    0,
  );
});
test("a bare date requires a fresh same-thread birthday prompt and never overwrites an existing date", async () => {
  const { ask, thread, advance } = await concierge();
  await ask("Сколько мне лет?");
  await ask("2001-04-15", id());
  advance(601000);
  await ask("1998-10-10", thread);
  assert.match(await ask("Сколько мне лет?", thread), /Уточните/u);
  assert.match(await ask("15.02.1998"), /Запомнил.*15\.02\.1998/u);
  await ask("03.03.2000");
  assert.match(await ask("Сколько мне лет?", id()), /28 лет/u);
  assert.match(
    await ask("Remember: I was born on April 12, 2000"),
    /12\.04\.2000/u,
  );
  assert.match(await ask("მე დავიბადე 2001 წლის 23 მაისს"), /23\.05\.2001/u);
  assert.match(
    await ask("Запомни, что моя дата рождения 18.06.2000"),
    /18\.06\.2000/u,
  );
  assert.match(await ask("Какая у меня дата рождения?", id()), /18\.06\.2000/u);
});
test("current balances come straight from Finances, including Telegram-style follow-ups", async () => {
  const calls: Parameters<Dialogue>[0][] = [];
  const memory = new Memory(new Local(), {
    respond: async (input) => {
      calls.push(input);
      return { answer: "Аналитика", ids: [] };
    },
  });
  const { post } = client(memory);
  const thread = id();
  async function ask(query: string) {
    const reply = await post("life/talk", { query, thread, key: id() });
    return (await post("life/versions", { id: reply.id }))[0].body;
  }
  const book = (await post("life/garage")).book;
  assert.match(await ask("сколько на счету"), /Доступ ассистента/u);
  const empty = await post("life/book", {
    key: id(),
    version: null,
    value: { ...book, assistantAccess: true },
  });
  assert.match(await ask("Сколько на счёте?"), /нет счетов/u);
  const value = {
    ...book,
    assistantAccess: true,
    openings: [
      { name: "BOG", currency: "GEL", opening: 10000 },
      { name: "BOG", currency: "USD", opening: 2700 },
      { name: "Копилка", currency: "GEL", opening: 1250 },
    ],
  };
  const enabled = await post("life/book", {
    key: id(),
    version: empty.id,
    value,
  });
  for (const q of [
    "сколько на счету",
    "Сколько сейчас на счёту?",
    "Сколько у меня на счетах?",
    "Сколько денег на моём счете?",
    "Какой у меня баланс?",
    "How much is in my account?",
    "რამდენი მაქვს ანგარიშზე?",
  ]) {
    const body = await ask(q);
    assert.match(body, /112\.50 GEL/u, q);
    assert.match(body, /27\.00 USD/u, q);
    assert.doesNotMatch(body, /139\.50/u);
  }
  await post("life/save", {
    key: id(),
    kind: "finance",
    private: true,
    body: "Проверка",
    minor: -1550,
    wallet: "BOG",
    currency: "GEL",
    date: "2026-11-11",
  });
  const bank = await ask("А на бог?");
  assert.match(bank, /84\.50 GEL/u);
  assert.doesNotMatch(bank, /Копилка/u);
  const gel = await ask("Сколько лари на счёту в BOG?");
  assert.match(gel, /84\.50 GEL/u);
  assert.doesNotMatch(gel, /USD/u);
  assert.match(await ask("Сколько на счету Копилка?"), /12\.50 GEL/u);
  assert.match(await ask("Сколько на счету TBC?"), /Не нашёл/u);
  assert.equal(calls.length, 0);
  await ask("Сколько на счету было вчера?");
  assert.ok(calls[0].finances);
  await post("life/book", {
    key: id(),
    version: enabled.id,
    value: { ...value, assistantAccess: false },
  });
  assert.match(await ask("Сколько на счету?"), /Доступ ассистента/u);
  await ask("Продолжим");
  assert.doesNotMatch(
    JSON.stringify(calls.at(-1)?.history),
    /84\.50|112\.50|27\.00/u,
  );
  assert.equal(
    (await post("life/list", { section: "finance" })).items.length,
    1,
  );
});

test("finance actions record income and expenses from chat and keep dialogue context", async () => {
  const received: Parameters<Dialogue>[0][] = [];
  const memory = new Memory(
    new Local(),
    {
      respond: async (input) => {
        received.push(input);
        return { answer: "Не могу выполнить это действие.", ids: [] };
      },
    },
    () => Date.UTC(2026, 11, 5, 10),
  );
  const { post } = client(memory);
  const book = await post("life/garage");
  const openings = [{ name: "BOG", currency: "GEL", opening: 10000 }];
  const enabled = await post("life/book", {
    key: id(),
    version: book.bookVersion,
    value: { ...book.book, assistantAccess: true, openings },
  });
  const thread = id();
  const ask = async (query: string) => {
    const reply = await post("life/talk", { thread, key: id(), query });
    return (await post("life/versions", { id: reply.id }))[0].body;
  };
  const entries = () =>
    memory.rows(
      "SELECT json_extract(meta,'$.minor') AS minor,json_extract(meta,'$.wallet') AS wallet,json_extract(meta,'$.currency') AS currency,body FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='finance' ORDER BY rowid",
    );
  assert.match(await ask("Добавь 10 лари на BOG"), /\+10\.00 GEL/);
  assert.match(await ask("Потратил 25 лари на такси"), /−25\.00 GEL/);
  const rows = await entries();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].minor, 1000);
  assert.equal(rows[0].wallet, "BOG");
  assert.equal(rows[1].minor, -2500);
  assert.equal(rows[1].currency, "GEL");
  assert.match(await ask("Добавь 5 лари на XYZ"), /не найден/);
  assert.equal((await entries()).length, 2);
  await post("life/book", {
    key: id(),
    version: enabled.id,
    value: { ...book.book, assistantAccess: false, openings },
  });
  assert.match(await ask("Добавь 7 лари на BOG"), /Доступ ассистента/);
  assert.equal((await entries()).length, 2);
  await ask("Расскажи про фотосинтез");
  await ask("почему не можешь?");
  const last = received[received.length - 1];
  const bodies = last.history.map((h) => h.body);
  assert.ok(bodies.includes("Не могу выполнить это действие."));
  assert.ok(bodies.includes("Расскажи про фотосинтез"));
  assert.ok(last.history.some((h) => h.kind === "assistant"));
});

test("BOG aliases post exactly once, confirm the site's balance and never become memories", async () => {
  let planned = 0;
  const m = new Memory(
    new Local(),
    {
      planFinance: async () => {
        planned++;
        return [
          {
            amount: 15,
            account: null,
            currency: "GEL",
            category: null,
            direction: "in",
            note: "Проверка",
            date: null,
          },
        ];
      },
    },
    () => Date.UTC(2026, 11, 31, 21),
  );
  const { post } = client(m);
  const { book } = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: null,
    value: {
      ...book,
      assistantAccess: true,
      openings: [
        { name: "BOG", currency: "GEL", opening: 10000 },
        { name: "BOG", currency: "USD", opening: 300 },
        { name: "Касса", currency: "GEL", opening: 900 },
      ],
    },
  });
  const thread = id();
  const ask = async (query: string, key = id()) => {
    const answer = await post("life/talk", { query, thread, key });
    return (await post("life/versions", { id: answer.id }))[0].body;
  };
  const report = () =>
    post("life/list", { section: "finance", filter: { wallet: "BOG" } });
  const key = id();
  for (let i = 0; i < 2; i++)
    assert.match(await ask("добавь 15 лари в бог", key), /115\.00 GEL/u);
  assert.equal((await report()).items.length, 1);
  assert.equal((await report()).items[0].meta.date, "2027-01-01");
  assert.match(await ask("Сколько у меня на бог?"), /115\.00 GEL/u);
  assert.match(await ask("Закинь 15,50 лари на БОГ"), /130\.50 GEL/u);
  assert.match(await ask("Спиши 5 лари с Bank of Georgia"), /125\.50 GEL/u);
  assert.match(await ask("დაამატე 2 ლარი BOG-ზე"), /127\.50 GEL/u);
  assert.match(await ask("Add 3 GEL to BOG"), /130\.50 GEL/u);
  assert.match(await ask("пополни бог на 10"), /Уточните счёт/u);
  assert.match(await ask("добавь 3 евро в бог"), /нет указанной валюты/u);
  assert.match(await ask("добавь 2 лари на тбс"), /не найден/u);
  for (const q of [
    "Не закидывай 8 лари на бог",
    "Ты добавил 12 лари на BOG?",
    "Если добавить 100 лари в бог",
    "Запомни, что я получил 9 лари на бог",
    "15 лари в бог",
    "добавь 15 лари с BOG на TBC",
  ])
    await ask(q);
  assert.equal(planned, 0);
  assert.match(await ask("Закинь пятнадцать лари на бог"), /145\.50 GEL/u);
  assert.equal(planned, 1);
  const result = await report();
  assert.equal(result.items.length, 6);
  assert.deepEqual(
    result.balances.map((b: { balance: number }) => b.balance),
    [14550, 300, 900],
  );
  assert.equal(
    (await post("life/list", { section: "memory" })).items.length,
    0,
  );
});

test("a conversation after finances remembers explicit facts and events outside recent history", async () => {
  let now = Date.UTC(2026, 0, 15, 12);
  let last: Parameters<Dialogue>[0] | undefined;
  const m = new Memory(
    new Local(),
    {
      respond: async (input) => {
        last = input;
        return { answer: "ОК", ids: [] };
      },
    },
    () => now,
  );
  const { post } = client(m);
  const { book } = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: null,
    value: {
      ...book,
      assistantAccess: true,
      openings: [{ name: "BOG", currency: "GEL", opening: 0 }],
    },
  });
  const thread = id();
  const ask = async (query: string, t = thread) => {
    const answer = await post("life/talk", { query, thread: t, key: id() });
    return (await post("life/versions", { id: answer.id }))[0];
  };
  await ask("добавь 15 лари в бог");
  await ask("Я люблю чай с мятой.");
  assert.doesNotMatch(JSON.stringify(last?.history), /лари|BOG/u);
  const saved = await ask("Запомни, что печать лежит в синем ящике.");
  assert.match(saved.body, /Запомнил/u);
  assert.deepEqual(saved.meta.refs, [saved.meta.parent]);
  await ask("Вчера забрал посылку в магазине Ромашка.");
  await ask("Я получил 2 письма от типографии.");
  await ask("Не запоминай, что я люблю вишню.");
  await ask("Представь, что я люблю ромашку.");
  for (let i = 0; i < 8; i++) await ask("Привет");
  assert.equal(
    (await post("life/list", { section: "finance" })).items.length,
    1,
  );
  assert.equal(
    (await post("life/list", { section: "memory" })).items.length,
    4,
  );
  while (await m.work()) {}
  now = Date.UTC(2026, 3, 15, 12);
  await ask("Что я говорил три месяца назад?", id());
  assert.equal(last?.history.length, 0);
  assert.ok(last?.evidence.some((e) => e.id === saved.meta.parent));
  assert.doesNotMatch(JSON.stringify(last?.evidence), /лари|BOG|вишню/u);
  now = Date.UTC(2027, 0, 15, 12);
  await ask("Где я забрал посылку?", id());
  assert.match(JSON.stringify(last?.evidence), /Ромашка/u);
  assert.ok(last?.localOnly);
  await ask("Где лежит моя печать?", id());
  assert.ok(last?.evidence.some((e) => e.id === saved.meta.parent));
  await post("life/delete", { id: saved.meta.parent });
  await ask("Где лежит моя печать?", id());
  assert.ok(!last?.evidence.some((e) => e.id === saved.meta.parent));
});

test("a single message can record several finance operations to different accounts", async () => {
  const memory = new Memory(new Local(), {}, () => Date.UTC(2026, 11, 5, 10));
  const { post } = client(memory);
  const book = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: book.bookVersion,
    value: {
      ...book.book,
      assistantAccess: true,
      openings: [
        { name: "BOG", currency: "GEL", opening: 0 },
        { name: "Наличные", currency: "GEL", opening: 0 },
      ],
    },
  });
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query: "Добавь 100 лари в BOG и 40 лари в наличные",
  });
  const body = (await post("life/versions", { id: reply.id }))[0].body;
  assert.match(body, /\+100\.00 GEL/);
  assert.match(body, /\+40\.00 GEL/);
  assert.match(body, /BOG/);
  assert.match(body, /Наличные/);
  const rows = await memory.rows(
    "SELECT json_extract(meta,'$.minor') AS minor,json_extract(meta,'$.wallet') AS wallet FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='finance' ORDER BY rowid",
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].minor, 10000);
  assert.equal(rows[0].wallet, "BOG");
  assert.equal(rows[1].minor, 4000);
  assert.equal(rows[1].wallet, "Наличные");
});

test("the model parses finance phrasing with any word order and connectors", async () => {
  const memory = new Memory(
    new Local(),
    {
      planFinance: async ({ query }) => {
        if (query.includes("BOG") && query.includes("наличн"))
          return [
            {
              amount: 103,
              currency: "GEL",
              direction: "in",
              account: "BOG",
              category: null,
              note: "Доход",
              date: null,
            },
            {
              amount: 47,
              currency: "GEL",
              direction: "in",
              account: "Наличные",
              category: null,
              note: "Доход",
              date: null,
            },
          ];
        return null;
      },
    },
    () => Date.UTC(2026, 11, 5, 10),
  );
  const { post } = client(memory);
  const book = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: book.bookVersion,
    value: {
      ...book.book,
      assistantAccess: true,
      openings: [
        { name: "BOG", currency: "GEL", opening: 0 },
        { name: "Наличные", currency: "GEL", opening: 0 },
      ],
    },
  });
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query: "Добавь на наш счет BOG 103 лари а на наличные добевь 47 лари",
  });
  const body = (await post("life/versions", { id: reply.id }))[0].body;
  assert.match(body, /\+103\.00 GEL/);
  assert.match(body, /\+47\.00 GEL/);
  const rows = await memory.rows(
    "SELECT json_extract(meta,'$.minor') AS minor,json_extract(meta,'$.wallet') AS wallet FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='finance' ORDER BY rowid",
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].minor, 10300);
  assert.equal(rows[0].wallet, "BOG");
  assert.equal(rows[1].minor, 4700);
  assert.equal(rows[1].wallet, "Наличные");
});

test("the model creates several reminders and events from one message", async () => {
  const memory = new Memory(
    new Local(),
    {
      planReminder: async ({ query }) => {
        if (query.includes("19:59") && query.includes("календар"))
          return [
            {
              kind: "reminder",
              title: "Позвонить",
              date: "2026-12-05",
              time: "19:59",
            },
            {
              kind: "event",
              title: "Встреча",
              date: "2026-12-10",
              time: "12:00",
            },
          ];
        return null;
      },
    },
    () => Date.UTC(2026, 11, 5, 10),
  );
  const { post } = client(memory);
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query:
      "Создай напоминание на 19:59 и добавь в календарь встречу 10 декабря",
    zone: "UTC",
  });
  const body = (await post("life/versions", { id: reply.id }))[0].body;
  assert.match(body, /Напоминания/);
  assert.match(body, /Календарь/);
  const home = await post("life/list", { section: "home" });
  assert.equal(home.notifications.length, 2);
});

test("a named time without a date is scheduled for today", async () => {
  const memory = new Memory(new Local(), {}, () => Date.UTC(2026, 11, 5, 10));
  const { post } = client(memory);
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query: "Напомни в 19:59 проверить чайник",
    zone: "UTC",
  });
  const body = (await post("life/versions", { id: reply.id }))[0].body;
  assert.match(body, /05\.12\.2026/);
  assert.match(body, /19:59/);
  const home = await post("life/list", { section: "home" });
  assert.equal(home.notifications[0].due, Date.UTC(2026, 11, 5, 19, 59));
});

test("a mixed message records finance entries and a calendar event together", async () => {
  const memory = new Memory(
    new Local(),
    {
      planActions: async ({ query }) => {
        if (query.includes("лари") && query.includes("встреч"))
          return {
            finance: [
              {
                amount: 3,
                currency: "GEL",
                direction: "in",
                account: "Наличные",
                category: null,
                note: "Доход",
                date: null,
              },
              {
                amount: 15,
                currency: "GEL",
                direction: "in",
                account: "BOG",
                category: null,
                note: "Доход",
                date: null,
              },
            ],
            reminders: [
              {
                kind: "event",
                title: "Встреча",
                date: "2026-12-25",
                time: null,
              },
            ],
          };
        return null;
      },
    },
    () => Date.UTC(2026, 11, 5, 10),
  );
  const { post } = client(memory);
  const book = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: book.bookVersion,
    value: {
      ...book.book,
      assistantAccess: true,
      openings: [
        { name: "BOG", currency: "GEL", opening: 0 },
        { name: "Наличные", currency: "GEL", opening: 0 },
      ],
    },
  });
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query:
      "Добавь 3 лари в наличные, создай встречу на 25 декабря и добавь 15 лари на счет BOG",
    zone: "UTC",
  });
  const body = (await post("life/versions", { id: reply.id }))[0].body;
  assert.match(body, /\+3\.00 GEL/);
  assert.match(body, /\+15\.00 GEL/);
  assert.match(body, /Календарь/);
  assert.match(body, /25\.12\.2026/);
  assert.match(body, /✅/);
  assert.match(body, /💰/);
  assert.match(body, /📅/);
  const fin = await memory.rows(
    "SELECT json_extract(meta,'$.minor') AS minor,json_extract(meta,'$.wallet') AS wallet FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='finance' ORDER BY rowid",
  );
  assert.equal(fin.length, 2);
  assert.equal(fin[0].minor, 300);
  assert.equal(fin[0].wallet, "Наличные");
  assert.equal(fin[1].minor, 1500);
  assert.equal(fin[1].wallet, "BOG");
  const home = await post("life/list", { section: "home" });
  assert.equal(home.notifications.length, 1);
  assert.equal(home.notifications[0].kind, "event");
});

test("Telegram accepts only authenticated owner DMs and records one reply on redelivery", async () => {
  const memory = new Memory(new Local(), {
    respond: async () => ({ answer: "Париж", ids: [] }),
  });
  const config = {
    TELEGRAM_OWNER_ID: "7123",
    TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret".repeat(2),
  };
  const chat = { id: 7123, type: "private" };
  const update = {
    update_id: 18,
    message: {
      message_id: 42,
      chat,
      from: { id: 7123, is_bot: false },
      text: "Какая столица Франции?",
    },
  };
  const deliver = (message = update.message, authenticated = true) =>
    telegram(
      new Request("https://life.test/v1/telegram/webhook", {
        method: "POST",
        headers: authenticated
          ? {
              "X-Telegram-Bot-Api-Secret-Token": config.TELEGRAM_WEBHOOK_SECRET,
            }
          : {},
        body: JSON.stringify({ ...update, message }),
      }),
      config,
      memory,
      (req) => req.json(),
    );
  assert.equal((await deliver(update.message, false)).status, 401);
  assert.deepEqual(
    await (
      await deliver({ ...update.message, from: { id: 7124, is_bot: false } })
    ).json(),
    { ok: true },
  );
  assert.deepEqual(
    await (
      await deliver({ ...update.message, chat: { ...chat, type: "group" } })
    ).json(),
    { ok: true },
  );
  assert.equal((await memory.rows("SELECT id FROM messages")).length, 0);
  const reply = await (await deliver()).json();
  assert.equal(reply.method, "sendMessage");
  assert.equal(reply.chat_id, 7123);
  assert.equal(reply.text, "Париж");
  assert.deepEqual(await (await deliver()).json(), { ok: true });
  const dialogue = (
    await client(memory).post("life/list", { section: "history" })
  ).items;
  assert.equal(dialogue.length, 2);
  assert.equal(dialogue[0].meta.thread, dialogue[1].meta.thread);
});

test("Telegram transcribes owner voice messages and echoes the recognized text", async () => {
  const memory = new Memory(new Local(), {
    respond: async ({ query }) => ({ answer: "Ответ на: " + query, ids: [] }),
  });
  const config = {
    TELEGRAM_OWNER_ID: "7123",
    TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret".repeat(2),
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    AI: {
      run: async (model: string, inputs: Record<string, unknown>) => {
        assert.equal(model, "@cf/openai/whisper-large-v3-turbo");
        assert.equal(typeof inputs.audio, "string");
        return { text: "Какая столица Франции?" };
      },
    },
  };
  const chat = { id: 7123, type: "private" };
  const deliver = (message: unknown) =>
    telegram(
      new Request("https://life.test/v1/telegram/webhook", {
        method: "POST",
        headers: {
          "X-Telegram-Bot-Api-Secret-Token": config.TELEGRAM_WEBHOOK_SECRET,
        },
        body: JSON.stringify({ update_id: 19, message }),
      }),
      config,
      memory,
      (req) => req.json(),
    );
  const network = globalThis.fetch;
  try {
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      if (u.includes("/getFile"))
        return Response.json({
          ok: true,
          result: { file_path: "voice/file_1.oga" },
        });
      if (u.includes("/file/bot"))
        return new Response(new Uint8Array([1, 2, 3, 4]));
      throw new Error("unexpected fetch " + u);
    }) as typeof globalThis.fetch;
    const reply = await (
      await deliver({
        message_id: 43,
        chat,
        from: { id: 7123, is_bot: false },
        voice: { file_id: "voice-file-1", duration: 3, file_size: 1000 },
      })
    ).json();
    assert.equal(reply.method, "sendMessage");
    assert.match(reply.text, /Распознал: «Какая столица Франции\?»/);
    assert.match(reply.text, /Ответ на: Какая столица Франции\?/);
    const tooLong = await (
      await deliver({
        message_id: 44,
        chat,
        from: { id: 7123, is_bot: false },
        voice: { file_id: "voice-file-2", duration: 400 },
      })
    ).json();
    assert.match(tooLong.text, /слишком длинное/);
  } finally {
    globalThis.fetch = network;
  }
  const [userMsg] = await memory.rows(
    "SELECT body FROM messages WHERE json_extract(meta,'$.kind')='user'",
  );
  assert.equal(userMsg.body, "Какая столица Франции?");
});

test("searchWeb returns Tavily results and degrades gracefully without a key", async () => {
  const network = globalThis.fetch;
  try {
    globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
      assert.ok(String(url).includes("api.tavily.com/search"));
      assert.equal(JSON.parse(String(init?.body)).query, "курс лари");
      return Response.json({
        results: [
          {
            title: "Курс",
            url: "https://example.com/rate",
            content: "1 USD = 2.7 GEL",
          },
        ],
      });
    }) as typeof globalThis.fetch;
    const results = await searchWeb(
      { TAVILY_API_KEY: "test-key" },
      "курс лари",
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].url, "https://example.com/rate");
    assert.deepEqual(await searchWeb({}, "anything"), []);
  } finally {
    globalThis.fetch = network;
  }
});

test("respond searches the web for external questions and cites sources", async () => {
  const provider = deepseek({
    DEEPSEEK_API_KEY: "test-key",
    DEEPSEEK_MODEL: "test-model",
    TAVILY_API_KEY: "test-tavily",
  });
  const network = globalThis.fetch;
  let tavilyCalls = 0,
    deepseekCalls = 0;
  try {
    globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
      if (String(url).includes("api.tavily.com")) {
        tavilyCalls++;
        return Response.json({
          results: [
            {
              title: "Курс валют",
              url: "https://example.com/rate",
              content: "1 USD = 2.7 GEL",
            },
          ],
        });
      }
      deepseekCalls++;
      const body = JSON.parse(String(init?.body));
      const data = JSON.parse(body.messages[1].content);
      const content = data.web
        ? JSON.stringify({
            answer: "Курс: 1 USD = 2.7 GEL (https://example.com/rate).",
            ids: [],
          })
        : JSON.stringify({
            search: "курс лари к доллару",
            answer: "",
            ids: [],
          });
      return Response.json({ choices: [{ message: { content } }] });
    }) as typeof globalThis.fetch;
    const result = await provider.respond!({
      query: "Какой сейчас курс лари?",
      preferences: { name: "Лира", style: "", language: "Русский" },
      history: [],
      evidence: [],
      personal: false,
    });
    assert.equal(tavilyCalls, 1);
    assert.equal(deepseekCalls, 1);
    assert.match(result.answer, /2\.7 GEL/);
    assert.doesNotMatch(result.answer, /https?:|Источники|\(\)/u);
    assert.deepEqual(result.ids, []);
  } finally {
    globalThis.fetch = network;
  }
});

test("respond answers record questions without a web search", async () => {
  const provider = deepseek({
    DEEPSEEK_API_KEY: "k",
    DEEPSEEK_MODEL: "m",
    TAVILY_API_KEY: "t",
  });
  const network = globalThis.fetch;
  let tavilyCalls = 0;
  try {
    globalThis.fetch = (async (url: unknown) => {
      if (String(url).includes("api.tavily.com")) {
        tavilyCalls++;
        return Response.json({ results: [] });
      }
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer: "У вас 20 лари на BOG.",
                ids: [],
              }),
            },
          },
        ],
      });
    }) as typeof globalThis.fetch;
    const result = await provider.respond!({
      query: "Сколько у меня на BOG?",
      preferences: { name: "Лира", style: "", language: "Русский" },
      history: [],
      evidence: [],
      personal: true,
    });
    assert.equal(tavilyCalls, 0);
    assert.match(result.answer, /20 лари/);
  } finally {
    globalThis.fetch = network;
  }
});

test("telegramLogin validates Mini App initData and issues a session", async () => {
  const memory = new Memory(new Local());
  const botToken = "123456:TEST-BOT-TOKEN",
    ownerId = "7123";
  const enc = new TextEncoder();
  const hmac = async (key: Uint8Array<ArrayBuffer>, data: string) => {
    const k = await crypto.subtle.importKey(
      "raw",
      key,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return new Uint8Array(
      await crypto.subtle.sign("HMAC", k, enc.encode(data)),
    );
  };
  const hex = (b: Uint8Array) =>
    Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const makeInitData = async (fields: Record<string, string>) => {
    const secret = await hmac(enc.encode("WebAppData"), botToken);
    const dcs = Object.entries(fields)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => k + "=" + v)
      .join("\n");
    const hash = hex(await hmac(secret, dcs));
    return new URLSearchParams({ ...fields, hash }).toString();
  };
  const user = JSON.stringify({ id: 7123, first_name: "Owner" });
  const authDate = String(Math.floor(Date.now() / 1000));
  const good = await makeInitData({
    user,
    auth_date: authDate,
    query_id: "AAE",
  });
  const res = await telegramLogin(
    memory,
    { initData: good },
    botToken,
    ownerId,
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") ?? "", /__Host-life=[0-9a-f]{64}/);
  const otherUser = await makeInitData({
    user: JSON.stringify({ id: 9999 }),
    auth_date: authDate,
  });
  await assert.rejects(
    () => telegramLogin(memory, { initData: otherUser }, botToken, ownerId),
    (e) => e instanceof Failure && e.code === 401,
  );
  const bad = good.replace(/hash=[0-9a-f]{64}/, "hash=" + "0".repeat(64));
  await assert.rejects(
    () => telegramLogin(memory, { initData: bad }, botToken, ownerId),
    (e) => e instanceof Failure && e.code === 401,
  );
  const old = await makeInitData({
    user,
    auth_date: String(Math.floor(Date.now() / 1000) - 90000),
  });
  await assert.rejects(
    () => telegramLogin(memory, { initData: old }, botToken, ownerId),
    (e) => e instanceof Failure && e.code === 401,
  );
});

test("Telegram /app returns a web_app button and confirmations use emojis", async () => {
  const memory = new Memory(new Local(), {
    respond: async () => ({ answer: "x", ids: [] }),
  });
  const config = {
    TELEGRAM_OWNER_ID: "7123",
    TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret".repeat(2),
  };
  const res = await telegram(
    new Request("https://life.test/v1/telegram/webhook", {
      method: "POST",
      headers: {
        "X-Telegram-Bot-Api-Secret-Token": config.TELEGRAM_WEBHOOK_SECRET,
      },
      body: JSON.stringify({
        update_id: 1,
        message: {
          message_id: 1,
          chat: { id: 7123, type: "private" },
          from: { id: 7123, is_bot: false },
          text: "/app",
        },
      }),
    }),
    config,
    memory,
    (req) => req.json(),
  );
  const reply = await res.json();
  assert.equal(reply.method, "sendMessage");
  assert.equal(
    reply.reply_markup.inline_keyboard[0][0].web_app.url,
    "https://life.test/",
  );
});

function client(m: Memory, env?: Parameters<typeof handle>[3]) {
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
      env,
    );
  const post = async (path: string, data: unknown = {}, cookie = "owner") => {
    const r = await request(path, data, cookie);
    assert.equal(r.status, 200, path);
    return r.json();
  };
  return { request, post };
}
const sampleImage =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";
test("private loyalty images survive edits and backup, never join text or stale versions", async () => {
  const db = new Local(),
    m = new Memory(db),
    { post, request } = client(m);
  const card = {
    kind: "card",
    body: "Клуб Брусника",
    key: id(),
    private: false,
    folder: "Личные",
    category: "Магазины",
  };
  const payload = { ...card, image: sampleImage };
  for (const invalid of [
    { kind: "note" },
    { image: "data:image/svg+xml;base64,PHN2Zy8+" },
    { image: sampleImage.slice(0, -4) },
    { image: "data:image/png;base64,bm90IGFuIGltYWdl" },
  ]) {
    assert.equal(
      (await request("life/save", { ...payload, ...invalid }, "owner")).status,
      400,
    );
  }
  const first = await post("life/save", payload);
  assert.equal(first.private, 1);
  assert.equal((await post("life/save", payload)).id, first.id);
  const open = { id: first.id };
  assert.equal((await request("life/photo", open)).status, 401);
  assert.equal((await post("life/photo", open)).image, sampleImage);
  assert.equal((await m.rows("SELECT id FROM jobs")).length, 0);
  for (const data of [
    await post("life/list"),
    await post("life/find", { query: "Брусника" }),
    await post("life/versions", open),
  ]) {
    assert.ok(!JSON.stringify(data).includes("base64"));
  }
  const edited = await post("life/save", {
    ...card,
    key: id(),
    body: "Брусника",
    revision: first.id,
  });
  assert.equal((await request("life/photo", open, "owner")).status, 404);
  assert.equal(
    (
      await request(
        "life/save",
        { ...card, key: id(), revision: first.id, image: null },
        "owner",
      )
    ).status,
    409,
  );
  assert.equal(
    (await post("life/photo", { id: edited.id })).image,
    sampleImage,
  );
  const restored = new Local(),
    key = randomBytes(32);
  const archive = await backup(db, key);
  await restore(restored, archive, key, db);
  assert.equal(
    (await client(new Memory(restored)).post("life/photo", { id: edited.id }))
      .image,
    sampleImage,
  );
  await post("life/save", {
    ...card,
    key: id(),
    revision: edited.id,
    image: null,
  });
  assert.equal((await m.rows("SELECT id FROM card_images")).length, 0);
  const again = await post("life/save", { ...payload, key: id() });
  await post("life/delete", { id: again.id });
  assert.equal((await m.rows("SELECT id FROM card_images")).length, 0);
});
test("directory keeps old names and independent section choices out of feeds and AI", async () => {
  const m = new Memory(new Local()),
    { post } = client(m);
  const first = await post("life/save", {
    kind: "note",
    key: id(),
    private: true,
    body: "Планы",
    folder: "Ранее",
  });
  const choice = {
    key: id(),
    name: "Поездки",
    field: "category",
    section: "note",
  };
  await post("life/choice", choice);
  await post("life/choice", choice);
  await post("life/choice", { ...choice, key: id(), section: "task" });
  assert.equal((await post("life/list")).items.length, 1);
  assert.equal((await post("life/find", { query: "Поездки" })).items.length, 0);
  assert.equal((await m.rows("SELECT id FROM jobs")).length, 0);
  const all = await post("life/choices");
  assert.equal(all.length, 3);
  assert.ok(all.some((r: { name: string }) => r.name === "Ранее"));
  const changed = await post("life/save", {
    kind: "note",
    key: id(),
    private: true,
    body: "Планы",
    folder: "Ранее",
    category: "Поездки",
    revision: first.id,
  });
  assert.equal(
    (await post("life/find", { query: "поездки" })).items[0].id,
    changed.id,
  );
  assert.equal((await post("life/choices")).length, 3);
});
test("private category lists preserve reports after removal and isolate income drilldowns", async () => {
  const db = new Local(),
    { post, request } = client(new Memory(db));
  const { book } = await post("life/garage");
  assert.ok(book.in.includes("Зарплата") && book.out.includes("Продукты"));
  const category = "Мои проекты";
  const value = {
    ...book,
    in: [category, ...book.in],
    out: [category, ...book.out],
  };
  const create = { key: id(), version: null, value };
  const config = await post("life/book", create);
  assert.equal((await request("life/book", create, "owner")).status, 409);
  assert.equal((await post("life/find", { query: category })).items.length, 0);
  assert.equal((await post("life/versions", { id: config.id })).length, 0);
  assert.equal(
    (
      await request(
        "life/book",
        {
          key: id(),
          version: config.id,
          value: { ...value, in: [category, category.toUpperCase()] },
        },
        "owner",
      )
    ).status,
    400,
  );
  for (const minor of [-1800, 2175, 125])
    await post("life/save", {
      key: id(),
      kind: "finance",
      private: true,
      folder: category,
      body: category,
      minor,
      currency: "GEL",
      date: "2026-10-12",
    });
  await post("life/book", { key: id(), version: config.id, value: book });
  const report = await post("life/list", {
    section: "finance",
    filter: { category, denomination: "GEL", flow: "in" },
  });
  assert.equal(report.items.length, 2);
  assert.equal(report.incomes[0].income, 2300);
  assert.equal(report.expenses[0].spent, 1800);
  assert.equal(report.expenses[0].category, category);
  assert.deepEqual(report.months, [
    { month: "2026-10", currency: "GEL", spent: 1800, income: 2300 },
  ]);
  assert.ok(!report.book.in.includes(category));
});
test("transfers adjust both balances once without inflating cashflow, including edits and deletion", async () => {
  const { post, request } = client(new Memory(new Local()));
  const { book } = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: null,
    value: {
      ...book,
      openings: [
        { name: "Карта", currency: "GEL", opening: 50000 },
        { name: "Дом", currency: "GEL", opening: -125 },
        { name: "Дом", currency: "USD", opening: 300 },
      ],
    },
  });
  const transfer = {
    key: id(),
    kind: "finance",
    private: true,
    wallet: "Карта",
    toWallet: "Дом",
    minor: -3500,
    currency: "GEL",
    date: "2026-01-31",
    body: "Перевод",
  };
  for (const invalid of [
    { currency: "USD" },
    { toWallet: "Карта" },
    { toWallet: "Банк" },
    { minor: 90 },
    { scheduled: true },
    { private: false },
  ])
    assert.equal(
      (await request("life/save", { ...transfer, ...invalid }, "owner")).status,
      400,
    );
  const row = await post("life/save", transfer);
  assert.equal((await post("life/save", transfer)).id, row.id);
  const report = await post("life/list", {
    section: "finance",
    filter: { wallet: "Дом" },
  });
  assert.equal(report.items.length, 1);
  assert.deepEqual(report.totals, []);
  assert.deepEqual(report.months, []);
  const balances = async () =>
    (await post("life/garage")).balances.map(
      (b: { balance: number }) => b.balance,
    );
  assert.deepEqual(await balances(), [46500, 3375, 300]);
  const edit = await post("life/save", {
    ...transfer,
    key: id(),
    revision: row.id,
    minor: -1500,
  });
  assert.deepEqual(await balances(), [48500, 1375, 300]);
  await post("life/delete", { id: edit.id });
  assert.deepEqual(await balances(), [50000, -125, 300]);
});
test("unpaid plans, free service, month ends and odometer reminders", async () => {
  const { post, request } = client(new Memory(new Local()));
  const car = await post("life/save", {
    key: id(),
    body: "Авто",
    kind: "car",
    private: true,
  });
  const base = {
    kind: "finance",
    body: "Проверка",
    date: "2028-01-31",
    private: true,
    currency: "GEL",
    wallet: "Карта",
  };
  const service = {
    ...base,
    key: id(),
    service: true,
    minor: 0,
    vehicle: car.id,
    folder: "Ремонт",
    intervalMonths: 1,
    intervalKm: 5000,
    mileage: 20000,
  };
  for (const invalid of [
    { service: false },
    { mileage: undefined },
    { vehicle: undefined },
    { scheduled: true },
    { minor: 1 },
  ])
    assert.equal(
      (await request("life/save", { ...service, ...invalid }, "owner")).status,
      400,
    );
  await post("life/save", service);
  const plan = { ...base, key: id(), minor: -1333, scheduled: true };
  const payment = await post("life/save", plan);
  const home = await post("life/list", { section: "home" });
  assert.equal(home.payments[0].id, payment.id);
  assert.equal(home.cars[0].maintenance[0].targetMileage, 25000);
  assert.equal(home.cars[0].maintenance[0].dueDate, "2028-02-29");
  assert.equal(home.cars[0].odometer, 20000);
  assert.deepEqual(home.balances, []);
  assert.deepEqual(
    (await post("life/list", { section: "finance" })).totals,
    [],
  );
  await post("life/save", {
    ...service,
    key: id(),
    minor: -10000,
    date: "2028-03-01",
    intervalKm: undefined,
    intervalMonths: undefined,
  });
  await post("life/save", {
    ...plan,
    key: id(),
    revision: payment.id,
    scheduled: false,
  });
  const report = await post("life/list", { section: "finance" });
  assert.deepEqual(report.payments, []);
  assert.deepEqual(report.cars[0].maintenance, []);
  assert.equal(report.totals[0].spent, 11333);
  assert.equal(report.balances[0].balance, -11333);
});
test("car expenses survive renaming, correct the odometer and block orphan links", async () => {
  const db = new Local(),
    m = new Memory(db),
    { post, request } = client(m);
  const vehicle = {
    kind: "car",
    key: id(),
    private: true,
    body: "Марс",
    mileage: 120000,
    year: 2020,
  };
  const car = await post("life/save", vehicle);
  const oil = {
    key: id(),
    kind: "finance",
    body: "Масло",
    folder: "ТО",
    wallet: "Карта",
    minor: -18000,
    currency: "GEL",
    private: true,
    vehicle: car.id,
    mileage: 125000,
    date: "2026-09-10",
  };
  const first = await post("life/save", oil);
  assert.equal((await post("life/save", oil)).id, first.id);
  const renamed = await post("life/save", {
    ...vehicle,
    key: id(),
    body: "Марс II",
    revision: car.id,
  });
  const info = await post("life/garage");
  assert.equal(info.cars[0].label, "Марс II");
  assert.equal(info.cars[0].history[0].spent, 18000);
  assert.equal(info.cars[0].odometer, 125000);
  const updated = await post("life/save", {
    ...oil,
    revision: first.id,
    key: id(),
    minor: -17998,
    mileage: 124000,
  });
  const page = await post("life/list", {
    section: "finance",
    filter: { vehicle: car.id, wallet: "Карта", month: "2026-09" },
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.totals[0].spent, 17998);
  assert.equal(page.cars[0].odometer, 124000);
  assert.equal(page.expenses[0].category, "ТО");
  assert.equal(
    (await request("life/delete", { id: renamed.id }, "owner")).status,
    423,
  );
  assert.equal(
    (await request("life/save", { ...oil, key: id(), vehicle: id() }, "owner"))
      .status,
    409,
  );
  assert.equal(
    (await request("life/save", { ...oil, key: id(), minor: 100 }, "owner"))
      .status,
    400,
  );
  const secret = randomBytes(32),
    restored = new Local();
  await restore(restored, await backup(db, secret), secret, db);
  assert.deepEqual(
    await client(new Memory(restored)).post("life/garage"),
    await post("life/garage"),
  );
  await post("life/delete", { id: updated.id });
  assert.equal((await post("life/garage")).cars[0].odometer, 120000);
  await post("life/delete", { id: renamed.id });
  assert.equal((await post("life/garage")).cars.length, 0);
});
test("finance totals include older pages and isolate months, accounts and currencies", async () => {
  const { post } = client(new Memory(new Local()));
  const item = {
    kind: "finance",
    private: true,
    body: "Тест",
    currency: "GEL",
    minor: -101,
    wallet: "Банк",
    date: "2026-01-01",
  };
  for (let i = 0; i < 81; i++) await post("life/save", { ...item, key: id() });
  await post("life/save", { ...item, key: id(), minor: 31000 });
  await post("life/save", { ...item, key: id(), currency: "USD", minor: 123 });
  await post("life/save", { ...item, key: id(), wallet: "Другой" });
  await post("life/save", { ...item, key: id(), date: "2026-02-01" });
  const filter = { month: "2026-01", wallet: "Банк" };
  const page = await post("life/list", { section: "finance", filter });
  assert.deepEqual(page.totals, [
    { currency: "GEL", income: 31000, spent: 8181, entries: 82 },
    { currency: "USD", income: 123, spent: 0, entries: 1 },
  ]);
  assert.equal(page.items.length, 80);
  const next = await post("life/list", {
    section: "finance",
    filter,
    before: page.next,
  });
  assert.equal(next.items.length, 3);
  assert.equal(
    new Set([...page.items, ...next.items].map((r) => r.id)).size,
    83,
  );
});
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
test("password login is same-origin, rate limited across requests and issues a revocable owner session", async () => {
  let now = Date.now();
  const salt = randomBytes(16);
  const password = randomBytes(16).toString("hex");
  const digest = pbkdf2Sync(password, salt, 100000, 32, "sha256").toString(
    "hex",
  );
  const m = new Memory(new Local(), {}, () => now);
  const credentials = {
    LIFE_PASSWORD_VERIFIER: "v1:" + salt.toString("hex") + ":" + digest,
  };
  const { request, post } = client(m, credentials);
  assert.equal(
    (await client(m).request("access/password", { password })).status,
    503,
  );
  assert.equal(
    (await request("access/password", { password }, "", "https://other.test"))
      .status,
    403,
  );
  const bad = await request("access/password", {
    password: "synthetic wrong password",
  });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get("set-cookie"), null);
  const accepted = await request("access/password", { password });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  const header = accepted.headers.get("set-cookie")!;
  assert.match(
    header,
    /^__Host-life=[a-f0-9]{64}; HttpOnly; Secure; SameSite=Strict/,
  );
  const cookie = header.split(";")[0];
  await post("life/list", {}, cookie);
  assert.equal((await request("access/code", {}, cookie)).status, 401);
  const burst = await Promise.all(
    Array.from({ length: 8 }, () =>
      request("access/password", { password: "synthetic wrong password" }),
    ),
  );
  assert.equal(burst.filter((response) => response.status === 401).length, 6);
  assert.equal(burst.filter((response) => response.status === 429).length, 2);
  assert.equal((await request("access/password", { password })).status, 429);
  now += 60000;
  assert.equal((await request("access/password", { password })).status, 200);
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
test("one concurrent multi-entry request keeps one plan and two ledger entries", async () => {
  let plans = 0;
  const memory = new Memory(new Local(), {
    planFinance: async () => {
      plans++;
      return [10, 20].map((amount) => ({
        amount,
        currency: "GEL",
        direction: "in" as const,
        account: null,
        category: null,
        note: "Проверка",
        date: null,
      }));
    },
  });
  const { post } = client(memory);
  const db = await post("life/garage");
  await post("life/book", {
    key: id(),
    version: db.bookVersion,
    value: { ...db.book, assistantAccess: true },
  });
  const command = {
    key: id(),
    thread: id(),
    query: "Добавь 10 лари и 20 лари",
  };
  const [first, second] = await Promise.all([
    post("life/talk", command),
    post("life/talk", command),
  ]);
  assert.equal(first.id, second.id);
  assert.equal(
    (await post("life/list", { section: "finance" })).items.length,
    2,
  );
  assert.equal(
    (
      await memory.rows(
        "SELECT id FROM messages WHERE json_extract(meta,'$.kind')='action-plan'",
      )
    ).length,
    1,
  );
  const before = plans;
  await post("life/talk", {
    ...command,
    key: id(),
    query: "Я оплатил 20 лари, не записывай",
  });
  assert.equal(plans, before);
  assert.equal(
    (await post("life/list", { section: "finance" })).items.length,
    2,
  );
});

test("switching finance access off filters historical amounts and the mixed action model input", async () => {
  let payload: Parameters<Dialogue>[0] | undefined;
  let mixed = 0;
  const memory = new Memory(
    new Local(),
    {
      respond: async (input) => {
        payload = input;
        return {
          answer: input.finances ? "Остаток 20.00 GEL" : "Разговор",
          ids: [],
        };
      },
      planActions: async () => {
        mixed++;
        return { finance: [], reminders: [] };
      },
    },
    () => Date.UTC(2026, 0, 13, 10),
  );
  const { post } = client(memory);
  const { book } = await post("life/garage");
  const value = {
    ...book,
    assistantAccess: true,
    openings: [{ name: "Пробный", currency: "GEL", opening: 2000 }],
  };
  const enabled = await post("life/book", { key: id(), version: null, value });
  const thread = id();
  const ask = (query: string) =>
    post("life/talk", { thread, query, key: id() });
  await ask("Покажи расходы за месяц");
  assert.ok(payload?.finances);
  await post("life/book", {
    key: id(),
    version: enabled.id,
    value: { ...value, assistantAccess: false },
  });
  await ask("Продолжим");
  assert.ok(!JSON.stringify(payload?.history).includes("20.00 GEL"));
  await ask("Добавь 10 лари и создай напоминание завтра в 18:00 забрать ключи");
  assert.equal(mixed, 0);
  assert.equal(
    (await post("life/list", { section: "finance" })).items.length,
    0,
  );
});

test("project memory holds the newest explicit fact, retains history and survives restoration", async () => {
  const db = new Local();
  let now = Date.UTC(2026, 0, 13, 10);
  const m = new Memory(db, {}, () => now);
  const { post } = client(m);
  async function say(query: string, thread = id()) {
    return post("life/talk", { thread, query, key: id() });
  }
  const atlas = id();
  await say("Проект «Атлас»: движок Unity.", atlas);
  now += 1000;
  await say("Проект «Нева»: движок Defold.");
  now += 1000;
  await say("Проект «Атлас»: перешли на Godot.", atlas);
  await say("Допустим, проект «Атлас» использует Unreal.");
  await say("Спасибо!");
  assert.equal(
    (await post("life/list", { section: "memory" })).items.length,
    3,
  );
  while (await m.work()) {}
  const safeKey = randomBytes(32);
  const restored = new Local();
  await restore(restored, await backup(db, safeKey), safeKey, new Local());
  const copy = new Memory(restored);
  const found = await copy.search({
    query: "Какой сейчас движок у проекта «Атлас»?",
    mode: "mixed",
  });
  assert.match(String(found.sources[0].body), /Godot/);
  assert.equal(found.sources[0].factStatus, "current");
  assert.ok(
    !found.sources.some(
      (row) =>
        String(row.body).includes("Defold") ||
        String(row.body).includes("Unreal"),
    ),
  );
  const past = await copy.search({
    query: "Какой движок проекта «Атлас» был раньше?",
    mode: "mixed",
  });
  assert.ok(
    past.sources.some(
      (row) =>
        row.factStatus === "historical" && String(row.body).includes("Unity"),
    ),
  );
  const neva = await copy.search({
    query: "Движок",
    filters: { project: "нева" },
  });
  assert.match(String(neva.sources[0].body), /Defold/);
  await say("База данных: SQLite.", atlas);
  now += 1000;
  await say("База данных: PostgreSQL.", atlas);
  while (await m.work()) {}
  const database = await m.search({
    query: "Какая база данных у проекта «Атлас»?",
    mode: "mixed",
  });
  assert.match(String(database.sources[0].body), /PostgreSQL/);
  assert.equal(database.sources[0].factStatus, "current");
});

test("an offline reply can be replaced on demand without saving the question again", async () => {
  const m = new Memory(new Local(), {
    respond: async () => {
      throw new Error("temporary");
    },
  });
  const { post } = client(m);
  const thread = id(),
    key = id(),
    query = "Сколько будет 8 плюс 4?";
  const command = { thread, key, query };
  const offline = await post("life/talk", command);
  assert.equal(
    (await post("life/versions", { id: offline.id }))[0].meta.retryable,
    true,
  );
  m.ai.respond = async () => ({ answer: "12", ids: [] });
  const online = await post("life/talk", { ...command, retry: true });
  const flow = (await post("life/list", { section: "chat", thread })).items;
  assert.equal(flow.length, 2);
  assert.equal(flow[0].id, online.id);
  assert.equal(flow[0].body, "12");
  assert.equal((await post("life/talk", command)).id, online.id);
});

test("a failed memory lookup leaves the dialogue usable", async () => {
  const m = new Memory(new Local(), {
    respond: async () => ({ answer: "Ответ на текущий вопрос", ids: [] }),
  });
  m.search = async () => {
    throw new Error("synthetic memory outage");
  };
  const { post } = client(m);
  const reply = await post("life/talk", {
    thread: id(),
    key: id(),
    query: "Расскажи о фильтрах фотографий",
  });
  assert.equal(
    (await post("life/versions", { id: reply.id }))[0].body,
    "Ответ на текущий вопрос",
  );
});

test("greetings skip memory and a project question is not sent to web search", async () => {
  const actualFetch = globalThis.fetch;
  const m = new Memory(
    new Local(),
    deepseek({
      DEEPSEEK_API_KEY: "mock",
      DEEPSEEK_MODEL: "mock",
      TAVILY_API_KEY: "mock",
    }),
  );
  const actualSearch = m.search.bind(m);
  let searches = 0;
  m.search = (input) => {
    searches++;
    return actualSearch(input);
  };
  const { post } = client(m);
  const ask = (query: string) =>
    post("life/talk", { thread: id(), key: id(), query });
  const urls: string[] = [];
  try {
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      assert.match(String(url), /api\.deepseek\.com/);
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer: "Ответ без поиска в интернете",
                ids: [],
                search: "публичная формулировка, которую предложила модель",
              }),
            },
          },
        ],
      });
    };
    await ask("გამარჯობა");
    assert.equal(searches, 0);
    await ask("Последние новости проекта «Атлас»?");
    assert.equal(searches, 1);
    assert.ok(urls.every((url) => url.includes("api.deepseek.com")));
  } finally {
    globalThis.fetch = actualFetch;
  }
});

test("web failure is retried with no model claim when the search never succeeded", async () => {
  const old = globalThis.fetch;
  let calls = 0;
  const provider = deepseek({
    DEEPSEEK_API_KEY: "mock",
    DEEPSEEK_MODEL: "mock",
    TAVILY_API_KEY: "mock",
  });
  try {
    globalThis.fetch = async (url) => {
      assert.match(String(url), /api\.tavily\.com/);
      calls++;
      return new Response("down", { status: 503 });
    };
    const result = await provider.respond!({
      query: "Последние новости",
      history: [],
      evidence: [],
      preferences: {},
      personal: false,
    });
    assert.equal(calls, 2);
    assert.match(result.answer, /временно недоступен/);
    assert.equal(result.retryable, true);
  } finally {
    globalThis.fetch = old;
  }
});

test("empty web results get a simpler query and links come only from returned sources", async () => {
  const original = globalThis.fetch;
  const queries: string[] = [];
  let summaries = 0;
  const ai = deepseek({
    DEEPSEEK_API_KEY: "mock",
    DEEPSEEK_MODEL: "mock",
    TAVILY_API_KEY: "mock",
  });
  try {
    globalThis.fetch = async (url, opts) => {
      if (String(url).includes("tavily")) {
        queries.push(JSON.parse(String(opts?.body)).query);
        return Response.json({
          results:
            queries.length === 1
              ? []
              : [
                  {
                    title: "Официальные данные",
                    url: "https://example.com/source",
                    content: "Проверяемый текст",
                  },
                ],
        });
      }
      if (++summaries === 1)
        return Response.json({
          choices: [{ message: { content: "incomplete summary" } }],
        });
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer: "Есть данные https://example.net/invented",
              }),
            },
          },
        ],
      });
    };
    const result = await ai.respond!({
      query: "Какой сейчас курс лари? Дай ссылки",
      preferences: {},
      history: [],
      evidence: [],
      personal: false,
    });
    assert.equal(queries.length, 2);
    assert.notEqual(queries[0], queries[1]);
    assert.equal(summaries, 2);
    assert.match(result.answer, /example\.com\/source/);
    assert.doesNotMatch(result.answer, /example\.net/);
  } finally {
    globalThis.fetch = original;
  }
});

test("a retryable model error recovers without executing web tools for an analytical question", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  const m = new Memory(
    new Local(),
    deepseek({ DEEPSEEK_API_KEY: "mock", DEEPSEEK_MODEL: "mock" }),
  );
  const { post } = client(m);
  try {
    globalThis.fetch = async (url) => {
      assert.match(String(url), /api\.deepseek\.com/);
      if (++calls === 1) return new Response(null, { status: 503 });
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                answer:
                  "Проверьте предположения, затем сравните альтернативы по одинаковым критериям.",
                ids: [],
              }),
            },
          },
        ],
      });
    };
    const response = await post("life/talk", {
      key: id(),
      thread: id(),
      query:
        "Объясни метод принятия решений при нескольких противоречащих целях.",
    });
    assert.equal(calls, 2);
    assert.match(
      (await post("life/versions", { id: response.id }))[0].body,
      /одинаковым критериям/,
    );
  } finally {
    globalThis.fetch = original;
  }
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
