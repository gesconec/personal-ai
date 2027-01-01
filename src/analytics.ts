import { Failure, secret, type Memory, type Row } from "./memory.js";
import {
  analyticsSnapshot,
  bankIn,
  selectBalances,
  namedWallet,
} from "./ledger.js";
import { type Localize } from "./assistant-actions.js";

const days = (iso: string, n: number) =>
  new Date(Date.parse(iso) + 86400000 * n).toISOString().slice(0, 10);
function calendar(today: string) {
  const month = today.slice(0, 7),
    first = month + "-01";
  const start = new Date(first);
  start.setUTCMonth(start.getUTCMonth() - 3);
  const history = start.toISOString().slice(0, 10);
  const prior = days(first, -1);
  const previous = prior.slice(0, 7);
  const end = new Date(first);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const last = end.toISOString().slice(0, 10);
  const compareDays = Math.min(
    Number(today.slice(-2)),
    Number(prior.slice(-2)),
  );
  return {
    today,
    month,
    first,
    history,
    previous,
    last,
    compareDays,
    remaining: Number(last.slice(-2)) - Number(today.slice(-2)) + 1,
  };
}
type Calendar = ReturnType<typeof calendar>;
function safe(x: number) {
  if (!Number.isSafeInteger(x)) throw new Failure(422);
  return x;
}
function sum<T>(list: T[], number: (item: T) => number) {
  return list.reduce((a, b) => safe(a + number(b)), 0);
}
function entry(r: Row) {
  const label = String(r.label).trim();
  const category = String(r.category);
  return {
    day: String(r.day),
    currency: String(r.currency),
    wallet: r.wallet == null ? null : String(r.wallet),
    minor: safe(Number(r.minor)),
    planned: !!r.planned,
    label: secret(label) ? "" : label,
    category: secret(category) ? "—" : category,
  };
}
type Entry = ReturnType<typeof entry>;
function groups(items: Entry[], key: (e: Entry) => string) {
  const result = new Map<string, Entry[]>();
  for (const row of items) {
    const name = key(row);
    const values = result.get(name) ?? [];
    values.push(row);
    result.set(name, values);
  }
  return result;
}
const cost = (e: Entry) => -e.minor;
const monthly = (rows: Entry[]) => ({
  spent: sum(rows, (e) => Math.max(0, -e.minor)),
  income: sum(rows, (e) => Math.max(0, e.minor)),
  count: rows.length,
});
const normalized = (e: Entry) =>
  e.label.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const generic =
  /^(?:расход|плат[её]ж|оплата|покупка|expense|payment|ხარჯი|გადახდა|другое|—)?$/iu;

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[i]
    : sorted[i - 1] + Math.round((sorted[i] - sorted[i - 1]) / 2);
}

