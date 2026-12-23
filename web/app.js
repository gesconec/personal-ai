import { financeCharts, badge } from "./finance.js";
const $ = (sel) => document.querySelector(sel);
const root = $("#root"),
  modal = $("#modal");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const id = () => crypto.randomUUID();
const icons = (name) =>
  '<svg aria-hidden="true"><use href="/icons.svg#' + name + '"></use></svg>';
const btn = (action, text, icon = "", cl = "", hint = "") =>
  '<button type="button" data-act="' +
  esc(action) +
  '" class="' +
  cl +
  '" ' +
  (hint ? 'title="' + esc(hint) + '" aria-label="' + esc(hint) + '"' : "") +
  ">" +
  (icon ? icons(icon) : "") +
  text +
  "</button>";
const icon = (action, name, hint) => btn(action, "", name, "icon", hint);
let installPrompt;
const standalone = () =>
  matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const installButton = () =>
  standalone() ? "" : btn("install", "Установить Life OS", "download", "link");
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  document.querySelectorAll('[data-act="install"]').forEach((b) => b.remove());
  notify("Life OS установлен");
});
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js")
    .catch(() => notify("Не удалось подключить экран без сети"));
async function install() {
  if (installPrompt) {
    const event = installPrompt;
    installPrompt = null;
    await event.prompt();
    return;
  }
  popup(
    "Установка Life OS",
    '<div class="stack"><p><b>iPhone и iPad</b><br>Откройте сайт в Safari. Нажмите «Поделиться» → «На экран Домой». Включите «Открывать как веб-приложение», если такой переключатель есть.</p><p><b>Android</b><br>В меню браузера выберите «Установить приложение» или «Добавить на главный экран».</p><p><b>Компьютер</b><br>Нажмите значок установки в адресной строке или найдите установку сайта как приложения в меню браузера.</p><small>Для работы с записями нужен интернет. При первом запуске может понадобиться новый код входа.</small></div>',
  );
}
const sections = {
  home: ["Главная", "house"],
  chat: ["Ассистент", "sparkles"],
  note: [
    "Блокнот",
    "notebook-pen",
    "Создать заметку",
    "Здесь будут ваши мысли и идеи.",
  ],
  memory: [
    "Память",
    "brain",
    "Добавить в память",
    "Сохраните то, что важно помнить.",
  ],
  history: ["Диалоги", "message-circle"],
  task: [
    "Задачи",
    "circle-check",
    "Добавить задачу",
    "Запишите, что хотите сделать.",
  ],
  event: [
    "Календарь",
    "calendar-days",
    "Создать событие",
    "Здесь появятся ваши встречи.",
  ],
  inbox: [
    "Входящие",
    "inbox",
    "Записать мысль",
    "Для всего, что хочется разобрать позже.",
  ],
  finance: [
    "Финансы",
    "wallet",
    "Добавить операцию",
    "Внесите первый доход или расход.",
  ],
  car: ["Гараж", "car-front", "Добавить автомобиль", "Машины и их пробег."],
  person: ["Люди", "users", "Добавить человека", "Контакты и важные даты."],
  goal: ["Цели", "goal", "Добавить цель", "Отмечайте путь к своей цели."],
  document: [
    "Документы",
    "file-text",
    "Добавить описание",
    "Названия документов и сроки действия.",
  ],
  card: [
    "Карты",
    "credit-card",
    "Добавить карту",
    "Только карты лояльности и скидок.",
  ],
  timeline: ["Хронология", "clock-3"],
  other: ["Остальные", "grid-2x2"],
  settings: ["Настройки", "settings"],
};
let accounts = {},
  selection = {};
const keys = Object.keys(sections).slice(0, -2);
const types = keys.filter((k) => sections[k][2]);
const defaults = () => ({
  theme: "auto",
  language: "Русский",
  name: "Лира",
  style: "Отвечай кратко и дружелюбно.",
  zone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  start: "home",
  order: keys,
  hidden: keys.slice(8),
  widgets: ["task", "event", "note", "memory"],
  wide: [],
});
let pref = defaults(),
  version = null,
  rows = [],
  next = null,
  page = "home",
  thread = id(),
  timer,
  pending = false,
  draftKey = null;
const brand = '<div class="brand"><img src="/mark.svg" alt="">Life OS</div>';
const theme = () =>
  (document.documentElement.dataset.theme =
    pref.theme === "auto"
      ? matchMedia("(prefers-color-scheme:dark)").matches
        ? "dark"
        : "light"
      : pref.theme);
