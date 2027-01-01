export function analyticsPanel(data, code, { money, esc }) {
  const { period: p, reports } = data;
  const r = reports.find((item) => item.currency === code) || reports[0];
  if (data.tooMany)
    return "<p>За период больше 5 000 операций. Расчёт по неполным данным отключён.</p>";
  if (!r)
    return '<p class="soft">Добавьте счёт или операцию, чтобы увидеть аналитику.</p>';
  const fmt = (v) => esc(money(v, r.currency));
  const line = (name, value, cls = "") =>
    '<div class="insight-row"><span>' +
    name +
    '</span><strong class="' +
    cls +
    '">' +
    value +
    "</strong></div>";
  const amount = (n, v) => line(n, fmt(v), v < 0 ? "debit" : "");
  const day = (s) => s.split("-").reverse().join(".");
  const month = (m) =>
    new Intl.DateTimeFormat("ru", { month: "long", timeZone: "UTC" }).format(
      new Date(m + "-01"),
    );
  const hero =
    r.balance == null
      ? '<p class="soft">Добавьте счёт для расчёта бюджета и прогноза.</p>'
      : '<div class="insight-hero"><span>' +
        (r.forecast === null
          ? "После резерва на платежи"
          : "Прогноз на " + day(p.last)) +
        "</span>" +
        '<strong class="' +
        ((r.forecast ?? r.free) < 0 ? "debit" : "") +
        '">' +
        fmt(r.forecast ?? r.free) +
        "</strong>" +
        "<div>" +
        line("Бюджет на день", fmt(r.daily)) +
        "<small>До конца месяца, включая сегодня · " +
        p.remaining +
        " дн.</small></div></div>" +
        (r.free < 0
          ? '<p class="debit">' +
            (r.planned || r.expected
              ? "На платежи не хватает " + fmt(-r.free) + "."
              : "Остаток отрицательный. Проверьте начальный баланс и операции.") +
            "</p>"
          : "") +
        (r.forecast === null
          ? "<small>Для прогноза нужны 14 дней истории и расходы хотя бы в 5 разных днях за последние 30 дней.</small>"
          : "") +
        '<details><summary>Как получились эти суммы</summary><div class="insight-list">' +
        amount("Остаток на счетах", r.balance) +
        amount("Платежи до конца месяца", r.planned) +
        (r.overdue ? amount("Из них просрочено", r.overdue) : "") +
        amount("Возможные регулярные платежи", r.expected) +
        amount("После резерва", r.free) +
        (r.pace !== null
          ? amount("Средние прочие расходы за день", r.pace) +
            amount("Прочие расходы до конца месяца", r.variable)
          : "") +
        "<small>На день доступен остаток после резерва, разделённый на число дней до конца месяца. В прогнозе вычтены и обычные расходы по темпу последних 30 дней. Уже потраченное сегодня учтено. Будущие доходы не прибавляются.</small></div></details>";
  const max = Math.max(r.previousMatched.spent, r.matched.spent, 1);
  const bar = (name, row, css) =>
    "<div>" +
    line(esc(name), row.count ? fmt(row.spent) : "Нет записей") +
    '<div class="insight-track"><i class="' +
    css +
    '" style="width:' +
    Math.min(100, (row.spent * 100) / max) +
    '%"></i></div></div>';
  const diff = r.matched.spent - r.previousMatched.spent;
  const compare =
    "<section><h3>Расходы по месяцам</h3><small>С начала каждого месяца по " +
    p.compareDays +
    "-е число</small>" +
    bar(month(p.previous), r.previousMatched, "prior") +
    bar(month(p.month), r.matched, "current") +
    (r.matched.count && r.previousMatched.count
      ? line(
          diff > 0
            ? "Рост расходов"
            : diff < 0
              ? "Снижение расходов"
              : "Без изменений",
          fmt(Math.abs(diff)),
          diff > 0 ? "debit" : diff < 0 ? "credit" : "",
        )
      : "") +
    '<details><summary>Доходы и расходы за весь период</summary><div class="insight-list">' +
    [
      [p.previous, r.previous],
      [p.month, r.current],
    ]
      .map(
        ([m, row]) =>
          "<b>" +
          esc(month(m)) +
          (m === p.month ? " · по " + day(p.today) : "") +
          "</b>" +
          (row.count
            ? amount("Доходы", row.income) +
              amount("Расходы", row.spent) +
              amount("Разница", row.income - row.spent)
            : "<small>Нет записей</small>"),
      )
      .join("") +
    "</div></details></section>";
  const unusual =
    "<section><h3>Нетипичные расходы · " +
    r.unusualCount +
    "</h3>" +
    (r.unusual.length
      ? r.unusual
          .map((x) =>
            line(
              esc(x.category) +
                "<small>" +
                day(x.day) +
                " · обычно " +
                fmt(x.typical) +
                "</small>",
              fmt(x.amount),
              "debit",
            ),
          )
          .join("")
      : "<small>Скачков не обнаружено или пока мало данных. Сравниваем с пятью и более тратами в категории за три прошлых месяца.</small>") +
    (r.unusualCount > r.unusual.length
      ? "<small>Показаны 8 крупнейших.</small>"
      : "") +
    "</section>";
  const recurring =
    "<section><h3>Регулярные платежи · " +
    r.recurringCount +
    "</h3>" +
    r.recurring
      .map((x) =>
        line(
          esc(x.label) +
            "<small>" +
            {
              paid: "Оплачено в этом месяце",
              planned: "Есть в плане",
              expected: "Возможен повтор",
            }[x.state] +
            "</small>",
          fmt(x.amount),
        ),
      )
      .join("") +
    (r.recurringCount > r.recurring.length
      ? "<small>Показаны 12 крупнейших.</small>"
      : "") +
    "<small>Ищем одинаковые по названию, сумме и категории расходы, которые встречались раз в месяц три месяца подряд.</small></section>";
  const f = r.focus;
  const suggestion = f?.example
    ? '<section class="insight-tip"><h3>Где можно сэкономить</h3><p>«' +
      esc(f.category) +
      "» · " +
      fmt(f.spent) +
      " за сравниваемый период. Если сократить эти расходы на 10%, останется ещё <b>" +
      fmt(f.example) +
      "</b>.</p></section>"
    : "";
  return (
    hero +
    (r.unassigned
      ? '<p class="soft">Операций без счёта в этом месяце · ' +
        r.unassigned +
        ". Они входят в доходы и расходы, но не меняют остатки счетов.</p>"
      : "") +
    compare +
    suggestion +
    recurring +
    unusual
  );
}