function analyse(
  period: Calendar,
  currency: string,
  balance: number | null,
  all: Entry[],
) {
  const { today, first, month, previous, compareDays, remaining } = period;
  const plans = all.filter((e) => e.planned && e.minor < 0);
  const posted = all.filter((e) => !e.planned && e.day <= today);
  const expenses = posted.filter((e) => e.minor < 0);
  const history = expenses.filter((e) => e.day < first);
  const current = posted.filter((e) => e.day >= first);
  const prior = posted.filter((e) => e.day.startsWith(previous));
  const comparable = (e: Entry) => Number(e.day.slice(-2)) <= compareDays;
  const left = current.filter(comparable),
    right = prior.filter(comparable);
  const currentCosts = current.filter((e) => e.minor < 0);
  const priorGroups = groups(history, (e) => e.category);
  const unusual: {
    day: string;
    category: string;
    amount: number;
    typical: number;
  }[] = [];
  const changes: {
    category: string;
    spent: number;
    before: number;
    increase: number;
  }[] = [];
  const earlier = groups(
    right.filter((e) => e.minor < 0),
    (e) => e.category,
  );
  for (const [category, items] of groups(currentCosts, (e) => e.category)) {
    const spent = sum(items.filter(comparable), cost),
      before = sum(earlier.get(category) ?? [], cost);
    if (
      spent > 0 &&
      /^(?:Кафе и рестораны|Продукты|Развлечения|Подписки|Путешествия|Подарки|Одежда|Хобби|Такси|Доставка|Кофе|Dining|Entertainment|Groceries|Subscriptions|Shopping|Travel|Taxis?|გართობა|გამოწერები|ტაქსი)$/iu.test(
        category,
      )
    )
      changes.push({ category, spent, before, increase: spent - before });
    const samples = (priorGroups.get(category) ?? []).map(cost);
    if (samples.length < 5) continue;
    const typical = median(samples);
    const scatter = median(samples.map((x) => Math.abs(x - typical)));
    for (const row of items) {
      if (cost(row) > 2 * typical && cost(row) > typical + 3 * scatter)
        unusual.push({ day: row.day, category, amount: cost(row), typical });
    }
  }
  unusual.sort((a, b) => b.amount - a.amount);
  const focus = changes.sort(
    (a, b) => b.increase - a.increase || b.spent - a.spent,
  )[0];
  // A recurring *candidate* must appear exactly once in each of three
  // completed months. A current payment or explicit plan supersedes it.
  const recurring: {
    label: string;
    amount: number;
    state: "paid" | "planned" | "expected";
  }[] = [];
  const fixed = new Set<Entry>();
  const planNames = new Set(
    plans.map(normalized).filter((s) => !generic.test(s)),
  );
  const names = groups(
    expenses.filter((e) => !generic.test(normalized(e))),
    normalized,
  );
  for (const [name, items] of names) {
    const past = items.filter((e) => e.day < first);
    const covered = planNames.has(name);
    const monthlyPattern =
      past.length === 3 &&
      new Set(past.map((e) => e.day.slice(0, 7))).size === 3 &&
      past.every(
        (e) => e.minor === past[0].minor && e.category === past[0].category,
      );
    if (!monthlyPattern && !covered) continue;
    for (const e of items) fixed.add(e);
    if (!monthlyPattern) continue;
    const settled = items.some((e) => e.day.startsWith(month));
    recurring.push({
      label: past[0].label.slice(0, 64),
      amount: cost(past[0]),
      state: settled ? "paid" : covered ? "planned" : "expected",
    });
  }
  recurring.sort((a, b) => b.amount - a.amount);
  const expected = sum(recurring, (r) =>
    r.state === "expected" ? r.amount : 0,
  );
  const planned = sum(plans, cost);
  const overdue = sum(
    plans.filter((e) => e.day < today),
    cost,
  );
  const reserve = safe(planned + expected);
  const free = balance === null ? null : safe(balance - reserve);
  const daily =
    free === null ? null : Math.max(0, Math.floor(free / remaining));
  const unassigned = current.filter((e) => !e.wallet).length;
  // Start with the wallet balance, which already includes today's posted
  // expenses. For today only, subtract any unused part of the daily pace.
  const range = days(today, -30);
  const ordinary = expenses.filter((e) => !fixed.has(e));
  const completed = ordinary.filter((e) => e.day >= range && e.day < today);
  const spentToday = sum(
    ordinary.filter((e) => e.day === today),
    cost,
  );
  const enough =
    expenses.some((e) => e.day <= days(today, -14)) &&
    new Set(completed.map((e) => e.day)).size >= 5;
  const firstDay = expenses.reduce(
    (start, e) => (e.day < start ? e.day : start),
    today,
  );
  const sampleDays = Math.min(
    30,
    (Date.parse(today) - Date.parse(firstDay)) / 86400000,
  );
  const pace = enough
    ? safe(Math.round(sum(completed, cost) / sampleDays))
    : null;
  const variable =
    pace === null
      ? null
      : safe(pace * (remaining - 1) + Math.max(0, pace - spentToday));
  const forecast =
    free === null || variable === null ? null : safe(free - variable);
  return {
    currency,
    balance,
    planned,
    overdue,
    expected,
    free,
    daily,
    pace,
    variable,
    forecast,
    unassigned,
    current: monthly(current),
    previous: monthly(prior),
    matched: monthly(left),
    previousMatched: monthly(right),
    recurring: recurring.slice(0, 12),
    recurringCount: recurring.length,
    unusual: unusual.slice(0, 8),
    unusualCount: unusual.length,
    focus: focus ? { ...focus, example: Math.floor(focus.spent / 10) } : null,
  };
}

