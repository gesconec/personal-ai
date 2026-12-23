const defaultsBySection = {
  note: ["Идеи", "Списки", "Дневник", "Планы", "Ссылки"],
  memory: ["Факты", "Предпочтения", "События"],
  person: ["Семья", "Друзья", "Коллеги", "Услуги"],
  goal: ["Финансы", "Здоровье", "Развитие", "Путешествия"],
  task: ["Дом", "Работа", "Покупки", "Здоровье"],
  event: ["Встречи", "Дни рождения", "Поездки", "Личные дела"],
  car: ["Легковой", "Внедорожник", "Мотоцикл", "Грузовой"],
  document: ["Личные", "Автомобиль", "Договоры", "Страхование", "Гарантии"],
  card: ["Магазины", "Аптеки", "Кафе", "АЗС", "Спорт", "Транспорт"],
  inbox: ["Мысли", "Поручения", "На потом"],
};
const createValue = "\uE000new";
export function directoryUI({ esc, options, icon, api, id, saveFinance }) {
  let directory = [];
  const fold = (s) => s.normalize("NFKC").trim().toLowerCase();
  async function refresh() {
    directory = await api("choices");
  }
  function selectItems(labels, value, empty = "Выбрать") {
    const unique = new Map();
    for (const n of [value, ...labels])
      if (n && !unique.has(fold(n))) unique.set(fold(n), n);
    return options(
      [
        ...(empty ? [["", empty]] : []),
        ...[...unique.values()].map((v) => [v, v]),
        [createValue, "＋ Создать…"],
      ],
      value,
    );
  }
  function picker(label, name, values, value, empty, params = "") {
    return `<div class="picker"><label>${label}<select name="${name}" ${params}>${selectItems(values, value, empty)}</select></label>${icon("addChoice:" + name, "plus", "Создать · " + label.toLowerCase())}</div>`;
  }
  function fields(kind, a = {}) {
    const data = directory.filter((c) => c.section === kind);
    const values = (field) =>
      data.filter((c) => c.field === field).map((c) => c.name);
    return (
      picker(
        "Папка",
        "folder",
        [...values("folder"), "Личное", "Работа", "Семья"],
        a.folder,
        "Без папки",
      ) +
      picker(
        "Категория",
        "category",
        [...values("category"), ...(defaultsBySection[kind] || [])],
        a.category,
        "Без категории",
      )
    );
  }
  function start(name) {
    const form = document.querySelector("#modal form");
    const select = form.elements.namedItem(name);
    const existing = form.querySelector(".choice-form");
    if (existing) {
      existing.querySelector("input").focus();
      return;
    }
    const node = select.closest(".picker");
    const zone = document.createElement("div");
    const finance = form.dataset.kind === "finance";
    const label =
      name === "currency"
        ? "Код валюты"
        : name === "wallet"
          ? "Новый счёт"
          : name === "folder" && !finance
            ? "Новая папка"
            : "Новая категория";
    zone.className = "choice-form";
    zone.dataset.name = name;
    zone.innerHTML = `<label>${label}<input type="text" autocomplete="off" maxlength="${name === "currency" ? 3 : name === "wallet" ? 64 : 80}" placeholder="${name === "currency" ? "GEL" : "Название"}" required></label>${icon("acceptChoice", "check", "Добавить")}${icon("cancelChoice", "x", "Отмена")}`;
    const grid = node.closest(".two") || node;
    grid.after(zone);
    const input = zone.querySelector("input");
    input.oninput = () => input.setCustomValidity("");
    input.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        zone.remove();
        select.focus();
      }
      if (e.key === "Enter") {
        e.preventDefault();
        zone.querySelector("button").click();
      }
    };
    input.focus();
  }
  async function commit(form) {
    const zone = form.querySelector(".choice-form");
    if (!zone) return;
    const name = zone.dataset.name,
      select = form.elements.namedItem(name);
    const input = zone.querySelector("input");
    let value = input.value.trim();
    if (name === "currency") value = value.toUpperCase();
    if (
      !value ||
      value === createValue ||
      (name === "currency" && !/^[A-Z]{3}$/.test(value))
    ) {
      input.setCustomValidity(
        name === "currency"
          ? "Введите три латинские буквы"
          : "Введите название",
      );
      input.reportValidity();
      throw Error("Проверьте название.");
    }
    const match = [...select.options].find(
      (o) => fold(o.value) === fold(value),
    );
    if (!match) {
      if (form.dataset.kind === "finance" || name === "currency") {
        await saveFinance(form, name, value);
      } else {
        const section =
          form.elements.namedItem("kind")?.value || form.dataset.kind;
        await api("choice", { section, field: name, name: value, key: id() });
        directory.push({ section, field: name, name: value });
      }
      if (!zone.isConnected) return;
      select.add(new Option(value, value), select.options.length - 1);
    }
    select.value = match?.value || value;
    zone.remove();
    select.focus();
    select.dispatchEvent(new Event("change", { bubbles: true }));
    form.closest("dialog").dataset.dirty = "true";
  }
  document.addEventListener("focusin", (e) => {
    if (e.target.matches(".picker select"))
      e.target.dataset.before = e.target.value;
  });
  document.addEventListener(
    "change",
    (e) => {
      const el = e.target;
      if (!el.matches(".picker select")) return;
      if (el.value === createValue) {
        el.value = el.dataset.before || "";
        start(el.name);
      } else el.dataset.before = el.value;
    },
    true,
  );
  return {
    picker,
    fields,
    refresh,
    start,
    commit,
    selectItems,
    clear() {
      directory = [];
    },
  };
}
