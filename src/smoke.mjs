import { getPlatformProxy } from "wrangler";
import worker from "../.wrangler/check/worker.js";
import { readFileSync } from "node:fs";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import {
  answerText,
  chatHtml,
  googleSuggestions,
} from "../dist/chat-format.js";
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
  await db.exec(readFileSync("migrations/0005.sql", "utf8"));
  await db.exec(
    readFileSync("migrations/0006.sql", "utf8")
      .replaceAll("\n", " ")
      .replaceAll(";", ";\n"),
  );
  await db.exec(readFileSync("migrations/0007.sql", "utf8"));
  await db.exec(
    readFileSync("migrations/0009.sql", "utf8").replaceAll("\n", " "),
  );
  await db.exec(
    readFileSync("migrations/0008.sql", "utf8")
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
  const smokePassword = randomBytes(16).toString("hex");
  const smokeSalt = randomBytes(16);
  const smokeHash = pbkdf2Sync(smokePassword, smokeSalt, 100000, 32, "sha256");
  const loginEnv = {
    ...env,
    LIFE_PASSWORD_VERIFIER:
      "v1:" + smokeSalt.toString("hex") + ":" + smokeHash.toString("hex"),
  };
  const signIn = (password) =>
    worker.fetch(
      new Request("http://localhost/v1/access/password", {
        method: "POST",
        headers: {
          origin: "http://localhost",
          "content-type": "application/json",
        },
        body: JSON.stringify({ password }),
      }),
      loginEnv,
    );
  assert.equal((await signIn("incorrect synthetic password")).status, 401);
  const signedIn = await signIn(smokePassword);
  assert.equal(signedIn.status, 200);
  assert.match(signedIn.headers.get("set-cookie"), /^__Host-life=/u);
  const configured = {
    ...env,
    TAVILY_API_KEY: "synthetic-search-key",
    DEEPSEEK_MODEL: "deepseek-flash",
    DEEPSEEK_API_KEY: "synthetic-server-key",
    MODEL_SETTINGS_SECRET: randomBytes(32).toString("hex"),
  };
  const callModelWorker = async (route, body, authorized = true) => {
    const response = await worker.fetch(
      new Request("http://localhost/v1/life/" + route, {
        method: "POST",
        headers: authorized ? { authorization: "Bearer " + key } : {},
        body: JSON.stringify(body),
      }),
      configured,
    );
    return { status: response.status, payload: await response.json() };
  };
  const originalFetch = globalThis.fetch;
  const calledModels = [];
  const publicCalls = [];
  globalThis.fetch = async (url, init) => {
    const host = new URL(String(url)).hostname;
    const sent = JSON.parse(init.body);
    calledModels.push(host);
    assert.equal(init.redirect, "manual");
    if (host === "generativelanguage.googleapis.com") {
      const modelInput = JSON.parse(sent.contents[0].parts[0].text);
      const probe = modelInput.check === true;
      assert.equal(init.headers["x-goog-api-key"], "synthetic-gemini-key");
      if (
        sent.systemInstruction.parts[0].text.includes(
          "Classify only the current owner's message",
        )
      ) {
        assert.equal(sent.tools, undefined);
        assert.ok(
          Object.keys(modelInput).every((k) =>
            ["query", "localTime", "previous"].includes(k),
          ),
        );
        const intent = modelInput.query.includes("ჩანაწერი")
          ? { intent: "note", title: "ლურჯი ფანქარი" }
          : modelInput.query.includes("spare")
            ? { intent: "balance" }
            : { intent: "chat" };
        return Response.json({
          candidates: [
            { content: { parts: [{ text: JSON.stringify(intent) }] } },
          ],
        });
      }
      if (sent.tools) {
        publicCalls.push(modelInput);
        assert.match(
          modelInput.localTime,
          /^\d{4}-\d\d-\d\d \d\d:\d\d Asia\/Tbilisi$/u,
        );
        assert.match(sent.systemInstruction.parts[0].text, /USD\/GEL/u);
        assert.deepEqual(sent.tools, [{ googleSearch: {} }]);
        assert.deepEqual(
          Object.keys(modelInput),
          ["query", "previousQuestions", "localTime", "language"].filter(
            (name) => name === "query" || name in modelInput,
          ),
        );
        assert.equal(sent.generationConfig.responseMimeType, undefined);
        if (modelInput.query.includes("несовместимая"))
          return Response.json(
            {
              error: {
                message: "Google Search is not supported by this model",
              },
            },
            { status: 400 },
          );
        return Response.json({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: modelInput.query.startsWith("А завтра")
                      ? "🌦️ Завтра **+12 °C**.\n\nИсточники\n• example.test — https://vertexaisearch.cloud.google.com/grounding-api-redirect/long"
                      : "В новой версии Firefox обновили защиту от отслеживания.",
                  },
                ],
              },
              groundingMetadata: {
                webSearchQueries: ["Firefox release notes"],
                groundingChunks: [
                  { web: { uri: "https://example.test/unused" } },
                  {
                    web: {
                      uri: "https://example.test/notes",
                      title: "Примечания к выпуску",
                    },
                  },
                ],
                groundingSupports: [{ groundingChunkIndices: [1, 1, 8] }],
                searchEntryPoint: {
                  renderedContent:
                    '<a href="https://www.google.com/search?q=Firefox">Firefox</a>',
                },
              },
            },
          ],
        });
      }
      assert.equal(sent.generationConfig.responseMimeType, "application/json");
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify(
                    probe
                      ? { ok: true }
                      : {
                          answer: modelInput.lifeos
                            ? modelInput.lifeos.rows
                                .map((car) => `${car.model}, ${car.year}`)
                                .join("; ")
                            : "Ответ Gemini",
                          ids: [],
                        },
                  ),
                },
              ],
            },
          },
        ],
      });
    }
    if (host === "api.openai.com") {
      if (init.headers.authorization === "Bearer bad-synthetic-key")
        return new Response(null, { status: 401 });
      assert.equal(init.headers.authorization, "Bearer synthetic-openai-key");
      assert.equal(sent.store, false);
      assert.equal(sent.reasoning_effort, "none");
      return Response.json({
        choices: [{ message: { content: '{"ok":true}' } }],
      });
    }
    assert.equal(host, "api.deepseek.com");
    assert.equal(init.headers.authorization, "Bearer synthetic-deepseek-key");
    return Response.json({
      choices: [{ message: { content: '{"ok":true}' } }],
    });
  };
  try {
    assert.equal(
      (await callModelWorker("model", { action: "status" }, false)).status,
      401,
    );
    assert.equal(
      (await callModelWorker("model", { action: "status" })).payload.active
        .source,
      "server",
    );
    const { payload: gemini } = await callModelWorker("model", {
      action: "connect",
      provider: "gemini",
      key: "synthetic-gemini-key",
    });
    assert.equal(gemini.active.provider, "gemini");
    assert.doesNotMatch(JSON.stringify(gemini), /synthetic-gemini-key|sealed/);
    const saved = await db
      .prepare("SELECT profiles FROM assistant_model_settings WHERE id=1")
      .first();
    assert.doesNotMatch(saved.profiles, /synthetic-gemini-key/);
    const thread = crypto.randomUUID();
    const { payload: reply } = await callModelWorker("talk", {
      query: "Привет",
      key: crypto.randomUUID(),
      thread,
    });
    const { payload: versions } = await callModelWorker("versions", {
      id: reply.id,
    });
    assert.equal(versions[0].body, "Ответ Gemini");
    for (const [query, expected] of [
      [
        "Что изменилось в новой версии Firefox?",
        /обновили защиту от отслеживания\.$/u,
      ],
      ["Новости Firefox, дай ссылки", /example\.test\/notes/u],
      ["Какие новости про Firefox, несовместимая модель?", /Ответ Gemini/u],
    ]) {
      const { payload: answer } = await callModelWorker("talk", {
        query,
        key: crypto.randomUUID(),
        thread: crypto.randomUUID(),
      });
      const { payload: history } = await callModelWorker("versions", {
        id: answer.id,
      });
      assert.match(history[0].body, expected);
      assert.doesNotMatch(history[0].body, /example\.test\/unused/u);
    }
    const telegramSecret = randomBytes(24).toString("hex");
    const webhook = await worker.fetch(
      new Request("http://localhost/v1/telegram/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": telegramSecret },
        body: JSON.stringify({
          update_id: 42,
          message: {
            message_id: 42,
            from: { id: 4242, is_bot: false },
            chat: { id: 4242, type: "private" },
            text: "გამარჯობა",
          },
        }),
      }),
      {
        ...configured,
        TELEGRAM_OWNER_ID: "4242",
        TELEGRAM_WEBHOOK_SECRET: telegramSecret,
      },
    );
    const telegramReply = await webhook.json();
    assert.match(telegramReply.text, /Ответ Gemini/);
    assert.equal(telegramReply.parse_mode, "HTML");
    assert.equal(telegramReply.link_preview_options.is_disabled, true);
    const { payload: rejected } = await callModelWorker("model", {
      action: "connect",
      provider: "openai",
      key: "bad-synthetic-key",
    });
    assert.equal(rejected.error, "access");
    assert.equal(rejected.active.provider, "gemini");
    const { payload: openai } = await callModelWorker("model", {
      action: "connect",
      provider: "openai",
      key: "synthetic-openai-key",
    });
    assert.equal(openai.active.model, "gpt-6.1-terra");
    const { payload: deepseek } = await callModelWorker("model", {
      action: "connect",
      provider: "deepseek",
      key: "synthetic-deepseek-key",
    });
    assert.equal(deepseek.active.source, "saved");
    assert.equal(
      (
        await callModelWorker("model", {
          action: "connect",
          provider: "gemini",
        })
      ).payload.active.provider,
      "gemini",
    );
    assert.equal(
      (await callModelWorker("model", { action: "forget", provider: "gemini" }))
        .payload.error,
      "active",
    );
    assert.equal(
      (await callModelWorker("model", { action: "default" })).payload.active
        .source,
      "server",
    );
    assert.equal(
      (
        await callModelWorker("model", { action: "forget", provider: "gemini" })
      ).payload.providers.find((item) => item.provider === "gemini").savedModel,
      null,
    );
    assert.deepEqual(calledModels, [
      "generativelanguage.googleapis.com",
      "generativelanguage.googleapis.com",
      "generativelanguage.googleapis.com",
      "generativelanguage.googleapis.com",
      "generativelanguage.googleapis.com",
      "generativelanguage.googleapis.com",
      "generativelanguage.googleapis.com",
      "api.openai.com",
      "api.openai.com",
      "api.deepseek.com",
      "generativelanguage.googleapis.com",
    ]);
    await callModelWorker("model", {
      action: "connect",
      provider: "gemini",
      key: "synthetic-gemini-key",
    });
    const askThread = async (query, thread) => {
      const { payload } = await callModelWorker("talk", {
        query,
        key: crypto.randomUUID(),
        thread,
      });
      const { payload: history } = await callModelWorker("versions", {
        id: payload.id,
      });
      return history[0].body;
    };
    const weatherThread = crypto.randomUUID();
    for (const query of [
      "Погода в Тбилиси",
      "А завтра ?",
      "А в Батуми?",
      "Вечером?",
    ])
      assert.doesNotMatch(
        await askThread(query, weatherThread),
        /https?:|Источники/u,
      );
    assert.deepEqual(
      publicCalls.slice(-4).map((call) => call.previousQuestions),
      [
        undefined,
        ["Погода в Тбилиси"],
        ["Погода в Тбилиси", "А завтра ?"],
        ["Погода в Тбилиси", "А завтра ?", "А в Батуми?"],
      ],
    );
    await askThread("Какой курс доллара?", weatherThread);
    assert.equal(publicCalls.at(-1).previousQuestions, undefined);
    assert.match(publicCalls.at(-1).query, /USD\/GEL/u);
    await askThread("А евро?", weatherThread);
    assert.deepEqual(publicCalls.at(-1).previousQuestions, [
      "Какой курс доллара?",
    ]);
    await askThread("А за 200?", weatherThread);
    assert.deepEqual(publicCalls.at(-1).previousQuestions, [
      "Какой курс доллара?",
      "А евро?",
    ]);
    for (const [query, pattern] of [
      ["დოლარის კურსი", /USD\/GEL/u],
      ["EUR exchange rate", /EUR\/GEL/u],
      ["Курс доллара к рублю", /^Курс доллара к рублю$/u],
    ]) {
      await askThread(query, crypto.randomUUID());
      assert.match(publicCalls.at(-1).query, pattern);
      assert.equal(publicCalls.at(-1).previousQuestions, undefined);
    }
    for (const [message_id, text] of [
      [43, "Погода в Кутаиси"],
      [44, "А завтра ?"],
    ]) {
      const response = await worker.fetch(
        new Request("http://localhost/v1/telegram/webhook", {
          method: "POST",
          headers: { "X-Telegram-Bot-Api-Secret-Token": telegramSecret },
          body: JSON.stringify({
            update_id: message_id,
            message: {
              message_id,
              from: { id: 4242, is_bot: false },
              chat: { id: 4242, type: "private" },
              text,
            },
          }),
        }),
        {
          ...configured,
          TELEGRAM_OWNER_ID: "4242",
          TELEGRAM_WEBHOOK_SECRET: telegramSecret,
        },
      );
      const sent = await response.json();
      assert.equal(sent.parse_mode, "HTML");
      assert.doesNotMatch(sent.text, /https?:|Источники|\*\*/u);
      assert.equal(sent.reply_markup.inline_keyboard[0][0].text, "🔎 Firefox");
      if (message_id === 44) {
        assert.equal(sent.text, "🌦️ Завтра <b>+12 °C</b>.");
        assert.deepEqual(publicCalls.at(-1).previousQuestions, [
          "Погода в Кутаиси",
        ]);
      }
    }
    assert.deepEqual(
      googleSuggestions([
        { title: "bad", url: "https://google.com.bad.test/search" },
      ]),
      [],
    );
    assert.equal(
      answerText(
        "🌦️ **+15 °C** [1]\n\nИсточники\n• example.test — https://example.test/test",
      ),
      "🌦️ **+15 °C**",
    );
    const garageThread = crypto.randomUUID();
    const vehicle = {
      kind: "car",
      private: true,
      body: "Тестовый автомобиль",
      year: 2018,
    };
    const { payload: car } = await callModelWorker("save", {
      ...vehicle,
      key: crypto.randomUUID(),
    });
    const { payload: secondCar } = await callModelWorker("save", {
      ...vehicle,
      body: "Второй автомобиль",
      year: 2017,
      key: crypto.randomUUID(),
    });
    const callsBeforeGarage = calledModels.length;
    const currentCars = await askThread("Какая у меня машина?", garageThread);
    assert.match(currentCars, /Тестовый автомобиль, 2018/u);
    assert.match(currentCars, /Второй автомобиль, 2017/u);
    const { payload: updatedCar } = await callModelWorker("save", {
      ...vehicle,
      revision: car.id,
      year: 2022,
      key: crypto.randomUUID(),
    });
    assert.match(await askThread("Какого она года?", garageThread), /2022/u);
    assert.equal(calledModels.length, callsBeforeGarage);
    await askThread("Погода в Батуми", garageThread);
    assert.equal(publicCalls.at(-1).previousQuestions, undefined);
    const intentThread = crypto.randomUUID();
    const beforeRouting = publicCalls.length;
    assert.match(
      await askThread("How much do I have to spare?", intentThread),
      /Доступ ассистента/u,
    );
    assert.match(
      await askThread("ჩანაწერი გააკეთე ლურჯი ფანქარი", intentThread),
      /Подтверждаю/u,
    );
    assert.match(await askThread("ვადასტურებ", intentThread), /ლურჯი ფანქარი/u);
    assert.equal(publicCalls.length, beforeRouting);
    await callModelWorker("delete", { id: updatedCar.id });
    await callModelWorker("delete", { id: secondCar.id });
    assert.equal(
      chatHtml(
        "# Заголовок\n- **Жирный** и *курсив*\n\`\`\`js\n<bad>\n\`\`\`\n[Сайт](https://example.test/?a=1&b=2)".replaceAll(
          "\\`",
          "`",
        ),
      ),
      '<b>Заголовок</b>\n• <b>Жирный</b> и <i>курсив</i>\n<pre><code>&lt;bad&gt;</code></pre>\n<a href="https://example.test/?a=1&amp;b=2">Сайт</a>',
    );
    await callModelWorker("model", { action: "default" });
  } finally {
    globalThis.fetch = originalFetch;
  }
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
  const car = await call("life/save", {
    key: crypto.randomUUID(),
    private: true,
    kind: "car",
    body: "Синтетика",
    mileage: 1100,
  });
  const expense = await call("life/save", {
    key: crypto.randomUUID(),
    private: true,
    kind: "finance",
    body: "ТО",
    vehicle: car.id,
    mileage: 1400,
    currency: "GEL",
    minor: -1234,
  });
  const report = await call("life/list", {
    section: "finance",
    filter: { vehicle: car.id },
  });
  assert.equal(report.cars[0].odometer, 1400);
  assert.equal(report.totals[0].spent, 1234);
  await call("life/book", {
    key: crypto.randomUUID(),
    version: null,
    value: {
      ...report.book,
      openings: ["A", "B"].map((name) => ({
        name,
        currency: "GEL",
        opening: 1000,
      })),
    },
  });
  await call("life/save", {
    key: crypto.randomUUID(),
    private: true,
    kind: "finance",
    body: "Перевод",
    wallet: "A",
    toWallet: "B",
    currency: "GEL",
    minor: -100,
  });
  const free = await call("life/save", {
    key: crypto.randomUUID(),
    private: true,
    kind: "finance",
    body: "ТО",
    folder: "Ремонт",
    vehicle: car.id,
    service: true,
    minor: 0,
    currency: "GEL",
    date: "2026-01-31",
    intervalMonths: 1,
  });
  const after = await call("life/list", { section: "finance" });
  assert.deepEqual(
    after.balances.map((b) => b.balance),
    [900, 1100],
  );
  assert.equal(after.cars[0].maintenance[0].dueDate, "2026-02-28");
  assert.equal(after.totals[0].spent, 1234);
  const askFinances = async () => {
    const reply = await call("life/talk", {
      key: crypto.randomUUID(),
      thread: crypto.randomUUID(),
      query: "Какие расходы за всё время?",
    });
    return (await call("life/versions", { id: reply.id }))[0].body;
  };
  assert.match(await askFinances(), /Доступ ассистента/);
  await call("life/book", {
    key: crypto.randomUUID(),
    version: after.bookVersion,
    value: {
      ...after.book,
      assistantAccess: true,
      openings: [
        ...after.book.openings,
        { name: "BOG", currency: "GEL", opening: 10000 },
      ],
    },
  });
  assert.match(await askFinances(), /расходы 12\.34/);
  const botSecret = randomBytes(24).toString("hex");
  const fromTelegram = async (text = "добавь 15 лари в бог", messageId = 500) =>
    (
      await worker.fetch(
        new Request("http://localhost/v1/telegram/webhook", {
          method: "POST",
          headers: { "X-Telegram-Bot-Api-Secret-Token": botSecret },
          body: JSON.stringify({
            update_id: messageId,
            message: {
              message_id: messageId,
              from: { id: 4242, is_bot: false },
              chat: { id: 4242, type: "private" },
              text,
            },
          }),
        }),
        {
          ...env,
          TELEGRAM_OWNER_ID: "4242",
          TELEGRAM_WEBHOOK_SECRET: botSecret,
        },
      )
    ).json();
  assert.match((await fromTelegram()).text, /115\.00 GEL/u);
  assert.deepEqual(await fromTelegram(), { ok: true });
  const balanceReply = await fromTelegram("сколько на счету", 501);
  assert.match(balanceReply.text, /BOG · <b>115\.00 GEL<\/b>/u);
  assert.match(balanceReply.text, /Итого · <b>135\.00 GEL<\/b>/u);
  const onSite = await call("life/list", {
    section: "finance",
    filter: { wallet: "BOG" },
  });
  assert.equal(onSite.items.length, 1);
  assert.equal(onSite.items[0].meta.minor, 1500);
  assert.equal(onSite.balances.find((b) => b.name === "BOG").balance, 11500);
  assert.match(
    (await fromTelegram("Сколько на BOG?", 502)).text,
    /115\.00 GEL/u,
  );
  assert.match(
    (await fromTelegram("А если потрачу 13?", 503)).text,
    /102\.00 GEL/u,
  );
  assert.match(
    (await fromTelegram("Ладно, запиши расход", 504)).text,
    /Подтверждаю/u,
  );
  assert.match((await fromTelegram("Нет, сумма 12", 505)).text, /12\.00 GEL/u);
  assert.match((await fromTelegram("Подтверждаю", 506)).text, /103\.00 GEL/u);
  assert.deepEqual(await fromTelegram("Подтверждаю", 506), { ok: true });
  assert.match(
    (await fromTelegram("Отмени последний расход", 507)).text,
    /12\.00 GEL/u,
  );
  assert.match((await fromTelegram("Подтверждаю", 508)).text, /отменено/u);
  assert.match((await fromTelegram("Журнал действий", 509)).text, /Отменено/u);
  assert.equal(
    (await call("life/garage", {})).balances.find((b) => b.name === "BOG")
      .balance,
    11500,
  );
  const serviceText =
    "Поменял масло в Синтетика за 25 лари с BOG, пробег 1500 км, через 5000 км";
  assert.match((await fromTelegram(serviceText, 510)).text, /6500 км/u);
  assert.match((await fromTelegram("Подтверждаю", 511)).text, /90\.00 GEL/u);
  assert.deepEqual(await fromTelegram("Подтверждаю", 511), { ok: true });
  const linked = await call("life/list", {
    section: "finance",
    filter: { vehicle: car.id, wallet: "BOG" },
  });
  assert.equal(linked.items.length, 1);
  assert.equal(linked.items[0].meta.minor, -2500);
  assert.ok(
    linked.cars[0].maintenance.some(
      (r) => r.targetMileage === 6500 && r.id === linked.items[0].id,
    ),
  );
  assert.match(
    (await fromTelegram("Отмени последний расход", 512)).text,
    /Замена масла/u,
  );
  assert.match((await fromTelegram("Подтверждаю", 513)).text, /отменено/u);
  const reverted = await call("life/garage", {});
  assert.equal(reverted.balances.find((b) => b.name === "BOG").balance, 11500);
  assert.equal(reverted.cars[0].maintenance.length, 1);
  assert.equal(reverted.cars[0].odometer, 1400);
  const analysis = await call("life/analytics", {
    wallet: "BOG",
    zone: "Asia/Tbilisi",
  });
  assert.equal(analysis.reports[0].balance, 11500);
  const daily = (await fromTelegram("Мой дневной бюджет на BOG?", 514)).text;
  assert.ok(
    daily.includes((analysis.reports[0].daily / 100).toFixed(2) + " GEL"),
  );
  assert.match(
    (await fromTelegram("Финансовый прогноз на BOG", 515)).text,
    /115\.00 GEL/u,
  );
  assert.equal(
    (await call("life/garage", {})).balances.find((b) => b.name === "BOG")
      .balance,
    11500,
  );
  assert.match((await fromTelegram("Сколько мне лет?", 516)).text, /Уточните/u);
  assert.match(
    (await fromTelegram("Я родился 15.05.1995", 517)).text,
    /Запомнил/u,
  );
  const birthday = await call("life/talk", {
    thread: crypto.randomUUID(),
    key: crypto.randomUUID(),
    query: "Когда я родился?",
  });
  const [savedBirth] = await call("life/versions", { id: birthday.id });
  assert.match(savedBirth.body, /15\.05\.1995/u);
  assert.equal(savedBirth.meta.protectedLife, true);
  assert.match(
    (await fromTelegram("Сколько мне лет ?", 518)).text,
    /Вам \d+ (?:год|года|лет)/u,
  );
  await call("life/delete", { id: onSite.items[0].id });
  const added = await call("life/talk", {
    key: crypto.randomUUID(),
    thread: crypto.randomUUID(),
    query: "Добавь 10 лари на A",
  });
  const addedBody = (await call("life/versions", { id: added.id }))[0].body;
  assert.match(addedBody, /\+10\.00 GEL/);
  assert.match(addedBody, /на A/);
  const addedEntry = await db
    .prepare(
      "SELECT id FROM messages WHERE json_extract(meta,'$.kind')='finance' AND json_extract(meta,'$.wallet')='A' AND json_extract(meta,'$.minor')=1000 ORDER BY rowid DESC LIMIT 1",
    )
    .first();
  assert.ok(addedEntry);
  await call("life/delete", { id: addedEntry.id });
  await call("life/delete", { id: free.id });
  await call("life/delete", { id: expense.id });
  await call("life/delete", { id: car.id });
  assert.equal((await call("life/garage", {})).cars.length, 0);
  const image =
    "data:image/png;base64," +
    readFileSync("web/icon-512.png").toString("base64");
  const card = {
    kind: "card",
    body: "Клуб",
    private: true,
    folder: "Семья",
    category: "Досуг",
  };
  const first = await call("life/save", {
    ...card,
    image,
    key: crypto.randomUUID(),
  });
  const second = await call("life/save", {
    ...card,
    revision: first.id,
    key: crypto.randomUUID(),
  });
  assert.equal((await call("life/photo", { id: second.id })).image, image);
  await call("life/choice", {
    section: "note",
    field: "category",
    name: "Планы",
    key: crypto.randomUUID(),
  });
  assert.equal((await call("life/choices", {})).length, 3);
  await call("life/delete", { id: second.id });
  assert.equal(
    (await db.prepare("SELECT COUNT(*) AS n FROM card_images").first()).n,
    0,
  );
  const planned = await call("life/talk", {
    key: crypto.randomUUID(),
    thread: crypto.randomUUID(),
    query: "Напомни завтра в 18:00 забрать тестовый заказ",
    zone: "Asia/Tbilisi",
  });
  assert.match(
    (await call("life/versions", { id: planned.id }))[0].body,
    /Напомню/,
  );
  const home = await call("life/list", { section: "home" });
  assert.equal(home.notifications[0].kind, "reminder");
  assert.match(home.notifications[0].title, /тестовый заказ/);
  await db
    .prepare(
      "UPDATE messages SET meta=json_set(meta,'$.reminderDue',?) WHERE id=?",
    )
    .bind(Date.now() - 1000, home.notifications[0].id)
    .run();
  const network = globalThis.fetch;
  let delivered = 0;
  try {
    globalThis.fetch = async (_url, request) => {
      // workerd rejects redirect:"error" without the fetch_redirect_error
      // compatibility flag, failing every delivery before the request is sent.
      assert.ok(
        request.redirect === undefined ||
          request.redirect === "follow" ||
          request.redirect === "manual",
        "fetch redirect must be follow/manual (error needs a compatibility flag)",
      );
      const message = JSON.parse(request.body);
      assert.equal(message.chat_id, "4242");
      assert.match(message.text, /тестовый заказ/);
      delivered++;
      return Response.json({ ok: true });
    };
    const telegramEnv = {
      ...env,
      TELEGRAM_OWNER_ID: "4242",
      TELEGRAM_BOT_TOKEN: "local-testing-only",
    };
    await worker.scheduled({ cron: "*/5 * * * *" }, telegramEnv);
    await worker.scheduled({ cron: "*/5 * * * *" }, telegramEnv);
  } finally {
    globalThis.fetch = network;
  }
  assert.equal(delivered, 1);
  assert.equal((await call("life/notifications", {}))[0].status, "sent");
  const soonStart = Date.now();
  const soon = await call("life/talk", {
    key: crypto.randomUUID(),
    thread: crypto.randomUUID(),
    query: "Напомни через 15 секунд проверить тестовый таймер",
    zone: "Asia/Tbilisi",
  });
  const soonEnd = Date.now();
  assert.match(
    (await call("life/versions", { id: soon.id }))[0].body,
    /Напомню/,
  );
  const timer = (
    await call("life/list", { section: "home" })
  ).notifications.find((n) => /тестовый таймер/.test(n.title));
  // Due times are stored at whole-second granularity, so the target may round
  // down by up to a second relative to the millisecond clock.
  assert.ok(timer.due >= soonStart + 14000 && timer.due <= soonEnd + 15000);
  console.log("Local Worker D1 smoke passed");
} finally {
  await mf.dispose();
}