export async function analytics(
  m: Memory,
  today: string,
  scope: { wallet?: string; query?: string; assistant?: boolean } = {},
) {
  const period = calendar(today);
  const snapshot = await analyticsSnapshot(m, period.history, period.last);
  if (scope.assistant && !snapshot.book.assistantAccess) return null;
  const tooMany = snapshot.rows.length > 5000;
  const entries = tooMany ? [] : snapshot.rows.map(entry);
  const wallets = scope.wallet
    ? snapshot.balances.filter((b) => b.name === scope.wallet)
    : snapshot.balances;
  const selected = scope.query ? selectBalances(scope.query, wallets) : wallets;
  const perWallet =
    !!scope.wallet ||
    !!bankIn(scope.query ?? "") ||
    (!!scope.query && namedWallet(scope.query, wallets));
  const codes = new Set(selected.map((b) => b.currency));
  if (!perWallet) {
    const extra = [...new Set(entries.map((e) => e.currency))].map(
      (currency) => ({ currency, name: "", balance: 0, opening: 0 }),
    );
    for (const b of scope.query ? selectBalances(scope.query, extra) : extra)
      codes.add(b.currency);
  }
  const reports = tooMany
    ? []
    : [...codes].map((currency) => {
        const accounts = selected.filter((b) => b.currency === currency);
        const names = new Set(accounts.map((b) => b.name));
        const rows = entries.filter(
          (e) =>
            e.currency === currency &&
            (!perWallet || (e.wallet && names.has(e.wallet))),
        );
        return analyse(
          period,
          currency,
          accounts.length ? sum(accounts, (b) => b.balance) : null,
          rows,
        );
      });
  if (scope.assistant) {
    const [current] = await m.rows(
      "SELECT id FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='book' AND json_extract(body,'$.assistantAccess')=1 LIMIT 1",
    );
    if (!current || current.id !== snapshot.version) return null;
  }
  return { period, reports, tooMany, wallet: scope.wallet ?? null };
}