const colors = [
  "#7866dc",
  "#16aa96",
  "#ed865a",
  "#558fdf",
  "#dc6695",
  "#e3b445",
  "#5aaec6",
  "#9162ba",
  "#73b369",
  "#df685d",
];
const symbols = new Map(
  Object.entries({
    Продукты: "🛒",
    "Кафе и рестораны": "☕",
    Жильё: "🏠",
    "Коммунальные услуги": "💡",
    Транспорт: "🚌",
    Топливо: "⛽",
    "Замена масла": "🛢️",
    Ремонт: "🔧",
    Запчасти: "⚙️",
    Страхование: "🛡️",
    Техосмотр: "🔍",
    Парковка: "🅿️",
    Здоровье: "💊",
    Одежда: "👕",
    Развлечения: "🎬",
    Связь: "📱",
    Образование: "📚",
    Путешествия: "✈️",
    Подарки: "🎁",
    Подписки: "🔁",
    Зарплата: "💼",
    Премия: "🏆",
    Подработка: "💻",
    Бизнес: "🏢",
    Проценты: "📈",
    Продажи: "🏷️",
    Возврат: "↩️",
  }),
);
export function badge(name) {
  return (
    '<span class="badge" aria-hidden="true">' +
    (symbols.get(name) || name.match(/^\p{L}/u)?.[0].toUpperCase() || "◈") +
    "</span>"
  );
}

