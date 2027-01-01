import { financeCharts, badge, analyticsPanel } from "./finance.js";
import { answerText, chatHtml, googleSuggestions } from "./chat-format.js";
import { directoryUI } from "./pickers.js";
import { makeLibrary } from "./library.js";
import { bindPhoto, displayPhoto, photoControl } from "./photo.js";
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
    "Сохраните карту лояльности и открывайте её код одним касанием.",
  ],
  timeline: ["Хронология", "clock-3"],
  reminder: [
    "Напоминания",
    "bell",
    "Новое напоминание",
    "Создайте напоминание или попросите об этом ассистента.",
  ],
  other: ["Остальные", "grid-2x2"],
  settings: ["Настройки", "settings"],
};
let accounts = {},
  selection = {},
  notifications = [];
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
    if (path === "access/password") throw Error("Неверный пароль.");
    if (path === "access/login") throw Error("Код недействителен или устарел.");
    login();
    throw Error("Войдите снова.");
  }
  if (path === "access/password" && response.status === 429)
    throw Error("Слишком много попыток. Попробуйте через минуту.");
  if (path === "access/password" && response.status === 503)
    throw Error("Вход по паролю сейчас недоступен. Можно войти по коду.");
  if (!response.ok)
    throw Object.assign(
      Error(
        {
          400: "Проверьте заполненные поля.",
          413: "Файл слишком большой. Выберите изображение меньшего размера.",
          409: "Запись уже изменилась. Обновите страницу.",
          423: "В истории машины есть расходы или обслуживание. Можно отметить её как прежнюю.",
          422: "Похоже, текст содержит секрет. Уберите его из сообщения.",
        }[response.status] ||
          "Не удалось выполнить запрос. Попробуйте ещё раз.",
      ),
      { status: response.status },
    );
  return response.json();
}
function login() {
  library.reset();
  directory.clear();
  $(".lightbox")?.remove();
  backStack.length = 0;
  accounts = {};
  notifications = [];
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
    '<h2>Вход в Life OS</h2><form id="login"><label>Пароль<input type="password" name="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" maxlength="128" required></label><div class="err" role="alert"></div><button class="primary">Войти ' +
    icons("arrow-right") +
    '</button></form><details><summary>Войти по одноразовому коду</summary><p>На основном компьютере откройте <b>tools\\open-life.cmd</b> в папке personal-ai-codex. Код действует 5 минут.</p><form id="code-login"><label>Код входа<input name="code" inputmode="text" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="24" required></label><div class="err" role="alert"></div><button class="primary">Войти по коду</button></form></details></section></div></div>';
  $(".entry").insertAdjacentHTML("beforeend", installButton());
}
async function load(more = false, section = page) {
  const data = await sectionData({
    section: keys.includes(section) ? section : undefined,
    filter: section === "finance" ? selection : undefined,
    thread: section === "chat" ? thread : undefined,
    before: more && next ? next : undefined,
  });
  rows = more ? [...rows, ...data.items] : data.items;
  if (data.cars) accounts = data;
  if (data.notifications) notifications = data.notifications;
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
    m.category,
    m.priority === "high" && "Высокий приоритет",
    m.archived && "В архиве",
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
    r.private && m.kind !== "finance" ? "Вне поиска ИИ" : "",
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
        (a.meta.date || "9999").localeCompare(b.meta.date || "9999") ||
        (a.meta.time || "24").localeCompare(b.meta.time || "24") ||
        ["high", "normal", "low"].indexOf(a.meta.priority || "normal") -
          ["high", "normal", "low"].indexOf(b.meta.priority || "normal"),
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
    notificationsCard(true) +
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
function notificationsCard(homePage = false) {
  const names = {
    task: "Задачи",
    event: "Календарь",
    reminder: "Отдельное напоминание",
  };
  const visible = homePage ? notifications.slice(0, 6) : notifications;
  return (
    '<section class="card section" id="notifications"><div class="between wrap"><h2>Напоминания</h2><div class="flex wrap">' +
    (homePage ? btn("page:reminder", "Все", "arrow-right", "link") : "") +
    btn("new:reminder", "Добавить", "plus", "link") +
    "</div></div>" +
    (visible.length
      ? visible
          .map((n) => {
            const status =
              n.status === "sent"
                ? "Отправлено"
                : n.status === "failed"
                  ? "Не доставлено"
                  : n.due <= Date.now()
                    ? "Ожидает отправки"
                    : "Запланировано";
            return btn(
              "source:" + n.id,
              '<span class="notification-icon">' +
                icons(
                  n.kind === "event"
                    ? "calendar-days"
                    : n.kind === "task"
                      ? "circle-check"
                      : "bell",
                ) +
                "</span><span><b>" +
                esc(n.title) +
                "</b><small>" +
                esc(names[n.kind]) +
                " · " +
                esc(
                  date(n.due, {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                ) +
                '</small></span><small class="' +
                (n.status === "failed" ? "debit" : "") +
                '">' +
                status +
                "</small>",
              "",
              "notification-row",
            );
          })
          .join("")
      : '<p class="soft">Пока нет запланированных напоминаний.</p>') +
    "</section>"
  );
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
    ? '<section class="card section notices"><h2>' +
        (homePage ? "Платежи и обслуживание" : "Напоминания") +
        "</h2>" +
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
    btn("analytics", "Аналитика", "chart-no-axes-combined") +
    btn("financeSettings", "Настройки", "settings-2") +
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
async function showAnalytics() {
  popup(
    "Аналитика",
    '<div id="insights" class="insights" aria-live="polite">Считаю…</div>',
  );
  const root = $("#insights");
  let version = 0;
  async function load(wallet, code) {
    const request = ++version;
    const old = root.querySelector("#insight-report");
    if (old) old.textContent = "Считаю…";
    const prev = root.querySelector("#insight-code");
    if (prev) prev.disabled = true;
    const data = await api("analytics", {
      wallet: wallet || undefined,
      zone: pref.zone,
    });
    if (!root.isConnected || request !== version) return;
    const codes = data.reports.map((r) => [r.currency, r.currency]);
    root.innerHTML =
      '<div class="insight-select"><label>Счёт<select id="insight-wallet">' +
      options(
        [["", "Все счета"], ...accounts.wallets.map((w) => [w, w])],
        wallet,
      ) +
      "</select></label>" +
      (codes.length > 1
        ? '<label>Валюта<select id="insight-code">' +
          options(codes, code) +
          "</select></label>"
        : "") +
      '</div><div id="insight-report"></div>';
    const select = $("#insight-code");
    const renderReport = () => {
      $("#insight-report").innerHTML = analyticsPanel(data, select?.value, {
        esc,
        money,
      });
    };
    $("#insight-wallet").onchange = (e) => {
      load(e.target.value, select?.value).catch(error);
    };
    if (select) select.onchange = renderReport;
    renderReport();
  }
  await load(selection.wallet, selection.denomination);
}
function financeSettings() {
  const enabled = accounts.book.assistantAccess === true;
  popup(
    "Настройки финансов",
    '<form id="finance-settings" class="stack">' +
      check(
        "Разрешить ассистенту читать финансовые данные",
        "assistantAccess",
        enabled,
      ) +
      '<p class="soft">При включении на финансовые вопросы на сайте и в Telegram ассистент сможет отвечать по вашим операциям, категориям, остаткам и плановым платежам. Для ответа выбранные данные передаются DeepSeek.</p>' +
      '<button class="primary">Сохранить</button></form>',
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
 ${current ? field("Валюта", "currency", current.currency, "text", "readonly") : currencyPicker("GEL")}</div>
 <button class="primary">${current ? "Сохранить остаток" : "Добавить счёт"}</button>
 ${current ? btn("wallets", "Новый счёт", "plus", "link") : ""}</form>
 <small>Начальный остаток учитывается до всех операций и не попадает в доходы.</small>
 ${accounts.balances.map((b, i) => '<div class="rowwrap"><span class="paper">' + esc(b.name) + "</span><b>" + esc(money(b.balance, b.currency)) + "</b>" + icon("wallets:" + i, "pencil", "Начальный остаток") + "</div>").join("")}`,
  );
  modal.scrollTop = 0;
}
function currencyPicker(current) {
  return directory.picker(
    "Валюта",
    "currency",
    [
      "GEL",
      "USD",
      "EUR",
      "RUB",
      "GBP",
      "TRY",
      "AMD",
      "AZN",
      "KZT",
      "UAH",
      ...accounts.balances.map((b) => b.currency),
    ],
    current,
    "",
    "required",
  );
}
async function saveFinance(form, name, value) {
  if (name === "currency") return;
  let changes;
  if (name === "wallet") {
    const openings = accounts.book.openings;
    if (openings.length >= 80) throw Error("Уже добавлено 80 счетов.");
    changes = {
      openings: [
        ...openings,
        { name: value, currency: form.elements.currency.value, opening: 0 },
      ],
    };
  } else {
    const flow = form.elements.direction.value === "in" ? "in" : "out";
    if (accounts.book[flow].length >= 100)
      throw Error("Уже добавлено 100 категорий.");
    changes = { [flow]: [value, ...accounts.book[flow]] };
  }
  await updateBook(changes);
  if (!["finance", "home", "car"].includes(page))
    Object.assign(accounts, await api("garage"));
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
          [r.meta.year, r.meta.plate, r.meta.folder, r.meta.category]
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
  return '<div class="grid">' + contents + "</div>";
}
function listing(k) {
  const list = items(k);
  if (k === "finance") return finances(list);
  if (k === "reminder")
    return notificationsCard() + listingReminderHistory(list);
  return library.screen(k, list, garage);
}
function listingReminderHistory(list) {
  const shown = list.filter(
    (r) => r.meta.done || !notifications.some((n) => n.id === r.id),
  );
  return shown.length
    ? '<div class="section"><h2>Другие отдельные напоминания</h2>' +
        cards(shown) +
        "</div>"
    : "";
}
function refreshResults() {
  const node = $("#section-list");
  if (node) node.innerHTML = library.present(page, items(page), garage);
}
async function sectionData(payload) {
  const result = await api("list", payload);
  if (types.includes(payload.section) && payload.section !== "finance") {
    while (result.next) {
      const block = await api("list", { ...payload, before: result.next });
      result.items.push(...block.items);
      result.next = block.next;
    }
  }
  return result;
}
function chatText(body, meta) {
  if (meta.kind !== "assistant") return chatHtml(body, true);
  const suggestions = googleSuggestions(meta.suggestions);
  return (
    chatHtml(meta.showLinks ? body : answerText(body), true) +
    (suggestions.length
      ? '<div class="flex wrap">' +
        suggestions
          .map(
            ({ title, url }) =>
              '<a class="link" target="_blank" rel="noopener noreferrer" href="' +
              esc(url) +
              '">🔎 ' +
              esc(title) +
              "</a>",
          )
          .join("") +
        "</div>"
      : "")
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
              chatText(r.body, r.meta) +
              (r.meta.retryable && r.meta.requestKey
                ? "<div>" +
                  btn(
                    "retryTalk:" + r.id,
                    "Повторить ответ",
                    "rotate-ccw",
                    "link",
                  ) +
                  "</div>"
                : "") +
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
const modelNames = { deepseek: "DeepSeek", gemini: "Gemini", openai: "OpenAI" };
const modelErrors = {
  access: "Провайдер не принял ключ или не дал доступ к модели.",
  model: "Проверьте идентификатор модели и её доступность для вашего ключа.",
  quota: "Провайдер ограничил запрос. Проверьте лимит или баланс аккаунта.",
  reply: "Модель не вернула ожидаемый ответ. Проверьте идентификатор модели.",
  unavailable: "Провайдер временно недоступен. Попробуйте ещё раз.",
  key: "Вставьте API-ключ выбранного провайдера.",
  storage:
    "Сохранённый ключ недоступен. Если вы видите поле для ключа, введите его заново.",
  server: "Подключение к серверному DeepSeek отсутствует.",
  active: "Сначала переключитесь на другую модель.",
  changed: "Подключение изменилось в другой вкладке. Попробуйте ещё раз.",
};
function showModel(
  panel,
  status,
  selected = status.active?.provider || "deepseek",
  notice = "",
) {
  if (!panel.isConnected) return;
  const active = status.active;
  panel.innerHTML =
    "<h2>Модель ассистента</h2>" +
    '<p class="soft">' +
    (active
      ? "Активна " +
        esc(modelNames[active.provider]) +
        " · " +
        esc(active.model) +
        (active.source === "server" ? " (серверное подключение)" : "")
      : "Модель не подключена") +
    "</p>" +
    (status.available
      ? '<form id="model-connect" class="stack" autocomplete="off"><div class="two"><label>Провайдер<select name="provider">' +
        options(
          status.providers.map((item) => [
            item.provider,
            modelNames[item.provider],
          ]),
          selected,
        ) +
        "</select></label>" +
        field(
          "Модель",
          "model",
          "",
          "text",
          'maxlength="100" autocapitalize="off" spellcheck="false"',
        ) +
        "</div>" +
        field(
          "API-ключ",
          "key",
          "",
          "password",
          'autocomplete="new-password" maxlength="512" autocapitalize="off" spellcheck="false"',
        ) +
        '<small id="model-key-help"></small><button type="submit" class="primary">Проверить и подключить</button></form>' +
        '<p class="explain">Выбранная модель отвечает на сайте и в Telegram. В запрос к ней могут входить выбранные записи памяти. Ключ хранится в зашифрованном виде.</p>'
      : '<p class="explain">Хранилище ключей пока недоступно.</p>') +
    '<div class="flex wrap">' +
    (status.server && active?.source !== "server"
      ? btn("modelDefault", "Вернуть серверный DeepSeek", "rotate-ccw", "link")
      : "") +
    (status.available
      ? btn("modelForget", "Удалить сохранённый ключ", "trash-2", "link")
      : "") +
    '</div><div id="model-feedback" class="' +
    (status.error ? "err" : "soft") +
    '" role="status">' +
    esc(modelErrors[status.error] || notice) +
    "</div>";
  const form = panel.querySelector("#model-connect");
  if (!form) return;
  const refresh = () => {
    const provider = form.elements.provider.value;
    const profile = status.providers.find((item) => item.provider === provider);
    const saved = !!profile.savedModel;
    form.elements.key.value = "";
    form.elements.model.value = profile.savedModel || profile.preferredModel;
    form.elements.key.required = !saved;
    panel.querySelector("#model-key-help").textContent = saved
      ? "Ключ сохранён. Оставьте поле пустым, чтобы использовать его снова."
      : "Вставьте ключ из кабинета выбранного провайдера.";
    panel.querySelector('[data-act="modelForget"]').hidden =
      !saved || (active?.provider === provider && active.source === "saved");
  };
  form.elements.provider.addEventListener("change", refresh);
  refresh();
}
async function loadModel(panel) {
  try {
    const status = await api("model", { action: "status" });
    showModel(panel, status);
  } catch (e) {
    if (panel.isConnected) panel.querySelector("p").textContent = e.message;
  }
}
async function changeModel(panel, request, notice) {
  if (!panel || panel.inert) return;
  panel.inert = true;
  try {
    const status = await api("model", request);
    showModel(panel, status, request.provider, notice);
  } catch (e) {
    const feedback = panel.querySelector("#model-feedback");
    if (feedback) {
      feedback.className = "err";
      feedback.textContent = e.message;
    }
  } finally {
    panel.inert = false;
  }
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
    '<label>Часовой пояс<select name="zone">' +
    options(
      [
        ...new Set([
          pref.zone,
          "Asia/Tbilisi",
          "Europe/Moscow",
          "UTC",
          ...(Intl.supportedValuesOf?.("timeZone") || []),
        ]),
      ].map((v) => [v, v.replaceAll("_", " ")]),
      pref.zone,
    ) +
    "</select></label>" +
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
    '</textarea></label><div class="err"></div><button class="primary">Сохранить</button></div></form><section id="model-settings" class="card stack section"><h2>Модель ассистента</h2><p class="soft" role="status">Загружаю подключение…</p></section><div class="section flex wrap">' +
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
  if (page === "settings") void loadModel($("#model-settings"));
}
function popup(label, content) {
  modal.scrollTop = 0;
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
 ${currencyPicker(currency)}</div>
 <div class="two" id="regular">
 ${directory.picker("Счёт", "wallet", [...accounts.wallets, "Наличные", "Карта"], initial, "Без счёта")}
 ${directory.picker("Категория", "folder", [], "", "Выбрать")}</div>
 <div class="two" id="move"><label>Откуда<select name="source" required></select></label><label>Куда<select name="toWallet" required></select></label></div>
 <small id="hint"></small>
 <div class="two" id="linked"><label>Автомобиль<select name="vehicle">${carOptions(linked)}</select></label>
 ${field("Пробег, км", "mileage", a.mileage, "number", 'min="0" max="99999999"')}</div>
 <div id="interval"><small>Периодичность ТО по этой категории</small><div class="two">
 ${field("Через месяцев", "intervalMonths", a.intervalMonths, "number", 'min="1" max="600"')}
 ${field("Через км", "intervalKm", a.intervalKm, "number", 'min="1" max="9999999"')}</div></div>
 <label>Комментарий<textarea name="body" maxlength="10000" rows="2" placeholder="Детали операции">${esc(r?.body)}</textarea></label>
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
        : "Перевод меняет остатки по счетам. В доходы и расходы он не входит.";
  }
  function sync() {
    const kind = fields.direction.value,
      service = kind === "service",
      move = kind === "transfer";
    toggle("#linked", kind === "out" || service);
    toggle("#interval", service);
    toggle("#move", move);
    toggle("#regular", !move);
    fields.vehicle.required = service;
    fields.mileage.disabled = fields.vehicle.disabled || !fields.vehicle.value;
    fields.mileage.required = service && !!fields.intervalKm.value;
    fields.mileage.placeholder = String(
      accounts.cars.find((c) => c.vehicle === fields.vehicle.value)?.odometer ??
        "",
    );
    fields.amount.required = !service;
    fields.folder.required = service;
    fields.folder.innerHTML = directory.selectItems(
      accounts.book[kind === "in" ? "in" : "out"],
      original === kind ? a.folder : "",
    );
    fields.folder.dataset.before = fields.folder.value;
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
  fields.currency.onchange = () => {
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
async function openEditor(k, r, vehicle) {
  if (k === "finance") return financeEditor(r, vehicle);
  await directory.refresh();
  const scope = page === k ? library.state() : {};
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
        card: "Название карты",
      }[k] || "Описание") +
      '<textarea autofocus name="body" rows="' +
      (k === "note" ? 8 : k === "card" ? 2 : 3) +
      '" required maxlength="10000" placeholder="' +
      (k === "note"
        ? "Первая строка — заголовок"
        : k === "card"
          ? "Магазин или программа лояльности"
          : "Введите текст") +
      '">' +
      esc(r?.body) +
      "</textarea></label>" +
      (k === "note" ? library.noteBar() : "") +
      (k === "card" ? photoControl(icons) : "") +
      '<div id="classify" class="two">' +
      directory.fields(k, r ? a : scope) +
      "</div>" +
      (k === "task"
        ? '<label>Приоритет<select name="priority">' +
          options(
            [
              ["normal", "Обычный"],
              ["high", "Высокий"],
              ["low", "Низкий"],
            ],
            a.priority || "normal",
          ) +
          "</select></label>"
        : "") +
      (["task", "event", "reminder"].includes(k)
        ? '<div class="date-picks">' +
          btn("day:0", "Сегодня", "", "chip") +
          btn("day:1", "Завтра", "", "chip") +
          btn("day:7", "Через неделю", "", "chip") +
          "</div>"
        : "") +
      ([
        "event",
        "task",
        "reminder",
        "document",
        "card",
        "person",
        "goal",
      ].includes(k)
        ? '<div class="two">' +
          field(
            ["document", "card"].includes(k)
              ? "Действует до"
              : k === "person"
                ? "День рождения"
                : k === "goal"
                  ? "Срок"
                  : "Дата",
            "date",
            a.date ||
              (k === "event"
                ? scope.tab === "month"
                  ? scope.day ||
                    (scope.month ? scope.month + "-01" : localDay())
                  : localDay()
                : k === "task" && scope.tab === "today"
                  ? localDay()
                  : ""),
            "date",
            ["event", "reminder"].includes(k) ? "required" : "",
          ) +
          (["event", "task", "reminder"].includes(k)
            ? field(
                "Время",
                "time",
                a.time || (k === "reminder" ? "09:00" : ""),
                "time",
              )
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
      (["task", "event"].includes(k)
        ? check("Напомнить в указанное время", "notify", a.notify) +
          "<small>При пустом времени напоминание придёт в 09:00.</small>"
        : k === "reminder"
          ? "<small>Часовой пояс · " +
            esc(a.reminderZone || pref.zone) +
            "</small>"
          : "") +
      (["task", "reminder"].includes(k)
        ? check("Выполнено", "done", a.done)
        : "") +
      (k === "note"
        ? '<div class="flex wrap">' +
          check("Закрепить", "pinned", a.pinned) +
          check(
            "В архиве",
            "archived",
            a.archived || (!r && scope.tab === "archive"),
          ) +
          "</div>"
        : "") +
      (k === "card"
        ? '<small class="secure">' +
          icons("lock-keyhole") +
          "Только карты лояльности. Изображение скрыто от ИИ. Не загружайте банковские карты.</small>"
        : check(
            "Личная запись, скрыть от ИИ",
            "private",
            r ? r.private : ["document", "car", "reminder"].includes(k),
          )) +
      '<button class="primary">Сохранить</button></form>',
  );
  const form = $("#edit");
  if (k === "card") bindPhoto(form, a.photo ? r.id : null, api);
  if (k === "inbox")
    form.elements.kind.onchange = () => {
      $(".choice-form")?.remove();
      $("#classify").innerHTML = directory.fields(form.elements.kind.value, {
        folder: form.elements.folder.value,
        category: form.elements.category.value,
      });
    };
  if (k === "note") {
    const area = form.elements.body;
    const measure = () =>
      ($("#chars").textContent =
        area.value.length.toLocaleString("ru") + " / 10 000");
    area.oninput = measure;
    measure();
    area.onkeydown = (e) => {
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.isComposing &&
        area.selectionStart === area.selectionEnd
      ) {
        const prev = area.value.slice(0, area.selectionStart).split("\n").pop();
        const mark = prev.match(/^(• |- \[[ xX]\] )/);
        if (mark) {
          e.preventDefault();
          if (mark[0] === prev)
            area.setRangeText(
              "",
              area.selectionStart - prev.length,
              area.selectionEnd,
              "end",
            );
          else
            area.setRangeText(
              "\n" + (prev.startsWith("•") ? "• " : "- [ ] "),
              area.selectionStart,
              area.selectionEnd,
              "end",
            );
          area.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    };
  }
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
      (a.kind === "note" ? library.noteMarkup(r) : esc(r.body)) +
      "</div>" +
      (a.photo && r.active
        ? '<button type="button" class="pass-photo" aria-label="Развернуть изображение карты" disabled>Загрузка изображения…</button><small>Нажмите на изображение для показа на весь экран</small>'
        : "") +
      (a.notify && r.active && (a.kind === "reminder" || a.kind === "task")
        ? btn(
            "tickModal:" + r.id,
            a.done ? "Вернуть" : "Отметить выполненным",
            "check",
            "link",
          )
        : "") +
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
      (a.kind === "note" && r.active
        ? btn(
            "archiveNote:" + r.id,
            a.archived ? "Вернуть" : "В архив",
            "archive",
            "link",
          )
        : "") +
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
  if (a.photo && r.active) await displayPhoto(modal, r.id, api);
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
  const { kind, reminderKey, reminderDue, reminderZone, ...data } = r.meta;
  const saved = await api("save", {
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
  return saved;
}
let navSeq = 0;
// Refresh after returning from Telegram, without overwriting open forms.
document.addEventListener("visibilitychange", async () => {
  const canRefresh = () =>
    !document.hidden &&
    page === "finance" &&
    !modal.open &&
    !pending &&
    !$(".loginbox") &&
    !$(".filters[open]") &&
    rows.length <= 80;
  if (!canRefresh()) return;
  const seq = navSeq,
    current = rows;
  try {
    const data = await api("list", { section: "finance", filter: selection });
    if (!canRefresh() || navSeq !== seq || current !== rows) return;
    accounts = data;
    rows = data.items;
    next = data.next;
    render();
  } catch (e) {
    if (canRefresh() && seq === navSeq) error(e);
  }
});
const backStack = [];
async function navigate(k, filter = {}, restore = false) {
  const seq = ++navSeq;
  modal.close();
  const previous = {
    page,
    scope: structuredClone(library.state()),
    filter: structuredClone(selection),
    thread,
    scroll: window.scrollY,
  };
  const data = await sectionData({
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
  library.reset();
  if (restore) Object.assign(library.state(), backStack.at(-1)?.scope);
  if (filter.flow) chartFlow = filter.flow;
  if (data.cars) accounts = data;
  if (data.notifications) notifications = data.notifications;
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
  if (op === "modelDefault")
    return changeModel(
      $("#model-settings"),
      { action: "default" },
      "Серверный DeepSeek подключён.",
    );
  if (op === "modelForget") {
    const provider = $("#model-connect")?.elements.provider.value;
    if (provider)
      return changeModel(
        $("#model-settings"),
        { action: "forget", provider },
        "Сохранённый ключ удалён.",
      );
    return;
  }
  const r =
    rows.find((row) => row.id === key) || extra.find((row) => row.id === key);
  switch (op) {
    case "calendarDay":
      library.state().day = library.state().day === key ? "" : key;
      return refreshResults();
    case "calendarMonth":
      library.state().month = key;
      library.state().day = "";
      return refreshResults();
    case "layout":
      library.toggleLayout();
      return render();
    case "scope":
      library.state().tab = key;
      return render();
    case "resetScope":
      library.reset();
      if (["event", "task"].includes(page)) library.state().tab = "all";
      return render();
    case "addChoice":
      return directory.start(key);
    case "cancelChoice":
      $(".choice-form")?.remove();
      return;
    case "acceptChoice": {
      pending = true;
      try {
        await directory.commit($("#modal form"));
        modal.querySelector(".err").textContent = "";
      } finally {
        pending = false;
      }
      return;
    }
    case "format":
      return library.format(key, $("#edit textarea"));
    case "day": {
      const d = new Date(localDay() + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + Number(key));
      $("#edit").elements.date.value = d.toISOString().slice(0, 10);
      modal.dataset.dirty = "true";
      return;
    }
    case "checkline": {
      if (!r?.active || r.meta.kind !== "note") return;
      const index = Number(action.split(":")[2]),
        lines = r.body.split("\n");
      lines[index] = lines[index].replace(/^- \[([ xX])\] /, (_, v) =>
        v === " " ? "- [x] " : "- [ ] ",
      );
      pending = true;
      try {
        const saved = await persist(r, { body: lines.join("\n") });
        return await act("source:" + saved.id);
      } finally {
        pending = false;
      }
    }
    case "pinNote":
      return persist(r, { pinned: !r.meta.pinned });
    case "archiveNote":
      modal.close();
      return persist(r, { archived: !r.meta.archived });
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
    case "financeSettings":
      return financeSettings();
    case "analytics":
      return showAnalytics();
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
      return swipeBack();
    case "retryTalk": {
      const prompt = rows.find((row) => row.id === r?.meta.parent);
      if (!prompt || !r.meta.requestKey) return;
      pending = true;
      try {
        notify("Повторяю запрос…");
        await api("talk", {
          thread,
          key: r.meta.requestKey,
          query: prompt.body,
          zone: pref.zone,
          retry: true,
        });
        await load();
        render();
      } finally {
        pending = false;
      }
      return;
    }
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
    case "tickModal":
      modal.close();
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
      const choices = await api("choices");
      for (const r of rows)
        if (r.meta.photo) r.image = (await api("photo", { id: r.id })).image;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              {
                version: 2,
                items: rows,
                settings: pref,
                book: accounts.book,
                choices,
              },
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
  if (form.photoLoading) throw Error("Дождитесь подготовки изображения.");
  if (form.querySelector(".choice-form")) await directory.commit(form);
  const data = Object.fromEntries(new FormData(form));
  if (form.id === "finance-settings") {
    await updateBook({ assistantAccess: data.assistantAccess === "on" });
    modal.close();
    return notify(
      data.assistantAccess
        ? "Доступ ассистента включён"
        : "Доступ ассистента выключен",
    );
  }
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
    form.elements.password.value = "";
    await api("access/password", { password: data.password });
    return boot();
  }
  if (form.id === "code-login") {
    await api("access/login", { code: data.code.trim() });
    return boot();
  }
  if (form.id === "settings") {
    await preferences({ ...pref, ...data });
    return notify("Настройки сохранены");
  }
  if (form.id === "model-connect") {
    form.elements.key.value = "";
    return changeModel(
      $("#model-settings"),
      {
        action: "connect",
        provider: data.provider,
        model: data.model.trim() || undefined,
        key: data.key.trim() || undefined,
      },
      "Модель подключена.",
    );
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
      await api("talk", { thread, key, query, zone: pref.zone });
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
    body.private =
      body.kind === "card" || body.kind === "finance" || !!data.private;
    if (body.kind === "card") body.image = form.photo;
    if (old?.private && !body.private) {
      if (!confirm("Разрешить передачу этой записи ИИ?")) return;
      body.share = true;
    }
    for (const k of ["pinned", "done", "former", "archived", "notify"])
      if (k in body) body[k] = true;
    for (const key of ["wallet", "folder", "category", "plate"])
      if (key in body) body[key] = body[key].trim();
    for (const k of [
      "time",
      "date",
      "folder",
      "category",
      "mileage",
      "progress",
      "vehicle",
      "wallet",
      "plate",
      "year",
    ])
      if (body[k] === "") delete body[k];
    if (body.notify || body.kind === "reminder") {
      if (!body.date) throw Error("Выберите дату напоминания.");
      body.zone = pref.zone;
    }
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
    try {
      await api("save", body);
    } catch (e) {
      if (e.status === 422 && (body.notify || body.kind === "reminder"))
        throw Error(
          "Укажите время напоминания в будущем. Проверьте часовой пояс в настройках.",
        );
      throw e;
    }
    modal.close();
    const calendarOpen =
      body.kind === "event" && library.state().tab === "month";
    library.reset();
    if (body.archived) library.state().tab = "archive";
    if (body.kind === "task" && body.done) library.state().tab = "done";
    if (body.kind === "event" && body.date < localDay())
      library.state().tab = "all";
    if (calendarOpen)
      Object.assign(library.state(), {
        tab: "month",
        month: body.date.slice(0, 7),
        day: body.date,
      });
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
    if (form.id === "login" || form.id === "code-login")
      form.querySelector(".err").textContent = e.message;
    else error(e);
  } finally {
    pending = false;
    button.disabled = false;
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "lib-query") {
    library.state().query = e.target.value;
    refreshResults();
  }
  if (
    modal.open &&
    e.target.closest("#edit,#wallet,#category,#finance-settings")
  )
    modal.dataset.dirty = "true";
  if (e.target.id === "filter")
    for (const row of document.querySelectorAll("main .record"))
      row.hidden = !row.textContent
        .toLowerCase()
        .includes(e.target.value.trim().toLowerCase());
});
document.addEventListener("keydown", (e) => {
  if (
    (e.ctrlKey || e.metaKey) &&
    e.key === "Enter" &&
    modal.open &&
    $("#edit") &&
    !e.isComposing
  ) {
    e.preventDefault();
    $("#edit").requestSubmit();
    return;
  }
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
  if ($(".lightbox")) return $(".lightbox").close();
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
// Pull-to-refresh: pulling down from the very top reloads the current section.
const pullEl = document.createElement("div");
pullEl.id = "pull";
pullEl.innerHTML =
  '<svg aria-hidden="true"><use href="/icons.svg#rotate-ccw"></use></svg>';
document.body.appendChild(pullEl);
const pull = { active: false, x: 0, y: 0, dist: 0 };
const PULL_READY = 70;
const pullReset = () => {
  pull.active = false;
  pull.dist = 0;
  pullEl.classList.remove("show", "ready");
  pullEl.style.transform = "";
};
document.addEventListener(
  "touchstart",
  (e) => {
    if (
      e.touches.length !== 1 ||
      window.scrollY > 0 ||
      modal.open ||
      pending ||
      !document.querySelector("main")
    ) {
      pull.active = false;
      return;
    }
    pull.active = true;
    pull.x = e.touches[0].clientX;
    pull.y = e.touches[0].clientY;
    pull.dist = 0;
  },
  { passive: true },
);
document.addEventListener(
  "touchmove",
  (e) => {
    if (!pull.active) return;
    const t = e.touches[0];
    const dx = t.clientX - pull.x;
    const dy = t.clientY - pull.y;
    if (window.scrollY > 0 || dy <= 0 || dy < Math.abs(dx)) {
      pullReset();
      return;
    }
    pull.dist = dy;
    if (e.cancelable) e.preventDefault();
    pullEl.classList.add("show");
    pullEl.classList.toggle("ready", dy >= PULL_READY);
    pullEl.style.transform =
      "translate(-50%, " + Math.min(dy * 0.5, 56) + "px)";
  },
  { passive: false },
);
document.addEventListener(
  "touchend",
  async () => {
    if (!pull.active) return;
    const dist = pull.dist;
    pullReset();
    if (dist < PULL_READY || pending) return;
    pending = true;
    pullEl.classList.add("show", "loading");
    pullEl.style.transform = "translate(-50%, 20px)";
    try {
      await load();
      render();
    } catch (e) {
      error(e);
    } finally {
      pending = false;
      pullReset();
      pullEl.classList.remove("loading");
    }
  },
  { passive: true },
);
document.addEventListener(
  "touchcancel",
  () => {
    pullReset();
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
const library = makeLibrary({
  esc,
  icons,
  icon,
  btn,
  symbol,
  options,
  sections,
  heading,
  record,
  empty,
  localDay,
  date,
  more,
});
const directory = directoryUI({ esc, options, icon, api, id, saveFinance });
document.addEventListener("change", (e) => {
  if (e.target.dataset.scope) {
    library.state()[e.target.dataset.scope] = e.target.value;
    refreshResults();
  }
});
modal.addEventListener("cancel", (e) => {
  e.preventDefault();
  swipeBack().catch(error);
});
modal.addEventListener("close", () => {
  if (!modal.open) modal.replaceChildren();
});
setInterval(async () => {
  const panel = $("#notifications");
  if (!panel || document.hidden || modal.open || pending) return;
  try {
    const result = await api("notifications");
    if (panel !== $("#notifications") || modal.open || pending) return;
    notifications = result;
    panel.outerHTML = notificationsCard(page === "home");
  } catch {
    // The existing panel stays available when the network is interrupted.
  }
}, 60000);
(async () => {
  const tg = window.Telegram?.WebApp;
  if (tg && tg.initData) {
    tg.ready();
    tg.expand();
    try {
      await fetch("/v1/access/telegram", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData: tg.initData }),
      });
    } catch {
      // Fall back to the one-time code login when auto-login is unavailable.
    }
  }
  boot();
})();