const modes = [
  "overview",
  "forecast",
  "daily",
  "unusual",
  "recurring",
  "compare",
  "saving",
] as const;
type Mode = (typeof modes)[number];
export function analyticsRequest(
  query: string,
  previous?: string,
): Mode | undefined {
  if (
    /(?:потратил|потрачено|уже заплатил|потратили|я трачу|я тратил|я заплатил|на счету сегодня|в среднем|выпива|воду|калори|интернет-трафик|лимит вызов|сколько раз|did i spend|how much do i spend|დავხარჯე)/iu.test(
      query,
    ) &&
    !/сравни|сэконом|необычн|нетипичн|compare|unusual/iu.test(query)
  )
    return;
  if (
    /(?:за (?:прошл|предыдущ)|в прошлом месяце|за год|за вс[её] время|в прошлом году|за (?:январ|феврал|март|апрел|май|июн|июл|август|сентябр|октябр|ноябр|декабр)|на отпуск|на поездку|сколько (?:дней|времени|часов)|\bhow many days|რამდენი დღე)/iu.test(
      query,
    ) &&
    !/сравни|compare|შეადარე/iu.test(query)
  )
    return;
  if (
    /^(?:что такое|как (?:считается|рассчитать|создать|составить)|объясни термин|what is a |define |რა არის )/iu.test(
      query,
    )
  )
    return;
  if (
    /^(?:добав|запиш|созда|спиш|переведи|запомн|напомни|если|поставь|оплатил|потратил|add |record |pay |remind |remember |if |შეახსენე|დაამატე)|(?:блокнот|заметк|вчера|позавчера|прошл\p{L}* год|на следующ\p{L}* месяц|кредит|курс |погод|крипт|инфляци|новост|на неделю|недел\p{L}* назад|yesterday|exchange rate|next month|გუშინ)|\d/iu.test(
      query,
    )
  )
    return;
  if (
    previous?.startsWith("analytics-") &&
    bankIn(query) &&
    /^(?:а |и |what about |and |და )/iu.test(query) &&
    query.length < 32
  ) {
    const mode = modes.find((s) => "analytics-" + s === previous);
    if (mode) return mode;
  }
  if (
    /финансов\p{L}* (?:аналитик|обзор|сводк|отч[её]т)|аналитик\p{L}* (?:моих |по )?финанс|проанализируй (?:мои )?(?:финансы|траты|расходы)(?: за (?:этот )?месяц)?[?! .]*$|financial (?:overview|analysis|summary)|ფინანსური (?:ანალიზი|მიმოხილვა)/iu.test(
      query,
    )
  )
    return "overview";
  if (
    /(?:дневн\p{L}*|ежедневн\p{L}*|суточн\p{L}*) (?:бюджет|лимит)|(?:бюджет|лимит) на (?:день|сегодня)|сколько.{0,26}(?:тратить|потратить|расходовать).{0,20}(?:в день|на день|ежедневно|каждый день|сегодня)|сколько.{0,15}(?:в день|сегодня|ежедневно).{0,24}(?:тратить|потратить|расходовать)|daily (?:budget|limit)|(?:spend|budget).{0,20}(?:per day|each day|a day|today)|დღიური ბიუჯეტ|დღეში რამდენი.{0,20}(?:ხარჯ|დახარჯ)|რამდენი.{0,20}დღეში/iu.test(
      query,
    )
  )
    return "daily";
  if (
    /финансовый прогноз|прогноз по счетам|financial forecast|რამდენი დამრჩება/iu.test(
      query,
    )
  )
    return "forecast";
  if (
    /прогноз.{0,24}(?:остат|денег|баланс|финанс|расход|трат|конец месяца)|(?:сколько|останется|хватит|остаток|баланс|деньги|средств|будет).{0,48}(?:к концу|на конец|до конца|в конце) (?:этого |текущего )?месяца|(?:end of (?:this |the )?month|month.end).{0,30}(?:balance|forecast)|(?:money|left|balance|spend|have).{0,45}end of (?:this |the )?month|თვის ბოლომდე|თვის ბოლოს/iu.test(
      query,
    )
  )
    return "forecast";
  if (
    /(?:аномальн|необычн|нетипичн|подозрительн|крупн)\p{L}* (?:траты|трат[аыу]?|расход|плат[её]ж|операци)|что (?:из )?необычного (?:в|среди) (?:моих )?(?:трат|расход)|(?:unusual|abnormal) (?:spending|payments|expenses)|უჩვეულო ხარჯ/iu.test(
      query,
    )
  )
    return "unusual";
  if (
    /(?:плат[её]жи|операции|траты|расходы|списания).{0,18}повторяются|(?:регулярн|повторяющ|ежемесячн|постоянн)\p{L}* (?:расход|плат[её]ж|трат|списан)|(?:какие|мои|покажи).{0,20}подписки|(?:recurring|repeating|monthly) (?:bills|payments|charges|expenses)|my subscriptions|რეგულარული გადახდ|ყოველთვიური (?:გადასახად|ხარჯ)/iu.test(
      query,
    )
  )
    return "recurring";
  if (
    /(?:сравни|сравнение|сравнить).{0,38}(?:прошл\p{L}*|предыдущ\p{L}*|два|этот|текущ\p{L}*) месяц|(?:сравни|сравнение).{0,25}(?:по месяцам|месяцы)|compare.{0,35}(?:this|last|previous) month|შეადარე.{0,30}თვე/iu.test(
      query,
    ) &&
    !/погод|продаж|цен[уы]|зарплат|авто|машин|бензин|такси|кафе|продукт/iu.test(
      query,
    )
  )
    return "compare";
  if (
    /(?:где|на ч[её]м|как|что).{0,30}(?:сэкономить|экономить|сократить расходы|урезать траты)|(?:советы|рекомендации) по экономии|(?:where|how).{0,25}(?:save money|cut spending)|რაზე.{0,20}დავზოგო/iu.test(
      query,
    )
  )
    return "saving";
}