export function financeCharts({
  accounts,
  selection,
  flow,
  day,
  esc,
  money,
  btn,
}) {
  const incoming = flow === "in",
    amount = incoming ? "income" : "spent",
    title = incoming ? "Доходы" : "Расходы";
  const totals = accounts.totals.length
    ? accounts.totals
    : [
        {
          income: 0,
          spent: 0,
          currency:
            selection.denomination || accounts.balances[0]?.currency || "GEL",
          entries: 0,
        },
      ];
  return totals
    .map((t) => {
      const fmt = (v) => esc(money(v, t.currency));
      const categories = incoming ? accounts.incomes : accounts.expenses;
      const labels = accounts.book[flow];
      const frequent = categories
        .filter((c) => c.currency === t.currency && labels.includes(c.category))
        .map((c) => c.category);
      const shortcuts = [...new Set([...frequent, ...labels])]
        .slice(0, 8)
        .map((name, i) =>
          btn(
            "preset:" + flow + ":" + t.currency + ":" + labels.indexOf(name),
            badge(name),
            "",
            "preset pos" + i,
            (incoming ? "Доход" : "Расход") + " · " + name,
          ),
        )
        .join("");
      const total = t[amount];
      let rank = 0,
        offset = 0,
        arcs = "",
        legend = "";
      categories.forEach((group, index) => {
        if (group.currency !== t.currency) return;
        const part = (100 * group[amount]) / total;
        const color = colors[rank++ % colors.length];
        const action = "slice:" + index;
        const label =
          part < 0.1
            ? "<0,1"
            : part.toLocaleString("ru", { maximumFractionDigits: 1 });
        const chosen =
          group.category === selection.category &&
          flow === selection.flow &&
          t.currency === selection.denomination;
        const gap = part === 100 ? 0 : Math.min(0.45, part * 0.08);
        arcs += `<circle data-act="${action}" cx="60" cy="60" r="50" pathLength="100" stroke="${color}" stroke-dasharray="${part - gap} 100" stroke-dashoffset="-${offset}" class="${chosen ? "chosen" : ""}"><title>${esc(group.category)} · ${fmt(group[amount])}</title></circle>`;
        offset += part;
        legend += btn(
          action,
          `<svg aria-hidden="true" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" stroke="none" fill="${color}"/></svg>${badge(group.category)}<span>${esc(group.category)}</span><small>${esc(label)}%</small><b>${fmt(group[amount])}</b>`,
          "",
          "portion" + (chosen ? " chosen" : ""),
        );
      });
      const tab = (code, text, value, tone) =>
        btn(
          "chart:" + code,
          `<span>${text}</span><b class="${tone}">${fmt(value)}</b>`,
          "",
          "flow" + (flow === code ? " current" : ""),
        );
      const trend = monthsChart(
        accounts.months,
        t.currency,
        selection.month || day.slice(0, 7),
        fmt,
        btn,
      );
      return `<section class="card balance">
 <div class="between"><small>${selection.month ? selection.month.split("-").reverse().join(".") : "За всё время"} · ${esc(t.currency)}</small><small>Операций · ${t.entries}</small></div>
 <div class="flowtabs">${tab("out", "Расходы", t.spent, "debit")}${tab("in", "Доходы", t.income, "credit")}</div>
 <div class="breakdown"><div class="dial">${shortcuts}<div class="wheel">
 <svg viewBox="0 0 120 120" aria-label="${title} по категориям" role="img"><circle cx="60" cy="60" r="50" class="track"/>${arcs}</svg>
 <div><small>Итог за период</small><h2>${fmt(t.income - t.spent)}</h2></div></div></div>
 <div class="portions">${legend || `<p class="soft">${incoming ? "Доходов" : "Расходов"} за этот период пока нет.</p>`}</div></div>
 <div class="quickcash">${btn("entry:out:" + t.currency, "− Расход", "", "outgo")}${btn("entry:in:" + t.currency, "+ Доход", "", "earn")}</div>
 ${trend}</section>`;
    })
    .join("");
}
function monthsChart(months, currency, end, fmt, btn) {
  const series = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(end + "-01T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() - 5 + i);
    const month = d.toISOString().slice(0, 7);
    return {
      month,
      label: d.toLocaleString("ru", { month: "short", timeZone: "UTC" }),
      spent: 0,
      income: 0,
      ...months.find((m) => m.currency === currency && m.month === month),
    };
  });
  const max = Math.max(...series.flatMap((v) => [v.spent, v.income]));
  if (!max) return "";
  return (
    '<details><summary>Доходы и расходы за 6 месяцев</summary><div class="bars">' +
    series
      .map((v) => {
        const bar = (val, x, fill) =>
          `<rect x="${x}" width="14" height="${(90 * val) / max}" y="${96 - (90 * val) / max}" rx="3" fill="${fill}" stroke="none"/>`;
        return btn(
          "month:" + v.month,
          `<svg viewBox="0 0 40 100" aria-hidden="true">${bar(v.spent, 4, "#de6376")}${bar(v.income, 22, "#18a486")}</svg><small>${v.label}</small>`,
          "",
          "",
          v.month + " · Расходы " + fmt(v.spent) + " · Доходы " + fmt(v.income),
        );
      })
      .join("") +
    '</div><small><span class="debit">● Расходы</span>　<span class="credit">● Доходы</span> · Нажмите на месяц для отчёта</small></details>'
  );
}
