// Section-specific rendering is kept separate from navigation and API requests.
export function makeLibrary({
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
}) {
  let state = {},
    layout = "grid";
  const reset = () => (state = {});
  const today = () => localDay();
  const formatDay = (d) => (d ? d.split("-").reverse().join(".") : "");
  const plain = (s) => s.replace(/^#{1,3} |^[-*] \[[ xX]\] |\*\*/gm, "");
  const fold = (s) => s.normalize("NFKC").toLowerCase().replaceAll("ё", "е");
  function noteMarkup(r) {
    const rich = (s) =>
      esc(s).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    return r.body
      .split("\n")
      .map((line, i) => {
        const match = line.match(/^- \[([ xX])\] (.*)$/);
        if (match) {
          const done = match[1] !== " ";
          return r.active
            ? btn(
                "checkline:" + r.id + ":" + i,
                rich(match[2]),
                done ? "circle-check" : "circle",
                "note-check" + (done ? " checked" : ""),
              )
            : (done ? "☑ " : "☐ ") + rich(match[2]);
        }
        return line.startsWith("# ")
          ? "<h3>" + rich(line.slice(2)) + "</h3>"
          : rich(line);
      })
      .join("\n");
  }
  function noteBar() {
    return (
      '<div class="note-tools">' +
      btn("format:header", "Aa", "", "icon", "Заголовок") +
      btn("format:bold", "<strong>Ж</strong>", "", "icon", "Полужирный") +
      icon("format:bullet", "list", "Список") +
      icon("format:check", "list-checks", "Чек-лист") +
      '<small id="chars"></small></div>'
    );
  }
  function format(type, area) {
    let start = area.selectionStart,
      end = area.selectionEnd,
      text = area.value;
    if (type === "bold") {
      const phrase = text.slice(start, end) || "текст";
      area.setRangeText("**" + phrase + "**", start, end, "end");
      area.setSelectionRange(start + 2, start + 2 + phrase.length);
    } else {
      start = text.lastIndexOf("\n", start - 1) + 1;
      const prefix = { header: "# ", bullet: "• ", check: "- [ ] " }[type];
      const lines = text.slice(start, end).split("\n");
      const remove = lines.every((s) => s.startsWith(prefix));
      area.setRangeText(
        lines
          .map((s) => (remove ? s.slice(prefix.length) : prefix + s))
          .join("\n"),
        start,
        end,
        "end",
      );
    }
    area.focus();
    area.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function tags(r) {
    return [r.meta.folder, r.meta.category]
      .filter(Boolean)
      .map(
        (v, i) =>
          '<span class="tag">' +
          (i === 0 && r.meta.folder ? icons("folder-open") : "") +
          esc(v) +
          "</span>",
      )
      .join("");
  }
  function entry(k, r) {
    const m = r.meta;
    const [first, ...rest] = r.body.split("\n");
    const head = esc(k === "note" ? plain(first) : first);
    const tail = esc(rest.join(" ").slice(0, 220));
    const expiry = m.date
      ? (m.date < today() ? "Истекла " : "До ") + formatDay(m.date)
      : "";
    if (k === "card") {
      const color =
        Array.from(first).reduce((v, c) => v + c.codePointAt(0), 0) % 5;
      return `<article class="pass tint${color}"><button type="button" data-act="view:${r.id}" class="pass-face">
 <span class="pass-top">${icons("credit-card")}<span>${esc(m.category || "Карта лояльности")}</span>${m.photo ? icons("qr-code") : ""}</span>
 <b>${head}</b><span class="pass-bottom"><span>${esc(m.folder || expiry || "Личная карта")}</span><span>${m.photo ? "Показать код" : "Открыть"} ${icons("chevron-right")}</span></span>
 </button></article>`;
    }
    if (k === "note") {
      const checks = r.body.match(/^- \[[ xX]\] /gm) || [];
      const progress = checks.length
        ? '<span class="check-count">' +
          icons("list-checks") +
          checks.filter((x) => x[3] !== " ").length +
          " из " +
          checks.length +
          "</span>"
        : "";
      return `<article class="card note-tile ${m.pinned ? "pinned" : ""}"><div class="note-meta"><small>${date(r.created, { day: "numeric", month: "short", year: "numeric" })}</small>${progress}${r.private ? icons("lock-keyhole") : ""}${icon("pinNote:" + r.id, "pin", m.pinned ? "Открепить" : "Закрепить")}</div>
 <button class="note-open" data-act="view:${r.id}"><b>${head}</b>${tail ? "<span>" + esc(plain(rest.join("\n")).slice(0, 200)) + "</span>" : ""}</button>
 <div class="tile-foot">${tags(r)}${icon("edit:" + r.id, "pencil", "Изменить")}</div></article>`;
    }
    if (k === "car") return "";
    if (k === "task" || k === "event") {
      const done = !!m.done;
      const due = m.date === today() ? "Сегодня" : formatDay(m.date);
      const status =
        !done && m.date < today() && k === "task"
          ? " overdue"
          : m.date === today()
            ? " now"
            : "";
      const when = [due, m.time?.slice(0, 5)].filter(Boolean).join(" · ");
      return `<div class="agenda-row ${done ? "done" : ""}">${k === "task" ? btn("tick:" + r.id, "", done ? "circle-check" : "circle", "tick " + (m.priority || ""), "Изменить статус") : symbol(k)}
 <button class="abstract" data-act="view:${r.id}"><b>${head}</b><span class="tile-foot">${tags(r)}${m.priority === "high" ? '<span class="debit">Важно</span>' : ""}</span></button>
 <span class="when${status}">${when}</span>${icon("edit:" + r.id, "pencil", "Изменить")}</div>`;
    }
    if (["document", "person", "goal"].includes(k)) {
      const initials = first
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => Array.from(w)[0])
        .join("")
        .toUpperCase();
      const info =
        k === "document" && m.date
          ? (m.date < today() ? "Срок истёк " : "Действует до ") +
            formatDay(m.date)
          : formatDay(m.date);
      return `<article class="card tile"><div class="between">${k === "person" ? '<span class="avatar">' + esc(initials) + "</span>" : symbol(k)}${icon("edit:" + r.id, "pencil", "Изменить")}</div><button class="note-open" data-act="view:${r.id}"><b>${head}</b>${tail ? "<span>" + tail + "</span>" : ""}
 ${k === "goal" ? '<span class="progressline"><progress max="100" value="' + (m.progress || 0) + '"></progress><b>' + (m.progress || 0) + "%</b></span>" : ""}
 ${info ? '<small class="' + (k === "document" && m.date < today() ? "debit" : "") + '">' + info + "</small>" : ""}</button><div class="tile-foot">${tags(r)}</div></article>`;
    }
    return record(r);
  }
  function toolbar(k, list) {
    const select = (key, label) => {
      const names = [
        ...new Set(list.map((r) => r.meta[key]).filter(Boolean)),
      ].sort((a, b) => a.localeCompare(b, "ru"));
      if (!names.length && !state[key]) return "";
      return (
        '<select aria-label="' +
        label +
        '" data-scope="' +
        key +
        '">' +
        options([["", label], ...names.map((v) => [v, v])], state[key]) +
        "</select>"
      );
    };
    return `<div class="library-tools"><label class="library-search">${icons("search")}<input id="lib-query" type="search" placeholder="Поиск в разделе" aria-label="Поиск в разделе" value="${esc(state.query)}"></label>
 ${select("folder", "Все папки")}${select("category", "Все категории")}
 ${k === "note" ? icon("layout", layout === "grid" ? "list" : "grid-2x2", layout === "grid" ? "Список" : "Плитки") : ""}</div>`;
  }
  function scopes(k, list) {
    const groups = {
      note: [
        ["", "Все заметки"],
        ["pinned", "Закреплённые"],
        ["archive", "Архив"],
      ],
      task: [
        ["", "Активные"],
        ["today", "Сегодня"],
        ["late", "Просроченные"],
        ["done", "Готовые"],
        ["all", "Все"],
      ],
      event: [
        ["", "Расписание"],
        ["today", "Сегодня"],
        ["month", "Месяц"],
        ["all", "Все"],
      ],
      goal: [
        ["", "Все цели"],
        ["active", "В процессе"],
        ["done", "Достигнуты"],
      ],
      car: [
        ["", "Все машины"],
        ["active", "В собственности"],
        ["former", "Прежние"],
      ],
      document: [
        ["", "Все документы"],
        ["soon", "Срок до 30 дней"],
        ["late", "Просроченные"],
      ],
      card: [
        ["", "Все карты"],
        ["photo", "С изображением"],
      ],
    }[k];
    if (!groups) return "";
    return (
      '<div class="segments">' +
      groups
        .map(([key, title]) =>
          btn(
            "scope:" + key,
            title,
            "",
            (state.tab || "") === key ? "selected" : "",
          ),
        )
        .join("") +
      "</div>"
    );
  }
  function fits(k, r) {
    const m = r.meta,
      t = state.tab || "";
    if (
      (state.folder && m.folder !== state.folder) ||
      (state.category && m.category !== state.category)
    )
      return false;
    if (
      state.query &&
      !fold(
        [r.body, m.folder, m.category, m.date, m.plate, m.year].join(" "),
      ).includes(fold(state.query.trim()))
    )
      return false;
    if (k === "note")
      return t === "archive"
        ? m.archived
        : !m.archived && (t !== "pinned" || m.pinned);
    if (k === "task")
      return (
        t === "all" ||
        (t === "done"
          ? m.done
          : !m.done &&
            (t === "today"
              ? m.date === today()
              : t === "late"
                ? m.date < today()
                : true))
      );
    if (k === "event")
      return (
        t === "all" ||
        (t === "today"
          ? m.date === today()
          : t === "month"
            ? m.date?.startsWith(state.month || today().slice(0, 7))
            : m.date >= today())
      );
    if (k === "goal" && t) return (m.progress === 100) === (t === "done");
    if (k === "car" && t) return !!m.former === (t === "former");
    if (k === "card" && t) return !!m.photo;
    if (k === "document" && t)
      return t === "late"
        ? m.date < today()
        : m.date >= today() &&
            Date.parse(m.date) - Date.parse(today()) <= 30 * 86400000;
    return true;
  }
  function monthGrid(events) {
    const month = state.month || today().slice(0, 7);
    const first = new Date(month + "-01T00:00:00Z");
    const shift = (amount) => {
      const d = new Date(first);
      d.setUTCMonth(first.getUTCMonth() + amount);
      return d.toISOString().slice(0, 7);
    };
    const start = (first.getUTCDay() + 6) % 7;
    const last = new Date(first);
    last.setUTCMonth(first.getUTCMonth() + 1, 0);
    const counts = new Map();
    for (const { meta } of events)
      counts.set(meta.date, 1 + (counts.get(meta.date) || 0));
    const days = Array.from({ length: last.getUTCDate() }, (_, index) => {
      const iso = month + "-" + String(index + 1).padStart(2, "0");
      const count = counts.get(iso);
      return btn(
        "calendarDay:" + iso,
        String(index + 1) + (count ? "<i></i>" : ""),
        "",
        "day" +
          (state.day === iso ? " selected" : "") +
          (today() === iso ? " today" : ""),
        formatDay(iso) + " · Событий " + (count || 0),
      );
    });
    const title = first.toLocaleString("ru", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    return (
      '<section class="card month-grid"><div class="between">' +
      (month > "0001-01"
        ? icon("calendarMonth:" + shift(-1), "arrow-left", "Предыдущий месяц")
        : "<span></span>") +
      btn(
        "calendarMonth:" + today().slice(0, 7),
        esc(title),
        "",
        "month-name",
        "Вернуться к текущему месяцу",
      ) +
      (month < "9999-12"
        ? icon("calendarMonth:" + shift(1), "arrow-right", "Следующий месяц")
        : "<span></span>") +
      '</div><div class="dates">' +
      ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]
        .map((day) => "<small>" + day + "</small>")
        .join("") +
      "<span></span>".repeat(start) +
      days.join("") +
      "</div>" +
      (state.day
        ? '<div class="between day-actions">' +
          btn("calendarDay:" + state.day, "Весь месяц", "", "link") +
          btn(
            "new:event",
            "Событие · " + formatDay(state.day).slice(0, 5),
            "plus",
            "chip",
          ) +
          "</div>"
        : "") +
      "</section>"
    );
  }
  function present(k, list, vehicles) {
    if (!list.length && k !== "event")
      return (
        '<div class="card empty-results">' +
        symbol(k) +
        "<h2>" +
        sections[k][0] +
        "</h2>" +
        empty(k) +
        "</div>" +
        more()
      );
    const matched = list.filter((r) => fits(k, r));
    const monthView = k === "event" && state.tab === "month";
    const shown =
      monthView && state.day
        ? matched.filter((r) => r.meta.date === state.day)
        : matched;
    const grid = ["note", "goal", "person", "document", "card"].includes(k);
    const ctrl = monthView ? monthGrid(matched) : "";
    return (
      ctrl +
      '<div class="result-info"><small>Показано ' +
      shown.length +
      " из " +
      list.length +
      "</small>" +
      (Object.values(state).some(Boolean)
        ? btn("resetScope", "Сбросить", "x", "link")
        : "") +
      "</div>" +
      (shown.length
        ? k === "car"
          ? vehicles(shown)
          : '<div id="results" class="' +
            (grid
              ? "tiles kind-" +
                k +
                (k === "note" && layout === "list" ? " rows" : "")
              : "card") +
            '">' +
            shown.map((r) => entry(k, r)).join("") +
            "</div>"
        : '<div class="card empty-results">' +
          icons("search") +
          "<h3>Нет подходящих записей</h3>" +
          (k === "event" && (!list.length || monthView)
            ? btn("new:event", "Создать событие", "plus", "link")
            : btn("resetScope", "Показать все", "", "link")) +
          "</div>") +
      more()
    );
  }
  function screen(k, list, vehicles) {
    const label = sections[k][2];
    return (
      heading(sections[k][0], btn("new:" + k, label, "plus", "primary")) +
      (list.length
        ? toolbar(k, list) + scopes(k, list)
        : k === "event"
          ? scopes(k, list)
          : "") +
      '<div id="section-list">' +
      present(k, list, vehicles) +
      "</div>"
    );
  }
  return {
    screen,
    present,
    reset,
    state: () => state,
    toggleLayout() {
      layout = layout === "grid" ? "list" : "grid";
    },
    noteMarkup,
    noteBar,
    format,
  };
}
