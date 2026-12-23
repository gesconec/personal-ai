import { chromium } from "playwright-core";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { Local } from "../dist/local.js";
import { Memory } from "../dist/memory.js";
import { handle } from "../dist/worker.js";

const m = new Memory(new Local());
const secret = randomBytes(32).toString("hex");
const types = {
  "/sw.js": "text/javascript",
  "/manifest.webmanifest": "application/manifest+json",
  "/icon-180.png": "image/png",
  "/icon-192.png": "image/png",
  "/icon-512.png": "image/png",
  "/index.html": "text/html",
  "/app.js": "text/javascript",
  "/finance.js": "text/javascript",
  "/style.css": "text/css",
  "/mark.svg": "image/svg+xml",
  "/icons.svg": "image/svg+xml",
  "/dawn.svg": "image/svg+xml",
};
let disconnected = false;
const server = createServer(async (req, res) => {
  if (disconnected) {
    req.socket.destroy();
    return;
  }
  const name = req.url === "/" ? "/index.html" : req.url;
  if (name.startsWith("/v1/")) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const result = await handle(
      new Request(base + name, {
        method: "POST",
        headers: req.headers,
        body: Buffer.concat(chunks),
      }),
      secret,
      m,
    );
    res.writeHead(result.status, Object.fromEntries(result.headers));
    res.end(await result.text());
    return;
  }
  if (!Object.hasOwn(types, name)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[name] + "; charset=utf-8",
    ...headers,
  });
  res.end(readFileSync("dist/web" + name));
});
const headers = Object.fromEntries(
  readFileSync("dist/web/_headers", "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(": ")),
);
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({
  executablePath:
    process.env.BROWSER_PATH || (existsSync(edge) ? edge : undefined),
  headless: true,
  args: ["--disable-gpu"],
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = "http://127.0.0.1:" + server.address().port;
try {
  mkdirSync(".wrangler", { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1340, height: 900 },
  });
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400 && r.status() !== 401)
      errors.push([r.status(), new URL(r.url()).pathname]);
  });
  const one = (sel) => page.locator(sel).first();
  const click = (sel) => one(sel).click();
  const act = (name) => click('[data-act="' + name + '"]');
  const visible = (sel) => one(sel).waitFor();
  const snapshot = async (name) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: ".wrangler/" + name + ".png" });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  };
  await page.goto(base);
  await visible("#login");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const devtools = await page.context().newCDPSession(page);
  const manifest = await devtools.send("Page.getAppManifest");
  assert.equal(manifest.errors.length, 0, JSON.stringify(manifest.errors));
  assert.equal(JSON.parse(manifest.data).display, "standalone");
  for (const size of [180, 192, 512]) {
    assert.equal(
      await page.evaluate(async (size) => {
        const img = new Image();
        img.src = "/icon-" + size + ".png";
        await img.decode();
        return img.naturalWidth;
      }, size),
      size,
    );
  }
  await page.reload();
  await visible("#login");
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller));
  disconnected = true;
  await page.reload();
  await visible('h1:has-text("Life OS")');
  await visible('p:has-text("Нет соединения")');
  disconnected = false;
  await click('a[href="/"]');
  await visible("#login");
  assert.deepEqual(await page.evaluate(() => caches.keys()), []);
  await snapshot("login");
  const code = await (
    await handle(
      new Request(base + "/v1/access/code", {
        method: "POST",
        headers: { authorization: "Bearer " + secret },
      }),
      secret,
      m,
    )
  ).json();
  await one("[name=code]").fill(code.code);
  await click("#login button");
  await visible(".hero");
  await snapshot("home");
  await act("page:other");
  await act("page:car");
  await act("new:car");
  await one("#edit [name=body]").fill("Лира S");
  await one("[name=year]").fill("2017");
  await one("[name=mileage]").fill("121700");
  await click("#edit button");
  await visible(".vehicle");
  await click('[data-act^="cost:"]');
  await one("[name=amount]").fill("180,15");
  await one("#edit [name=folder]").selectOption("Замена масла");
  await one("#edit [name=wallet]").fill("Карта");
  await one("#edit [name=mileage]").fill("125000");
  await click("#edit button");
  await visible('.vehicle:has-text("180,15")');
  assert.match(await one(".reading").innerText(), /125\s000/);
  await snapshot("garage");
  await click('[data-act^="expenses:"]');
  await visible('.balance:has-text("180,15")');
  await visible('.balance .portions:has-text("Замена масла")');
  await act("clear");
  await page.waitForSelector(
    "#ledger [name=vehicle] option:checked[value='']",
    { state: "attached" },
  );
  await act("new:finance");
  await one("#edit [name=direction]").selectOption("in");
  await one("#edit [name=amount]").fill("1000.20");
  await one("#edit [name=body]").fill("Вознаграждение");
  await click("#edit button");
  await visible('.balance h2:has-text("820,05")');
  await click(".filters summary");
  await one("#ledger [name=wallet]").selectOption("Карта");
  await click("#ledger .primary");
  await visible('.balance h2:has-text("180,15")');
  await click(".balance summary");
  await snapshot("finance");
  await page.setViewportSize({ width: 375, height: 812 });
  await snapshot("phone-finance");
  await act("new:finance");
  await visible("#edit");
  await snapshot("phone-cost");
  await act("close");
  await act("clear");
  await visible('.balance h2:has-text("820,05")');
  await act("categories:out");
  await one("#category input").fill("Хобби");
  await click("#category .primary");
  await visible('#modal .rowwrap:has-text("Хобби")');
  await snapshot("phone-categories");
  await act("close");
  await click('.preset[title*="Хобби"]');
  assert.equal(await one("#edit [name=folder]").inputValue(), "Хобби");
  await one("#edit [name=amount]").fill("45");
  await click("#edit .primary");
  await visible('.balance h2:has-text("775,05")');
  await act("categories:out");
  page.once("dialog", (d) => d.accept());
  await click('#modal .rowwrap:has-text("Хобби") button');
  await page.waitForSelector('#modal .rowwrap:has-text("Хобби")', {
    state: "detached",
  });
  await act("close");
  await click('.portion:has-text("Хобби")');
  await visible('#operations:has-text("Хобби")');
  assert.equal(await page.locator("#results .record").count(), 1);
  await act("unslice");
  await visible('#operations:has-text("Операции")');
  await act("chart:in");
  await visible('.portion:has-text("1 000,20")');
  await act("chart:out");
  await click('.preset[title*="Продукты"]');
  await one("#edit [name=amount]").fill("98");
  await click("#edit .primary");
  await visible('.balance h2:has-text("677,05")');
  await act("wallets");
  await one("#wallet [name=name]").fill("Сбережения");
  await one("#wallet [name=opening]").fill("125,75");
  await click("#wallet .primary");
  await visible('#modal .rowwrap:has-text("Сбережения")');
  await act("close");
  await act("entry:transfer");
  await one("#edit [name=source]").selectOption("Наличные");
  await one("#edit [name=toWallet]").selectOption("Сбережения");
  await one("#edit [name=amount]").fill("100");
  await click("#edit .primary");
  await visible('.account:has-text("225,75")');
  await visible('.balance h2:has-text("677,05")');
  await act("entry:plan");
  await one("#edit [name=amount]").fill("25");
  await one("#edit [name=body]").fill("Интернет");
  await one("#edit [name=folder]").selectOption("Связь");
  await click("#edit .primary");
  await visible('.notices:has-text("Интернет")');
  await visible('.balance h2:has-text("677,05")');
  await click(".notices button");
  await click('[data-act^="paid:"]');
  await visible('.balance h2:has-text("652,05")');
  await page.waitForSelector(".notices", { state: "detached" });
  await one(".balance").evaluate((el) => el.scrollIntoView());
  await page.waitForSelector("#toast", { state: "hidden" });
  await snapshot("phone-ring");
  await page.setViewportSize({ width: 1340, height: 900 });
  await one(".balance").evaluate((el) => el.scrollIntoView());
  await snapshot("report");
  await act("page:other");
  await act("page:car");
  await click('[data-act^="service:"]');
  await one("#edit [name=folder]").selectOption("Замена масла");
  await one("#edit [name=mileage]").fill("125500");
  await one("#edit [name=intervalKm]").fill("10000");
  await one("#edit [name=intervalMonths]").fill("12");
  await click("#edit .primary");
  await visible('.vehicle .reminder:has-text("135 500")');
  await visible('.vehicle:has-text("180,15")');
  await act("page:home");
  await visible('.notices:has-text("Замена масла")');
  await visible(".hero");
  await act("new:note");
  await one("[name=body]").fill("Проверка Ёж-372 <b>текст</b>");
  await one("[name=private]").check();
  await click("#edit button");
  await visible(".record");
  await act("search");
  await one("#find input").fill("еж-372");
  await click("#find button");
  await click("#found .item");
  assert.match(await one(".paper").innerText(), /<b>текст<\/b>/);
  await click('[data-act^="edit:"]');
  await one("[name=body]").fill("Ёж-372 исправлено");
  await click("#edit button");
  await visible('.record:has-text("исправлено")');
  assert.equal((await m.search({ query: "Ёж-372" })).sources.length, 0);
  await act("page:settings");
  await one("[name=theme]").selectOption("dark");
  await one("[name=name]").fill("Искра");
  await click("#settings .primary");
  await visible("html[data-theme=dark]");
  await act("menus");
  await act("toggle:task");
  await visible('[data-act="toggle:task"][title="Показать"]');
  await act("close");
  await page.reload();
  await visible("html[data-theme=dark] .hero");
  assert.equal(await page.locator('aside [data-act="page:task"]').count(), 0);
  await act("page:other");
  await act("page:task");
  await visible('.heading:has-text("Задачи")');
  await act("page:chat");
  await visible('.heading:has-text("Искра")');
  await one("#talk textarea").fill("Где маяк?");
  await one("#talk textarea").press("Enter");
  await visible('.assistant:has-text("недоступен")');
  await act("page:history");
  await click(".record .item");
  await visible(".bubble.user");
  await one("#talk textarea").fill("!Город: Орёл");
  await one("#talk textarea").press("Enter");
  await visible('.bubble.user:has-text("Орёл")');
  await click('.bubble.user:has-text("Орёл") button');
  await click('[data-act^="process:"]');
  await visible('.fact:has-text("Указано явно")');
  await act("close");
  await page.setViewportSize({ width: 375, height: 812 });
  await snapshot("phone-chat");
  const swipe = async (start, end, dy = 0) =>
    page.evaluate(
      ({ start, end, dy }) => {
        const target = document.querySelector("main");
        const point = (x, y) =>
          new Touch({ identifier: 1, target, clientX: x, clientY: y });
        const first = point(start, 300),
          last = point(end, 300 + dy);
        target.dispatchEvent(
          new TouchEvent("touchstart", {
            bubbles: true,
            touches: [first],
            changedTouches: [first],
          }),
        );
        target.dispatchEvent(
          new TouchEvent("touchend", {
            bubbles: true,
            touches: [],
            changedTouches: [last],
          }),
        );
      },
      { start, end, dy },
    );
  await swipe(2, 130);
  await visible("aside.open");
  await swipe(373, 220);
  await page.waitForSelector("aside.open", { state: "hidden" });
  await swipe(2, 130);
  await visible("aside.open");
  await act("page:settings");
  await visible("#settings");
  await swipe(373, 220, 200);
  assert.equal(await page.locator("#settings").count(), 1);
  await swipe(373, 220);
  await visible(".bubble.user");
  await act("quick");
  await act("new:note");
  await one("#edit [name=body]").fill("Незавершённая запись");
  page.once("dialog", (dialog) => dialog.dismiss());
  await swipe(373, 220);
  assert.equal(await page.locator("#edit").count(), 1);
  page.once("dialog", (dialog) => dialog.accept());
  await swipe(373, 220);
  await page.waitForSelector("#edit", { state: "hidden" });
  await act("menu");
  await act("page:home");
  await visible(".hero");
  await snapshot("phone");
  await act("menu");
  await act("page:settings");
  await visible("#settings");
  await snapshot("phone-settings");
  await act("logout");
  await visible("#login");
  await page.reload();
  await visible("#login");
  assert.deepEqual(errors, []);
  console.log(
    "Edge web flow passed: categories, charts, accounts, transfers, payments, service reminders, login, notes, owner search, privacy, settings, chat, history, logout, desktop and mobile",
  );
} finally {
  await browser.close();
  server.close();
}