matchMedia("(prefers-color-scheme:dark)").addEventListener("change", theme);
theme();
function notify(text) {
  clearTimeout(timer);
  $("#toast").textContent = text;
  timer = setTimeout(() => ($("#toast").textContent = ""), 4000);
}
function error(e) {
  const area = modal.open
    ? modal.querySelector(".err")
    : root.querySelector(".err");
  if (area) area.textContent = e.message;
  else notify(e.message);
}
async function api(path, body = {}) {
  const response = await fetch(
    "/v1/" + (path.includes("/") ? path : "life/" + path),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (response.status === 401) {
    login();
    throw Error(
      path === "access/login"
        ? "Код недействителен или устарел."
        : "Войдите снова.",
    );
  }
  if (!response.ok)
    throw Error(
      {
        400: "Проверьте заполненные поля.",
        409: "Запись уже изменилась. Обновите страницу.",
        423: "В истории машины есть расходы или обслуживание. Можно отметить её как прежнюю.",
        422: "Похоже, текст содержит секрет. Уберите его из сообщения.",
      }[response.status] || "Не удалось выполнить запрос. Попробуйте ещё раз.",
    );
  return response.json();
}
function login() {
  backStack.length = 0;
  accounts = {};
  selection = {};
  modal.close();
  modal.replaceChildren();
  extra = [];
  draftKey = null;
  rows = [];
  pref = defaults();
  thread = id();
  version = null;
  next = null;
  theme();
  root.innerHTML =
    '<div class="login"><div class="loginbox"><div class="land"><div><h1>Life OS</h1><p>Мысли, планы и воспоминания в одном месте.</p></div></div><section class="entry">' +
    brand +
    '<div><h2>Вход в Life OS</h2><p>Введите одноразовый код с вашего компьютера. Он действует 5 минут.</p></div><form id="login"><label>Код входа<input name="code" inputmode="text" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="24" required placeholder="Введите код"></label><div class="err" role="alert"></div><button class="primary">Войти ' +
    icons("arrow-right") +
    "</button></form><details><summary>Где получить код?</summary><p>На основном компьютере откройте файл <b>tools\\open-life.cmd</b> в папке personal-ai-codex. Введите показанный код на устройстве, с которого хотите войти.</p></details></section></div></div>";
  $(".entry").insertAdjacentHTML("beforeend", installButton());
}
async function load(more = false, section = page) {
  const data = await api("list", {
    section: keys.includes(section) ? section : undefined,
    filter: section === "finance" ? selection : undefined,
    thread: section === "chat" ? thread : undefined,
    before: more && next ? next : undefined,
  });
  rows = more ? [...rows, ...data.items] : data.items;
  if (data.cars) accounts = data;
  next = data.next;
  if (!more) {
    pref = data.settings || defaults();
    version = data.version;
    theme();
  }
}
async function boot() {
  try {
    page = "home";
    await load();
    if (pref.start !== "home") await load(false, pref.start);
    page = pref.start;
    render();
  } catch (e) {
    if (!$("#login")) {
      root.innerHTML =
        '<div class="loading">Сервис недоступен. ' +
        btn("reload", "Повторить", "rotate-ccw", "link") +
        "</div>";
    }
  }
}
const nav = (k) =>
  btn("page:" + k, sections[k][0], sections[k][1], page === k ? "active" : "");
const date = (
  iso,
  options = { day: "numeric", month: "short", year: "numeric" },
) =>
  new Intl.DateTimeFormat("ru", { ...options, timeZone: pref.zone }).format(
    new Date(iso),
  );
const symbol = (k) =>
  '<span class="symbol ' +
  k +
  '">' +
  icons(sections[k]?.[1] || "message-circle") +
  "</span>";
const title = (r) => r.body.split("\n")[0];
const money = (v, c) =>
  new Intl.NumberFormat("ru", {
    style: "currency",
    currency: c,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(v / 100);
function describe(r) {
  const m = r.meta;
  return [
    m.folder !== title(r) && m.folder,
    m.scheduled && "Плановый платёж",
    m.service && (m.minor ? "Обслуживание" : "Обслуживание без оплаты"),
    m.intervalMonths && "Каждые " + m.intervalMonths + " мес.",
    m.intervalKm && "Каждые " + m.intervalKm + " км",
    m.toWallet ? m.wallet + " → " + m.toWallet : m.wallet,
    m.vehicle && accounts.cars?.find((c) => c.vehicle === m.vehicle)?.label,
    m.year,
    m.plate,
    m.former ? "Прежний автомобиль" : "",
    m.date &&
      m.date.split("-").reverse().join(".") + (m.time ? " · " + m.time : ""),
    m.mileage != null &&
      m.mileage + (m.kind === "car" ? " км при вводе" : " км"),
    m.progress != null && m.progress + "%",
    m.pinned && "Закреплено",
    m.kind === "user"
      ? "Из диалога"
      : m.kind === "assistant"
        ? "Ответ ассистента"
        : "",
    r.private ? "Вне поиска ИИ" : "",
    !r.active ? "Предыдущая версия" : "",
    !m.date && date(r.created),
  ]
    .filter(Boolean)
    .join(" · ");
}
function record(r) {
  const k = r.meta.kind,
    m = r.meta;
  return (
    '<div class="record ' +
    (m.done ? "done" : "") +
    '">' +
    (k === "task"
      ? btn(
          "tick:" + r.id,
          "",
          m.done ? "circle-check" : "circle",
          "tick",
          "Изменить статус",
        )
      : symbol(k)) +
    '<button class="item" data-act="view:' +
    r.id +
    '"><b>' +
    esc(title(r)) +
    '</b><span class="soft">' +
    esc(describe(r)) +
    "</span></button>" +
    (m.minor
      ? '<span class="price ' +
        (m.minor > 0 ? "credit" : "") +
        '">' +
        (m.toWallet ? "↔ " : "") +
        esc(money(m.toWallet ? Math.abs(m.minor) : m.minor, m.currency)) +
        "</span>"
      : "") +
    "</div>"
  );
}
function items(k) {
  const data = rows.filter(
    (r) =>
      r.meta.kind === k ||
      (k === "memory" && r.meta.kind === "user" && !r.private),
  );
  if (k === "task" || k === "event")
    data.sort(
      (a, b) =>
        Number(!!a.meta.done) - Number(!!b.meta.done) ||
        (a.meta.date || "9999").localeCompare(b.meta.date || "9999"),
    );
  return data.sort((a, b) => Number(!!b.meta.pinned) - Number(!!a.meta.pinned));
}
const more = () =>
  next ? btn("more", "Загрузить ещё", "arrow-down", "link") : "";
function empty(k) {
  return (
    '<div class="blank">' +
    sections[k][3] +
    btn("new:" + k, sections[k][2], "plus", "link") +
    "</div>"
  );
}
function home() {
  const today = new Date(),
    hour = Number(date(today, { hour: "2-digit", hourCycle: "h23" }));
  const greeting =
    hour < 5
      ? "Доброй ночи"
      : hour < 12
        ? "Доброе утро"
        : hour < 18
          ? "Добрый день"
          : "Добрый вечер";
  return (
    '<section class="hero"><p>' +
    date(today, { weekday: "long", day: "numeric", month: "long" }).replace(
      /^./,
      (c) => c.toUpperCase(),
    ) +
    "</p><h1>" +
    greeting +
    "</h1>" +
    btn("page:chat", "Спросить ассистента", "sparkles") +
    "</section>" +
    reminders(true) +
    '<div class="between section"><h2>Мой день</h2>' +
    btn("widgets", "Настроить", "sliders-horizontal", "link") +
    '</div><div class="grid">' +
    pref.widgets
      .map((k) => {
        const arr = items(k)
          .filter(
            (r) =>
              !r.meta.archived &&
              !r.meta.done &&
              (k !== "event" || r.meta.date >= localDay()),
          )
          .slice(0, 3);
        return (
          '<section class="card ' +
          (pref.wide.includes(k) ? "wide" : "") +
          '"><div class="between">' +
          btn("page:" + k, symbol(k) + sections[k][0]) +
          icon("new:" + k, "plus", sections[k][2]) +
          "</div>" +
          (arr.length ? arr.map(record).join("") : empty(k)) +
          "</section>"
        );
      })
      .join("") +
    "</div>" +
    more()
  );
}
function localDay() {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: pref.zone,
  }).format(new Date());
  return parts;
}
function heading(name, actions = "") {
  return (
    '<div class="heading"><h1>' +
    esc(name) +
    '</h1><div class="flex">' +
    actions +
    "</div></div>"
  );
}
const filter = () =>
  '<div class="toolbar flex"><input id="filter" type="search" aria-label="Фильтр" placeholder="Найти в разделе"></div>';
function cards(list) {
  return (
    '<section class="card" id="results">' +
    (list.length
      ? list.map(record).join("")
      : '<p class="soft">Записей пока нет</p>') +
    "</section>" +
    more()
  );
}
function carOptions(selected) {
  return options(
    [["", "Нет"], ...(accounts.cars || []).map((c) => [c.vehicle, c.label])],
    selected,
  );
}
let chartFlow = "out";
function maintenanceLines(car) {
  return car.maintenance
    .map((s) => {
      const km =
        s.targetMileage == null ? null : s.targetMileage - car.odometer;
      const due =
        (s.dueDate && s.dueDate <= localDay()) || (km != null && km <= 0);
      const parts = [
        s.dueDate?.split("-").reverse().join("."),
        km != null
          ? s.targetMileage.toLocaleString("ru") +
            " км" +
            (km > 0 ? " (ещё " + km.toLocaleString("ru") + ")" : "")
          : "",
      ].filter(Boolean);
      return btn(
        "source:" + s.id,
        "<b>" +
          esc(s.category) +
          "</b><span>" +
          (due ? "Пора пройти ТО · " : "Следующее ТО · ") +
          esc(parts.join(" или ")) +
          "</span>",
        "",
        "reminder" + (due ? " debit" : ""),
      );
    })
    .join("");
}
function reminders(homePage = false) {
  const service = homePage
    ? (accounts.cars || [])
        .filter((c) => !c.former && c.maintenance.length)
        .map((c) => "<h3>" + esc(c.label) + "</h3>" + maintenanceLines(c))
        .join("")
    : "";
  const payments = (accounts.payments || [])
    .map((p) =>
      btn(
        "source:" + p.id,
        "<b>" +
          esc(p.label) +
          " · " +
          esc(money(-p.minor, p.currency)) +
          "</b><span>" +
          (p.date < localDay()
            ? "Просрочено"
            : p.date === localDay()
              ? "Сегодня"
              : "К оплате") +
          " · " +
          p.date.split("-").reverse().join(".") +
          "</span>",
        "",
        "reminder" + (p.date <= localDay() ? " debit" : ""),
      ),
    )
    .join("");
  return service || payments
    ? '<section class="card section notices"><h2>Напоминания</h2>' +
        payments +
        service +
        "</section>"
    : "";
}
function finances(list) {
  const { cars, wallets, balances } = accounts;
  const filters =
    '<details class="filters" ' +
    (selection.month || selection.wallet || selection.vehicle ? "open" : "") +
    '><summary>Период, счёт и автомобиль</summary><form id="ledger" class="ledger">' +
    field("Месяц", "month", selection.month, "month") +
    '<label>Счёт<select name="wallet">' +
    options(
      [["", "Все счета"], ...wallets.map((w) => [w, w])],
      selection.wallet,
    ) +
    "</select></label>" +
    '<label>Автомобиль<select name="vehicle">' +
    options(
      [["", "Все операции"], ...cars.map((c) => [c.vehicle, c.label])],
      selection.vehicle,
    ) +
    '</select></label><button class="primary">Показать</button>' +
    btn("clear", "Сбросить", "", "link") +
    "</form></details>";
  const summary = financeCharts({
    accounts,
    selection,
    flow: chartFlow,
    day: localDay(),
    esc,
    money,
    btn,
  });
  const actions =
    '<div class="flex wrap finance-actions">' +
    btn("categories:out", "Категории", "grid-2x2") +
    btn("wallets", "Счета", "wallet") +
    btn("entry:transfer", "Перевод", "arrow-right") +
    btn("entry:plan", "Платёж", "calendar-plus") +
    "</div>";
  const strip = balances.length
    ? '<div class="accountstrip">' +
      balances
        .map((b, i) =>
          btn(
            "balance:" + i,
            "<small>" +
              esc(b.name) +
              " · остаток</small><b>" +
              esc(money(b.balance, b.currency)) +
              "</b>",
            "",
            "account",
          ),
        )
        .join("") +
      "</div>"
    : "";
  return (
    heading("Финансы", btn("new:finance", "Операция", "plus", "primary")) +
    actions +
    strip +
    filters +
    (selection.vehicle
      ? btn("page:car", "В гараж", "arrow-left", "link")
      : "") +
    '<div class="charts">' +
    summary +
    "</div>" +
    reminders() +
    '<div class="between section" id="operations"><h2>' +
    (selection.category
      ? esc(selection.category)
      : selection.vehicle
        ? "Расходы и обслуживание"
        : "Операции") +
    "</h2>" +
    (selection.category ? btn("unslice", "Все операции", "x", "link") : "") +
    "</div>" +
    (list.length
      ? cards(list)
      : '<div class="card">' +
        (Object.keys(selection).length
          ? "Нет операций по этому фильтру."
          : empty("finance")) +
        "</div>")
  );
}
function categories(flow) {
  const labels = accounts.book[flow];
  const tab = (code, title) =>
    btn(
      "categories:" + code,
      title,
      "",
      "flow" + (code === flow ? " current" : ""),
    );
  popup(
    "Категории",
    `<div class="flowtabs">${tab("out", "Расходы")}${tab("in", "Доходы")}</div>
 <form id="category" data-flow="${flow}" class="inlineform">${field("Название", "label", "", "text", 'required maxlength="80" placeholder="Новая категория"')}<button class="primary">Добавить</button></form>
 <small>Удаление из списка сохранит операции и отчёты.</small>
 ${labels.map((name, i) => '<div class="rowwrap">' + badge(name) + '<span class="paper">' + esc(name) + "</span>" + icon("removeCategory:" + flow + ":" + i, "trash-2", "Удалить «" + name + "»") + "</div>").join("")}
 ${btn("standard:" + flow, "Вернуть стандартные", "rotate-ccw", "link")}`,
  );
  modal.scrollTop = 0;
}
function wallets(index) {
  const current = accounts.balances[index];
  popup(
    "Счета",
    `<form id="wallet" class="stack">
 ${field("Название счёта", "name", current?.name, "text", 'required maxlength="64" placeholder="Наличные или карта" ' + (current ? "readonly" : ""))}
 <div class="two">${field("Начальный остаток", "opening", current ? (current.opening / 100).toFixed(2) : "0", "text", 'required maxlength="16" inputmode="decimal"')}
 ${field("Валюта", "currency", current?.currency || "GEL", "text", 'required pattern="[A-Za-z]{3}" maxlength="3" ' + (current ? "readonly" : ""))}</div>
 <button class="primary">${current ? "Сохранить остаток" : "Добавить счёт"}</button>
 ${current ? btn("wallets", "Новый счёт", "plus", "link") : ""}</form>
 <small>Начальный остаток учитывается до всех операций и не попадает в доходы.</small>
 ${accounts.balances.map((b, i) => '<div class="rowwrap"><span class="paper">' + esc(b.name) + "</span><b>" + esc(money(b.balance, b.currency)) + "</b>" + icon("wallets:" + i, "pencil", "Начальный остаток") + "</div>").join("")}`,
  );
  modal.scrollTop = 0;
}
async function updateBook(changes) {
  const value = { ...accounts.book, ...changes };
  if (JSON.stringify(value).length > 12000)
    throw Error("Слишком много категорий или счетов.");
  await api("book", { key: id(), version: accounts.bookVersion, value });
  await load();
  render();
}
const foldName = (s) => s.normalize("NFKC").toLowerCase();
function parseMoney(raw) {
  const value = raw.trim().replace(",", ".");
  if (!/^-?\d{1,11}(\.\d{1,2})?$/.test(value))
    throw Error("Введите сумму с точностью до сотых.");
  const [units, part = ""] = value.replace("-", "").split(".");
  const cents = Number(units) * 100 + Number(part.padEnd(2, "0"));
  if (cents > 1e12) throw Error("Сумма превышает 10 миллиардов.");
  return value.startsWith("-") ? -cents : cents;
}
function garage(list) {
  const contents = list
    .map((r) => {
      const car = accounts.cars.find(
        (c) => c.vehicle === (r.meta.assetId || r.id),
      );
      const history = car?.history || [];
      const mileage = car?.odometer;
      return (
        '<section class="card vehicle"><div class="between">' +
        symbol("car") +
        "<small>" +
        (r.meta.former ? "Прежний" : "В собственности") +
        "</small></div>" +
        '<button class="car-title" data-act="view:' +
        r.id +
        '">' +
        esc(title(r)) +
        icons("chevron-right") +
        "</button>" +
        '<div class="soft">' +
        esc(
          [r.meta.year, r.meta.plate, r.meta.folder]
            .filter(Boolean)
            .join(" · "),
        ) +
        "</div>" +
        '<div class="reading"><small>Пробег</small><b>' +
        (mileage == null ? "Не указан" : mileage.toLocaleString("ru") + " км") +
        "</b></div>" +
        (history.length
          ? history
              .map(
                (c) =>
                  '<div class="between"><span class="soft">Расходы · ' +
                  c.currency +
                  "</span><b>" +
                  esc(money(c.spent, c.currency)) +
                  "</b></div>",
              )
              .join("")
          : "<small>Расходов пока нет</small>") +
        (car ? maintenanceLines(car) : "") +
        '<div class="flex wrap section">' +
        btn("cost:" + r.id, "Расход", "plus", "primary") +
        btn("service:" + r.id, "ТО", "settings-2", "link", "Обслуживание") +
        btn("expenses:" + r.id, "История", "history", "link") +
        icon("edit:" + r.id, "pencil", "Изменить автомобиль") +
        "</div></section>"
      );
    })
    .join("");
  return (
    heading("Гараж", btn("new:car", "Добавить автомобиль", "plus", "primary")) +
    (contents
      ? '<div class="grid">' + contents + "</div>" + more()
      : '<div class="card">' + symbol("car") + empty("car") + "</div>")
  );
}
function listing(k) {
  const list = items(k);
  if (k === "finance") return finances(list);
  if (k === "car") return garage(list);
  return (
    heading(
      sections[k][0],
      btn("new:" + k, sections[k][2], "plus", "primary"),
    ) +
    (list.length ? filter() : "") +
    (list.length
      ? cards(list)
      : '<div class="card">' + symbol(k) + empty(k) + "</div>" + more())
  );
}
function chat() {
  const log = rows.filter((r) => r.meta.thread === thread).reverse();
  return (
    heading(
      pref.name,
      icon("page:history", "history", "История диалогов") +
        btn("thread", "Новый чат", "plus", "primary"),
    ) +
    '<div class="chat"><div class="chatlog">' +
    (log.length
      ? more() +
        log
          .map(
            (r) =>
              '<div class="bubble ' +
              r.meta.kind +
              '"><small>' +
              esc(r.meta.kind === "user" ? "Вы" : pref.name) +
              " · " +
              date(r.created, { hour: "2-digit", minute: "2-digit" }) +
              icon("view:" + r.id, "ellipsis", "Открыть запись") +
              "</small>" +
              esc(r.body) +
              (r.meta.refs?.length
                ? '<div class="flex wrap">' +
                  r.meta.refs
                    .map((ref, i) =>
                      btn(
                        "source:" + ref,
                        "Источник " + (i + 1),
                        "book-open",
                        "link",
                      ),
                    )
                    .join("") +
                  "</div>"
                : "") +
              "</div>",
          )
          .join("")
      : '<div class="welcome">' +
        symbol("chat") +
        '<h2>Чем могу помочь?</h2><p class="soft">Расскажите о важном или задайте вопрос по своим записям.</p><div class="flex wrap center">' +
        btn("new:note", "Создать заметку", "notebook-pen", "chip") +
        btn("new:task", "Добавить задачу", "circle-check", "chip") +
        "</div></div>") +
    '</div><form class="composer" id="talk"><textarea name="query" required rows="2" maxlength="1000" placeholder="Сообщение ассистенту" aria-label="Сообщение ассистенту"></textarea><button aria-label="Отправить" class="primary icon">' +
    icons("arrow-up") +
    "</button></form></div>"
  );
}
function history() {
  const threads = new Map();
  for (const r of rows)
    if (r.meta.kind === "user") threads.set(r.meta.thread, r);
  return (
    heading("Диалоги", btn("thread", "Новый чат", "plus", "primary")) +
    filter() +
    '<div class="card">' +
    ([...threads.values()]
      .map(
        (r) =>
          '<div class="record">' +
          symbol("history") +
          '<button class="item" data-act="thread:' +
          r.meta.thread +
          '"><b>' +
          esc(title(r)) +
          '</b><span class="soft">' +
          date(r.created) +
          "</span></button>" +
          icon("view:" + r.id, "ellipsis", "Открыть запись") +
          "</div>",
      )
      .join("") || '<p class="soft">Здесь появятся ваши разговоры.</p>') +
    "</div>" +
    more()
  );
}
function options(list, value) {
  return list
    .map(
      ([k, title]) =>
        '<option value="' +
        esc(k) +
        '" ' +
        (k === value ? "selected" : "") +
        ">" +
        esc(title) +
        "</option>",
    )
    .join("");
}
function field(label, name, value = "", type = "text", params = "") {
  return (
    "<label>" +
    label +
    '<input type="' +
    type +
    '" name="' +
    name +
    '" value="' +
    esc(value) +
    '" ' +
    params +
    "></label>"
  );
}
function check(label, name, on) {
  return (
    '<label class="check"><input type="checkbox" name="' +
    name +
    '" ' +
    (on ? "checked" : "") +
    ">" +
    label +
    "</label>"
  );
}
function settings() {
  return (
    heading("Настройки") +
    '<form id="settings" class="stack"><div class="card stack"><h2>Интерфейс</h2><div class="two"><label>Тема<select name="theme">' +
    options(
      [
        ["auto", "Системная"],
        ["light", "Светлая"],
        ["dark", "Тёмная"],
      ],
      pref.theme,
    ) +
    '</select></label><label>При входе<select name="start">' +
    options(
      keys.map((k) => [k, sections[k][0]]),
      pref.start,
    ) +
    "</select></label></div>" +
    field("Часовой пояс", "zone", pref.zone, "text", "required") +
    '<div class="flex wrap">' +
    installButton() +
    btn("menus", "Порядок меню", "menu", "link") +
    btn("widgets", "Виджеты", "grid-2x2", "link") +
    btn("reset", "Сбросить вид", "rotate-ccw", "link") +
    '</div></div><div class="card stack"><h2>Ассистент</h2><div class="two">' +
    field("Имя", "name", pref.name, "text", 'maxlength="40" required') +
    '<label>Язык ответов<select name="language">' +
    options(
      [
        ["Русский", "Русский"],
        ["English", "English"],
        ["ქართული", "ქართული"],
      ],
      pref.language,
    ) +
    "</select></label>" +
    '</div><label>Стиль и подробность ответов<textarea name="style" maxlength="600" rows="3">' +
    esc(pref.style) +
    '</textarea></label><p class="explain">Вопросы и выбранные источники передаются DeepSeek. Личные записи исключены из поиска ИИ. Тестовый стенд предназначен для вымышленных данных.</p><div class="err"></div><button class="primary">Сохранить</button></div></form><div class="section flex wrap">' +
    btn("export", "Скачать записи", "download", "link") +
    btn("logout", "Выйти", "log-out", "danger") +
    "</div>"
  );
}
function render() {
  const body =
    page === "home"
      ? home()
      : page === "chat"
        ? chat()
        : page === "history"
          ? history()
          : page === "settings"
            ? settings()
            : page === "timeline"
              ? heading("Хронология") + filter() + cards(rows)
              : page === "other"
                ? heading(
                    "Остальные",
                    btn("menus", "Настроить", "sliders-horizontal", "link"),
                  ) +
                  '<section class="grid">' +
                  pref.order
                    .filter((k) => pref.hidden.includes(k))
                    .map((k) =>
                      btn("page:" + k, symbol(k) + sections[k][0], "", "card"),
                    )
                    .join("") +
                  "</section>"
                : listing(page);
  root.innerHTML =
    "<aside>" +
    brand +
    "<nav>" +
    pref.order
      .filter((k) => !pref.hidden.includes(k))
      .map(nav)
      .join("") +
    '<div class="break"></div>' +
    nav("other") +
    "</nav>" +
    nav("settings") +
    '</aside><main><div class="inner"><header>' +
    btn("menu", "", "menu", "mobile icon", "Меню") +
    btn("search", "Поиск <kbd>Ctrl K</kbd>", "search", "search") +
    '<div class="flex">' +
    icon("page:chat", "sparkles", "Ассистент") +
    btn(
      "quick",
      '<span class="desktop">Создать</span>',
      "plus",
      "primary",
      "Создать",
    ) +
    '</div></header><div class="screen">' +
    body +
    "</div></div></main>";
  if (page === "chat") window.scrollTo(0, document.body.scrollHeight);
}
function popup(label, content) {
  delete modal.dataset.dirty;
  modal.innerHTML =
    '<div class="between"><h2>' +
    esc(label) +
    "</h2>" +
    icon("close", "x", "Закрыть") +
    "</div>" +
    content +
    '<div class="err" role="alert"></div>';
  if (!modal.open) modal.showModal();
}
async function financeEditor(r, vehicle, mode = "out", preset = {}) {
  const a = r?.meta || preset;
  Object.assign(accounts, await api("garage"));
  const linked = r ? a.vehicle : vehicle || selection.vehicle;
  const original = a.toWallet
    ? "transfer"
    : a.scheduled
      ? "plan"
      : a.service
        ? "service"
        : a.minor > 0
          ? "in"
          : mode;
  const initial = a.wallet || (!r && selection.wallet) || (r ? "" : "Наличные");
  const currency =
    a.currency ||
    accounts.balances.find((b) => b.name === initial)?.currency ||
    "GEL";
  const choices = (name, items) =>
    '<datalist id="' +
    name +
    '">' +
    items.map((t) => '<option value="' + esc(t) + '"></option>').join("") +
    "</datalist>";
  const types = [
    ["out", "Расход"],
    ["in", "Доход"],
    ["transfer", "Перевод"],
    ["plan", "Плановый платёж"],
    ["service", "Обслуживание"],
  ];
  popup(
    r
      ? "Изменить операцию"
      : original === "service"
        ? "Обслуживание авто"
        : linked && original === "out"
          ? "Расход на автомобиль"
          : "Новая операция",
    `<form id="edit" class="stack" data-kind="finance" data-id="${r?.id || ""}" data-key="${id()}">
 <div class="two"><label>Тип операции<select name="direction">${options(types, original)}</select></label>
 ${field("Дата", "date", a.date || localDay(), "date", "required")}</div>
 <div class="two">${field("Сумма", "amount", a.minor != null ? (Math.abs(a.minor) / 100).toFixed(2) : "", "text", 'required inputmode="decimal" maxlength="14" placeholder="0,00" autofocus')}
 ${field("Валюта", "currency", currency, "text", 'required list="currencies" pattern="[A-Za-z]{3}" maxlength="3"')}</div>
 ${choices("currencies", [...new Set(["GEL", "USD", "EUR", "RUB", ...accounts.balances.map((b) => b.currency)])])}
 <div class="two" id="regular">
 ${field("Счёт или кошелёк", "wallet", initial, "text", 'list="wallets" maxlength="64" placeholder="Наличные"')}
 <label>Категория<select name="folder"></select></label></div>
 ${choices("wallets", [...new Set([...accounts.wallets, "Наличные", "Карта"])])}
 <div class="two" id="move"><label>Откуда<select name="source" required></select></label><label>Куда<select name="toWallet" required></select></label></div>
 <small id="hint"></small>
 <div class="two" id="linked"><label>Автомобиль<select name="vehicle">${carOptions(linked)}</select></label>
 ${field("Пробег, км", "mileage", a.mileage, "number", 'min="0" max="99999999"')}</div>
 <div id="interval"><small>Периодичность ТО по этой категории</small><div class="two">
 ${field("Через месяцев", "intervalMonths", a.intervalMonths, "number", 'min="1" max="600"')}
 ${field("Через км", "intervalKm", a.intervalKm, "number", 'min="1" max="9999999"')}</div></div>
 <label>Комментарий<textarea name="body" maxlength="10000" rows="2" placeholder="Детали операции">${esc(r?.body)}</textarea></label>
 ${check("Личная запись, скрыть от ИИ", "private", r ? r.private : true)}
 <button class="primary">Сохранить</button></form>`,
  );
  const fields = $("#edit").elements;
  function toggle(sel, show) {
    const node = $(sel);
    node.hidden = !show;
    node
      .querySelectorAll("select,input")
      .forEach((el) => (el.disabled = !show));
  }
  function transfers() {
    const names = accounts.balances
      .filter((b) => b.currency === fields.currency.value.toUpperCase())
      .map((b) => [b.name, b.name]);
    fields.source.innerHTML = options(names, fields.source.value || initial);
    fields.toWallet.innerHTML = options(
      names.filter(([name]) => name !== fields.source.value),
      fields.toWallet.value || a.toWallet,
    );
    $("#hint").textContent =
      names.length < 2
        ? "Для перевода добавьте два счёта в одной валюте в разделе «Счета» или выберите другую валюту."
        : "Перевод меняет только остатки по счетам и скрыт от ИИ.";
  }
  function sync() {
    const kind = fields.direction.value,
      service = kind === "service",
      move = kind === "transfer";
    toggle("#linked", kind === "out" || service);
    toggle("#interval", service);
    toggle("#move", move);
    toggle("#regular", !move);
    fields.private.closest("label").hidden = move;
    fields.vehicle.required = service;
    fields.mileage.disabled = fields.vehicle.disabled || !fields.vehicle.value;
    fields.mileage.required = service && !!fields.intervalKm.value;
    fields.mileage.placeholder = String(
      accounts.cars.find((c) => c.vehicle === fields.vehicle.value)?.odometer ??
        "",
    );
    fields.amount.required = !service;
    fields.folder.required = service;
    fields.folder.innerHTML = options(
      [
        ["", "Выбрать"],
        ...[
          ...new Set([
            ...accounts.book[kind === "in" ? "in" : "out"],
            ...(a.folder && original === kind ? [a.folder] : []),
          ]),
        ].map((n) => [n, n]),
      ],
      original === kind ? a.folder : "",
    );
    $("#hint").textContent =
      kind === "plan"
        ? "Дата задаёт срок платежа. Расход появится после отметки об оплате."
        : service
          ? "Выберите категорию работы. Для бесплатного ТО оставьте сумму пустой. Интервалы можно пропустить."
          : "";
    if (move) transfers();
    $("#hint").hidden = !$("#hint").textContent;
  }
  fields.direction.onchange = sync;
  fields.vehicle.onchange = () => {
    fields.mileage.value = "";
    fields.mileage.disabled = !fields.vehicle.value;
    fields.mileage.placeholder = String(
      accounts.cars.find((c) => c.vehicle === fields.vehicle.value)?.odometer ??
        "",
    );
  };
  fields.intervalKm.oninput = () =>
    (fields.mileage.required = !!fields.intervalKm.value);
  fields.source.onchange = transfers;
  fields.currency.oninput = () => {
    if (fields.direction.value === "transfer") transfers();
  };
  fields.wallet.onchange = () => {
    const matches = accounts.balances.filter(
      (b) => b.name === fields.wallet.value,
    );
    if (matches.length === 1) fields.currency.value = matches[0].currency;
  };
  sync();
}
function openEditor(k, r, vehicle) {
  if (k === "finance") return financeEditor(r, vehicle);
  const a = r?.meta || {},
    kind =
      k === "inbox"
        ? '<label>Раздел<select name="kind">' +
          options(
            ["note", "task", "memory", "inbox", "person", "goal"].map((t) => [
              t,
              sections[t][0],
            ]),
            k,
          ) +
          "</select></label>"
        : "";
  popup(
    r ? "Редактирование" : sections[k][2],
    '<form id="edit" class="stack" data-kind="' +
      k +
      '" data-id="' +
      (r?.id || "") +
      '" data-key="' +
      id() +
      '">' +
      kind +
      "<label>" +
      ({
        note: "Текст заметки",
        person: "Имя, контакты и связь",
        car: "Марка и модель",
        document: "Название и описание",
        card: "Организация и номер карты лояльности",
      }[k] || "Описание") +
      '<textarea autofocus name="body" rows="' +
      (k === "note" ? 9 : 3) +
      '" required maxlength="10000" placeholder="Введите текст">' +
      esc(r?.body) +
      "</textarea></label>" +
      field(
        "Категория или папка",
        "folder",
        a.folder,
        "text",
        'maxlength="80"',
      ) +
      (["event", "task", "document", "card", "person", "goal"].includes(k)
        ? '<div class="two">' +
          field(
            k === "document" ? "Действует до" : "Дата",
            "date",
            a.date || (k === "event" ? localDay() : ""),
            "date",
            k === "event" ? "required" : "",
          ) +
          (["event", "task"].includes(k)
            ? field("Время", "time", a.time, "time")
            : "") +
          "</div>"
        : "") +
      (k === "goal"
        ? field(
            "Выполнено, %",
            "progress",
            a.progress || 0,
            "number",
            'min="0" max="100"',
          )
        : "") +
      (k === "car"
        ? '<div class="two">' +
          field(
            "Год выпуска",
            "year",
            a.year,
            "number",
            'min="1886" max="2100"',
          ) +
          field("Госномер", "plate", a.plate, "text", 'maxlength="32"') +
          "</div>" +
          field(
            "Пробег при вводе, км",
            "mileage",
            a.mileage,
            "number",
            'min="0" max="99999999"',
          ) +
          "<small>В гараже показываем наибольший пробег из карточки и связанных расходов.</small>" +
          check("Прежний автомобиль", "former", a.former)
        : "") +
      (k === "task" ? check("Выполнено", "done", a.done) : "") +
      (k === "note" ? check("Закрепить", "pinned", a.pinned) : "") +
      check(
        "Личная запись, скрыть от ИИ",
        "private",
        r ? r.private : ["document", "card", "car"].includes(k),
      ) +
      '<button class="primary">Сохранить</button></form>',
  );
}
async function view(r, processNow = false) {
  const a = r.meta;
  if (a.vehicle && page !== "finance")
    Object.assign(accounts, await api("garage"));
  popup(
    sections[a.kind]?.[0] || "Сообщение",
    '<div class="stack"><div class="soft">' +
      esc(describe(r)) +
      '</div><div class="paper">' +
      esc(r.body) +
      "</div>" +
      (a.progress != null
        ? '<progress max="100" value="' + a.progress + '"></progress>'
        : "") +
      (a.minor
        ? esc(money(a.toWallet ? Math.abs(a.minor) : a.minor, a.currency))
        : "") +
      (a.scheduled && r.active
        ? btn("paid:" + r.id, "Отметить оплаченным", "check", "primary")
        : "") +
      (a.vehicle && r.active
        ? btn("vehicle:" + a.vehicle, "История этого авто", "car-front", "link")
        : "") +
      '<div class="flex wrap">' +
      (r.active && a.kind === "car"
        ? btn("cost:" + r.id, "Добавить расход", "plus", "link") +
          btn("service:" + r.id, "Обслуживание", "settings-2", "link") +
          btn("expenses:" + r.id, "История", "history", "link")
        : "") +
      ((types.includes(a.kind) || a.kind === "user") && r.active
        ? btn("edit:" + r.id, "Изменить", "pencil", "link")
        : "") +
      (r.revision ? btn("versions:" + r.id, "Версии", "history") : "") +
      (r.active ? btn("delete:" + r.id, "Удалить", "trash-2", "danger") : "") +
      '</div><div id="extraction"></div></div>',
  );
  if (r.private || !r.active) return;
  const area = $("#extraction");
  area.textContent = processNow ? "Извлекаю факты…" : "Проверяю статус…";
  const { state, facts } = await api("facts", { id: r.id, processNow });
  const summary = {
    pending: "В очереди на обработку",
    waiting: "Обработка отложена. Система повторит попытку автоматически.",
    running: "Идёт обработка",
    dead: "Обработка прервана",
    done: "Отдельные факты не выделены",
  };
  area.innerHTML = facts.length
    ? "<h3>Факты из записи</h3>" +
      facts
        .map(
          (f) =>
            '<div class="fact"><small>' +
            (f.status === "confirmed"
              ? "Указано явно"
              : "Предложено ИИ · требует проверки") +
            "</small><p><b>" +
            esc(f.field) +
            "</b> · " +
            esc(f.value) +
            '</p><p class="soft">«' +
            esc(f.quote) +
            "»</p></div>",
        )
        .join("")
    : "<small>" +
      esc(summary[state] || "") +
      "</small>" +
      (state === "pending"
        ? btn("process:" + r.id, "Обработать сейчас", "sparkles", "link")
        : state === "running"
          ? btn("view:" + r.id, "Проверить", "rotate-ccw", "link")
          : "");
}
let layout;
function arrange(which) {
  layout = which;
  const widgets = which === "widgets",
    order = widgets
      ? [...pref.widgets, ...types.filter((k) => !pref.widgets.includes(k))]
      : pref.order;
  popup(
    widgets ? "Виджеты" : "Разделы меню",
    order
      .map((k, i) => {
        const visible = widgets
          ? pref.widgets.includes(k)
          : !pref.hidden.includes(k);
        return (
          '<div class="rowwrap" draggable="true" data-key="' +
          k +
          '">' +
          icons("grip-vertical") +
          "<span>" +
          sections[k][0] +
          "</span>" +
          (visible && widgets
            ? icon(
                "wide:" + k,
                pref.wide.includes(k) ? "minimize-2" : "maximize-2",
                "Изменить размер",
              )
            : "") +
          (i && visible ? icon("up:" + k, "arrow-up", "Выше") : "") +
          (i < order.length - 1 && visible
            ? icon("down:" + k, "arrow-down", "Ниже")
            : "") +
          icon(
            "toggle:" + k,
            visible ? "eye" : "eye-off",
            visible ? "Скрыть" : "Показать",
          ) +
          "</div>"
        );
      })
      .join("") + '<p class="soft warning">Изменения сохраняются сразу.</p>',
  );
}
async function preferences(value) {
  const r = await api("settings", { key: id(), version, value });
  version = r.id;
  pref = value;
  theme();
  render();
}
async function persist(r, changes) {
  const { kind, ...data } = r.meta;
  await api("save", {
    key: id(),
    revision: r.id,
    body: r.body,
    private: !!r.private,
    kind,
    ...data,
    ...changes,
  });
  await load();
  render();
}
let navSeq = 0;
const backStack = [];
async function navigate(k, filter = {}, restore = false) {
  const seq = ++navSeq;
  modal.close();
  const previous = {
    page,
    filter: structuredClone(selection),
    thread,
    scroll: window.scrollY,
  };
  const data = await api("list", {
    section: keys.includes(k) ? k : undefined,
    filter: k === "finance" ? filter : undefined,
    thread: k === "chat" ? thread : undefined,
  });
  if (seq !== navSeq) return;
  if (
    !restore &&
    (previous.page !== k ||
      JSON.stringify(previous.filter) !== JSON.stringify(filter))
  ) {
    backStack.push(previous);
    if (backStack.length > 100) backStack.shift();
  }
  selection = filter;
  if (filter.flow) chartFlow = filter.flow;
  if (data.cars) accounts = data;
  rows = data.items;
  next = data.next;
  pref = data.settings || defaults();
  version = data.version;
  theme();
  page = k;
  window.scrollTo(0, 0);
  render();
}
let extra = [],
  findNext = null,
  findText = "";
function found() {
  if ($("#found"))
    $("#found").innerHTML =
      (extra.length
        ? extra.map(record).join("")
        : "<p>Совпадений на этой странице нет</p>") +
      (findNext ? btn("findmore", "Искать дальше", "arrow-down", "link") : "");
}
async function act(action) {
  const [op, key] = action.split(":");
  const r =
    rows.find((row) => row.id === key) || extra.find((row) => row.id === key);
  switch (op) {
    case "chart":
      chartFlow = key;
      if (selection.category) return navigate("finance", commonFilter());
      return render();
    case "month":
      return navigate("finance", { ...commonFilter(), month: key });
    case "unslice":
      return navigate("finance", commonFilter());
    case "slice": {
      const group = (chartFlow === "in" ? accounts.incomes : accounts.expenses)[
        Number(key)
      ];
      await navigate("finance", {
        ...selection,
        category: group.category,
        flow: chartFlow,
        denomination: group.currency,
      });
      $("#operations")?.scrollIntoView();
      return;
    }
    case "balance":
      return navigate("finance", {
        ...commonFilter(),
        wallet: accounts.balances[key].name,
      });
    case "wallets":
      return wallets(key);
    case "categories":
      return categories(key);
    case "removeCategory": {
      const index = Number(action.split(":")[2]);
      const list = accounts.book[key];
      if (
        !confirm("Убрать «" + list[index] + "» из списка? История сохранится.")
      )
        return;
      await updateBook({ [key]: list.filter((_, i) => i !== index) });
      return categories(key);
    }
    case "standard": {
      const existing = accounts.book[key],
        names = existing.map(foldName);
      await updateBook({
        [key]: [
          ...existing,
          ...accounts.standard[key].filter((n) => !names.includes(foldName(n))),
        ],
      });
      return categories(key);
    }
    case "service":
      return financeEditor(null, r.meta.assetId || r.id, "service");
    case "preset": {
      const [, , currency, index] = action.split(":");
      const folder = accounts.book[key][index];
      return financeEditor(null, null, key, { currency, folder });
    }
    case "entry": {
      if (key === "transfer") {
        const pairs = accounts.balances.filter((b, i, all) =>
          all.some((o, j) => j !== i && b.currency === o.currency),
        );
        if (!pairs.length) {
          wallets();
          return notify("Сначала добавьте два счёта в одной валюте.");
        }
        const preferred =
          pairs.find((b) => b.name === selection.wallet) || pairs[0];
        return financeEditor(null, null, key, {
          wallet: preferred.name,
          currency: preferred.currency,
        });
      }
      return financeEditor(null, null, key, { currency: action.split(":")[2] });
    }
    case "paid":
      if (!r?.meta.scheduled || !r.active) return;
      modal.close();
      return persist(r, { scheduled: false, date: localDay() });
    case "vehicle":
      return navigate("finance", { vehicle: key });
    case "clear":
      return navigate("finance");
    case "cost":
      return openEditor("finance", null, r.meta.assetId || r.id);
    case "expenses":
      return navigate("finance", { vehicle: r.meta.assetId || r.id });
    case "install":
      return install();
    case "reload":
      return boot();
    case "page":
      return navigate(key);
    case "menu":
      if ($(".shade") || !$("aside") || modal.open) return;
      $("aside").classList.add("open");
      root.insertAdjacentHTML(
        "beforeend",
        '<div class="shade" data-act="dismiss"></div>',
      );
      return;
    case "dismiss":
      $("aside").classList.remove("open");
      $(".shade")?.remove();
      return;
    case "new":
      return openEditor(key);
    case "quick":
      return popup(
        "Создать",
        '<div class="two">' +
          types
            .map((k) => btn("new:" + k, sections[k][0], sections[k][1]))
            .join("") +
          "</div>",
      );
    case "close":
      return modal.close();
    case "thread": {
      const oldThread = thread;
      const nextThread = key || id();
      if (page === "chat" && oldThread !== nextThread) {
        backStack.push({
          page,
          filter: structuredClone(selection),
          thread: oldThread,
          scroll: window.scrollY,
        });
      }
      thread = nextThread;
      if (page !== "chat") {
        await navigate("chat");
        if (backStack.length)
          backStack[backStack.length - 1].thread = oldThread;
        return;
      }
      return navigate("chat", {}, true);
    }
    case "tick":
      return persist(r, { done: !r.meta.done });
    case "edit":
      return openEditor(r.meta.kind === "user" ? "memory" : r.meta.kind, r);
    case "view":
      return view(r);
    case "process":
      return view(r, true);
    case "source":
    case "versions": {
      const data = await api("versions", { id: key });
      if (!data.length) throw Error("Источник удалён");
      extra = data;
      if (op === "source") return view(data[0]);
      return popup(
        "История изменений",
        '<div class="stack">' +
          data
            .map(
              (row) =>
                '<div class="card"><small>' +
                date(row.created) +
                " · " +
                esc(describe(row)) +
                (row.meta.minor
                  ? " · " + esc(money(row.meta.minor, row.meta.currency))
                  : "") +
                '</small><p class="paper">' +
                esc(row.body) +
                "</p></div>",
            )
            .join("") +
          "</div>",
      );
    }
    case "delete": {
      if (!confirm("Удалить запись, все её версии и ответы со ссылкой на неё?"))
        return;
      await api("delete", { id: key });
      modal.close();
      extra = [];
      await load();
      render();
      return;
    }
    case "widgets":
    case "menus":
      return arrange(op);
    case "toggle":
    case "up":
    case "down":
    case "wide":
    case "drop": {
      const copy = structuredClone(pref);
      const list = layout === "widgets" ? copy.widgets : copy.order;
      const idx = list.indexOf(key);
      if (op === "toggle" || op === "wide") {
        const set = new Set(
          op === "wide"
            ? copy.wide
            : layout === "widgets"
              ? copy.widgets
              : copy.hidden,
        );
        if (set.has(key)) set.delete(key);
        else set.add(key);
        copy[
          op === "wide" ? "wide" : layout === "widgets" ? "widgets" : "hidden"
        ] = [...set];
      } else {
        const dest =
          op === "drop"
            ? list.indexOf(action.split(":")[2])
            : idx + (op === "up" ? -1 : 1);
        if (idx < 0 || dest < 0 || dest >= list.length) return;
        list.splice(dest, 0, list.splice(idx, 1)[0]);
      }
      await preferences(copy);
      return arrange(layout);
    }
    case "reset": {
      const { name, language, style, zone } = pref;
      await preferences({ ...defaults(), name, language, style, zone });
      return;
    }
    case "more":
      await load(true);
      return render();
    case "findmore": {
      const data = await api("find", { query: findText, before: findNext });
      findNext = data.next;
      extra.push(
        ...data.items.filter((r) => !extra.some((a) => a.id === r.id)),
      );
      return found();
    }
    case "search":
      popup(
        "Поиск",
        '<form class="stack" id="find"><div class="flex"><input name="query" type="search" required placeholder="Что найти?" maxlength="1000" autofocus><button class="primary">Найти</button></div>' +
          check("Искать также по смыслу через Workers AI", "semantic", false) +
          '<small>При поиске по смыслу в ИИ передаётся запрос. Личные записи доступны только по тексту.</small></form><div id="found" class="section"></div>',
      );
      return;
    case "logout":
      await api("access/logout");
      extra = [];
      return login();
    case "export": {
      await load(false, "home");
      while (next) await load(true, "home");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              { version: 1, items: rows, settings: pref, book: accounts.book },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
      );
      a.download = "life-os.json";
      a.click();
      URL.revokeObjectURL(a.href);
      return;
    }
  }
}
function commonFilter() {
  const { category, flow, denomination, ...rest } = selection;
  return rest;
}
async function submit(form) {
  const data = Object.fromEntries(new FormData(form));
  if (form.id === "category") {
    const flow = form.dataset.flow,
      label = data.label.trim(),
      labels = accounts.book[flow];
    if (!label || labels.some((n) => foldName(n) === foldName(label)))
      throw Error("Укажите новое название категории.");
    if (labels.length >= 100) throw Error("В списке уже 100 категорий.");
    await updateBook({ [flow]: [label, ...labels] });
    return categories(flow);
  }
  if (form.id === "wallet") {
    const name = data.name.trim(),
      currency = data.currency.toUpperCase(),
      opening = parseMoney(data.opening);
    if (!name) throw Error("Введите название счёта.");
    const match = (b) =>
      foldName(b.name) === foldName(name) && b.currency === currency;
    if (
      !form.elements.namedItem("name").readOnly &&
      accounts.balances.some(match)
    )
      throw Error("Такой счёт уже есть.");
    const openings = accounts.book.openings.filter((b) => !match(b));
    if (openings.length >= 80) throw Error("Уже добавлено 80 счетов.");
    await updateBook({ openings: [...openings, { name, currency, opening }] });
    return wallets();
  }
  if (form.id === "ledger")
    return navigate(
      "finance",
      Object.fromEntries(Object.entries(data).filter(([, v]) => v)),
    );
  if (form.id === "login") {
    await api("access/login", { code: data.code.trim() });
    return boot();
  }
  if (form.id === "settings") {
    await preferences({ ...pref, ...data });
    return notify("Настройки сохранены");
  }
  if (form.id === "talk") {
    const query = data.query.trim();
    if (!query) return;
    const key =
      draftKey?.text === query && draftKey.thread === thread
        ? draftKey.key
        : id();
    draftKey = { key, text: query, thread };
    form.querySelector("textarea").readOnly = true;
    const status = document.createElement("div");
    status.className = "soft";
    status.textContent = "Ассистент ищет ответ…";
    $(".chatlog").append(status);
    try {
      await api("talk", { thread, key, query });
      draftKey = null;
      await load();
      render();
    } finally {
      form.querySelector("textarea").readOnly = false;
      status.remove();
    }
    return;
  }
  if (form.id === "find") {
    const result = await api("memory/search", {
      query: data.query,
      mode: data.semantic ? "mixed" : "lexical",
    });
    const block = await api("find", { query: data.query });
    const local = block.items;
    findNext = block.next;
    findText = data.query;
    const all = new Map(local.map((r) => [r.id, r]));
    for (const source of result.sources)
      if (!all.has(source.id)) {
        const row =
          rows.find((r) => r.id === source.id) ||
          (await api("versions", { id: source.id }))[0];
        if (row) all.set(source.id, row);
      }
    extra = [...all.values()];
    found();
    return;
  }
  if (form.id === "edit") {
    const revision = form.dataset.id || undefined;
    const old =
      rows.find((row) => row.id === revision) ||
      extra.find((row) => row.id === revision);
    const body = {
      key: form.dataset.key,
      kind: form.dataset.kind,
      revision,
      private: !!data.private,
      ...data,
    };
    body.private = data.direction === "transfer" || !!data.private;
    if (old?.private && !body.private) {
      if (!confirm("Разрешить передачу этой записи ИИ?")) return;
      body.share = true;
    }
    for (const k of ["pinned", "done", "former"]) if (k in body) body[k] = true;
    for (const key of ["wallet", "folder", "plate"])
      if (key in body) body[key] = body[key].trim();
    for (const k of [
      "time",
      "date",
      "folder",
      "mileage",
      "progress",
      "vehicle",
      "wallet",
      "plate",
      "year",
    ])
      if (body[k] === "") delete body[k];
    for (const k of ["mileage", "progress", "year"])
      if (k in body) body[k] = Number(body[k]);
    if (body.amount != null) {
      const dir = body.direction;
      if (dir === "service") {
        body.service = true;
        for (const name of ["intervalMonths", "intervalKm"]) {
          if (body[name]) body[name] = Number(body[name]);
          else delete body[name];
        }
      }
      if (dir === "transfer") {
        body.wallet = body.source;
        delete body.source;
        body.private = true;
        if (!body.toWallet || !body.wallet)
          throw Error("Нужны два счёта в этой валюте.");
      }
      if (dir === "plan") body.scheduled = true;
      const amount = parseMoney(body.amount || (body.service ? "0" : ""));
      if (amount < 0 || (!amount && !body.service))
        throw Error("Введите сумму больше нуля.");
      body.minor = dir === "in" ? amount : -amount;
      body.body =
        body.body.trim() ||
        body.folder ||
        (dir === "transfer" ? "Перевод" : dir === "in" ? "Доход" : "Расход");
      delete body.direction;
      delete body.amount;
      body.currency = body.currency.toUpperCase();
    }
    await api("save", body);
    modal.close();
    if (
      page !== "home" &&
      page !== "timeline" &&
      !(page === "chat" && old?.meta.kind === "user") &&
      !(page === "car" && body.vehicle)
    )
      page = body.kind;
    if (
      page === "finance" &&
      ((selection.vehicle && body.vehicle !== selection.vehicle) ||
        (selection.month && !body.date?.startsWith(selection.month)) ||
        selection.category ||
        (selection.wallet &&
          selection.wallet !== body.wallet &&
          selection.wallet !== body.toWallet))
    )
      selection = {};
    await load();
    render();
    notify("Запись сохранена");
  }
}
document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  if (target && !pending) act(target.dataset.act).catch(error);
});
document.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (pending) return;
  const form = event.target,
    button = form.querySelector("button[type=submit],button:not([type])");
  pending = true;
  button.disabled = true;
  try {
    await submit(form);
  } catch (e) {
    error(e);
  } finally {
    pending = false;
    button.disabled = false;
  }
});
document.addEventListener("input", (e) => {
  if (modal.open && e.target.closest("form")) modal.dataset.dirty = "true";
  if (e.target.id === "filter")
    for (const row of document.querySelectorAll("main .record"))
      row.hidden = !row.textContent
        .toLowerCase()
        .includes(e.target.value.trim().toLowerCase());
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $(".shade")) act("dismiss");
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === "k" &&
    $("main") &&
    !modal.open
  ) {
    e.preventDefault();
    act("search");
  }
  if (
    e.target.closest("#talk") &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing
  ) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
});
async function swipeBack() {
  if (pending) return;
  if (modal.open) {
    if (
      modal.dataset.dirty === "true" &&
      !confirm("Закрыть окно и потерять несохранённые изменения?")
    )
      return;
    modal.close();
    return;
  }
  if ($(".shade")) return act("dismiss");
  const previous = backStack.at(-1);
  if (!previous) return;
  const oldThread = thread;
  thread = previous.thread;
  try {
    await navigate(previous.page, previous.filter, true);
    backStack.pop();
    window.scrollTo(0, previous.scroll);
  } catch (e) {
    thread = oldThread;
    throw e;
  }
}
let touchStart;
document.addEventListener(
  "touchstart",
  (event) => {
    if (
      event.touches.length !== 1 ||
      innerWidth > 760 ||
      !document.querySelector("main")
    ) {
      touchStart = null;
      return;
    }
    const t = event.touches[0];
    const edge = Math.min(32, innerWidth / 10);
    touchStart = {
      x: t.clientX,
      y: t.clientY,
      time: Date.now(),
      edge:
        t.clientX <= edge
          ? "left"
          : t.clientX >= innerWidth - edge
            ? "right"
            : "",
    };
  },
  { passive: true },
);
document.addEventListener(
  "touchend",
  (event) => {
    const start = touchStart;
    touchStart = null;
    if (
      !start?.edge ||
      event.changedTouches.length !== 1 ||
      Date.now() - start.time > 900 ||
      pending
    )
      return;
    const t = event.changedTouches[0],
      dx = t.clientX - start.x,
      dy = t.clientY - start.y;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (start.edge === "left" && dx > 0 && !modal.open)
      act("menu").catch(error);
    if (start.edge === "right" && dx < 0) swipeBack().catch(error);
  },
  { passive: true },
);
document.addEventListener(
  "touchcancel",
  () => {
    touchStart = null;
  },
  { passive: true },
);
modal.ondragstart = (e) => {
  const row = e.target.closest("[draggable=true]");
  if (row) e.dataTransfer.setData("text/plain", row.dataset.key);
};
modal.ondragover = (e) => {
  if (e.target.closest("[draggable=true]")) e.preventDefault();
};
modal.ondrop = (e) => {
  e.preventDefault();
  const to = e.target.closest("[data-key]")?.dataset.key;
  const from = e.dataTransfer.getData("text/plain");
  if (to && keys.includes(from)) act("drop:" + from + ":" + to).catch(error);
};
boot();