export function analyticsAnswer(
  data: NonNullable<Awaited<ReturnType<typeof analytics>>>,
  mode: Mode,
  t: Localize,
) {
  const { period: p, reports } = data;
  if (data.tooMany)
    return t(
      "За период больше 5000 операций. Полный расчёт недоступен.",
      "More than 5,000 entries. Full analysis unavailable.",
      "5000-ზე მეტი ოპერაციაა. ანალიზი მიუწვდომელია.",
    );
  if (!reports.length)
    return t(
      "Нет данных по выбранным счетам или валюте.",
      "No matching accounts or transactions.",
      "მონაცემები ვერ მოიძებნა.",
    );
  const output = [
    t("📊 Финансы на ", "📊 Finances on ", "📊 ფინანსები ") +
      p.today +
      (data.wallet && !secret(data.wallet) ? " · " + data.wallet : ""),
  ];
  for (const r of reports.slice(0, 4)) {
    const money = (v: number) => (v / 100).toFixed(2) + " " + r.currency;
    const lines: string[] = [];
    const all = mode === "overview";
    if (all || mode === "forecast" || mode === "daily") {
      if (r.free === null || r.daily === null || r.balance === null)
        lines.push(
          t(
            "Нет остатка по счетам",
            "No account balance",
            "ანგარიშის ნაშთი არ არის",
          ) +
            " · " +
            r.currency,
        );
      else {
        if (mode !== "daily")
          lines.push(
            r.forecast === null
              ? t(
                  "Недостаточно истории для прогноза.",
                  "Not enough history to forecast.",
                  "პროგნოზისთვის ისტორია არასაკმარისია.",
                )
              : t("🔮 Прогноз на ", "🔮 Estimate for ", "🔮 პროგნოზი ") +
                  p.last +
                  " · " +
                  money(r.forecast),
          );
        lines.push(
          t("На счетах", "Balance", "ნაშთი") + " · " + money(r.balance),
        );
        if (r.planned)
          lines.push(
            t(
              "Платежи до конца месяца",
              "Bills through month-end",
              "გეგმური გადასახადები",
            ) +
              " · " +
              money(r.planned),
          );
        if (r.expected)
          lines.push(
            t(
              "Возможные повторные платежи",
              "Likely recurring bills",
              "სავარაუდო გადახდები",
            ) +
              " · " +
              money(r.expected),
          );
        if ((r.planned || r.expected) && mode !== "daily")
          lines.push(
            t("После резерва", "After reserves", "რეზერვის შემდეგ") +
              " · " +
              money(r.free),
          );
        if (r.free < 0)
          lines.push(
            (r.planned || r.expected
              ? t(
                  "⚠️ На платежи не хватает ",
                  "⚠️ Shortfall on bills ",
                  "⚠️ გადასახადებისთვის აკლია ",
                )
              : t(
                  "⚠️ Отрицательный остаток · ",
                  "⚠️ Negative balance · ",
                  "⚠️ უარყოფითი ნაშთი · ",
                )) + money(-r.free),
          );
        if (mode !== "daily" && r.variable !== null)
          lines.push(
            t(
              "Ожидаемые прочие траты",
              "Other expected spending",
              "სხვა სავარაუდო ხარჯი",
            ) +
              " · " +
              money(r.variable),
          );
        lines.push(
          t("На день", "Per day", "დღეში") +
            " · " +
            money(r.daily) +
            " (" +
            t(
              "дней, включая сегодня —",
              "days including today",
              "დღე დღევანდელის ჩათვლით",
            ) +
            " " +
            p.remaining +
            ")",
        );
      }
    }
    if (all || mode === "compare") {
      const a = r.matched,
        b = r.previousMatched;
      lines.push(
        t(
          "С начала каждого месяца по " + p.compareDays + "-е число",
          "Each month through day " + p.compareDays,
          "თითოეული თვის პირველი " + p.compareDays + " დღე",
        ),
      );
      for (const [month, totals] of [
        [p.previous, b],
        [p.month, a],
      ] as const)
        lines.push(
          month +
            " · " +
            (totals.count
              ? "↑ " + money(totals.income) + "  ↓ " + money(totals.spent)
              : t("нет записей", "no records", "ჩანაწერები არ არის")),
        );
      if (a.count && b.count)
        lines.push(
          t("Разница расходов", "Spending change", "ხარჯის ცვლილება") +
            " · " +
            (a.spent > b.spent ? "+" : "") +
            money(a.spent - b.spent),
        );
    }
    if (mode === "recurring" || (all && r.recurringCount)) {
      lines.push(
        t(
          "🔁 Похожие ежемесячные платежи",
          "🔁 Possible recurring payments",
          "🔁 სავარაუდო ყოველთვიური გადასახადები",
        ) +
          " · " +
          r.recurringCount,
      );
      for (const x of r.recurring.slice(0, all ? 1 : 6))
        lines.push(
          x.label +
            " · " +
            money(x.amount) +
            " · " +
            (x.state === "paid"
              ? t("оплачено", "paid", "გადახდილი")
              : x.state === "planned"
                ? t("в плане", "planned", "დაგეგმილი")
                : t("возможно повторится", "expected", "სავარაუდო")),
        );
      if (!r.recurringCount)
        lines.push(
          t(
            "Ищу одинаковый платёж в каждом из трёх прошлых месяцев.",
            "Requires the same payment in three consecutive months.",
            "საჭიროა სამი თვის ერთნაირი გადახდა.",
          ),
        );
    }
    if (mode === "unusual" || (all && r.unusualCount)) {
      lines.push(
        t(
          "🔎 Нетипичные расходы",
          "🔎 Unusual expenses",
          "🔎 უჩვეულო ხარჯები",
        ) +
          " · " +
          r.unusualCount,
      );
      for (const x of r.unusual.slice(0, all ? 1 : 5))
        lines.push(
          x.day +
            " · " +
            x.category +
            " · " +
            money(x.amount) +
            t(" при обычных ", " vs typical ", " ჩვეულებრივ ") +
            money(x.typical),
        );
      if (!r.unusualCount)
        lines.push(
          t(
            "Для сравнения нужны пять прошлых трат одной категории.",
            "At least five earlier expenses per category required.",
            "საჭიროა ამ კატეგორიის ხუთი წინა ხარჯი.",
          ),
        );
    }
    if (mode === "saving" || (all && r.focus)) {
      const x = r.focus;
      if (x && x.example) {
        if (x.before && x.increase > 0)
          lines.push(
            x.category +
              t(" · рост на ", " · up ", " · ზრდა ") +
              money(x.increase),
          );
        lines.push(
          t(
            "Снижение расходов на 10% в категории «",
            "Cutting 10% from “",
            "10%-ით ნაკლები ხარჯი კატეგორიაში „",
          ) +
            x.category +
            t("» дало бы ", "” would save ", "“ დაზოგავდა ") +
            money(x.example) +
            ".",
        );
      } else
        lines.push(
          t(
            "Пока мало данных для оценки экономии.",
            "Insufficient spending data.",
            "მონაცემები არასაკმარისია.",
          ),
        );
    }
    if (r.unassigned)
      lines.push(
        t(
          "⚠️ Операции без счёта не меняют остаток. Их за месяц ",
          "⚠️ Unassigned entries do not update balances. This month · ",
          "⚠️ ანგარიშის გარეშე ოპერაციები ნაშთს არ ცვლის · ",
        ) + r.unassigned,
      );
    output.push(lines.join("\n"));
  }
  if (reports.length > 4)
    output.push(
      t(
        "Остальные валюты доступны в приложении.",
        "More currencies in the app.",
        "სხვა ვალუტები აპშია.",
      ),
    );
  if (["daily", "forecast", "overview"].includes(mode))
    output.push(
      t(
        "Будущие доходы не учтены. Лимит на день рассчитан после резерва на платежи.",
        "Excludes future income. Daily amount is after reserving bills.",
        "მომავალი შემოსავალი არ შედის. დღიური თანხა ითვალისწინებს გადასახადებს.",
      ),
    );
  return output.join("\n\n");
}
