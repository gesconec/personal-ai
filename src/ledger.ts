import { z } from "zod";
import { type Memory, uuid, Failure, secret } from "./memory.js";

const accountName = z.string().trim().min(1).max(64);
const currencyCode = z.string().regex(/^[A-Z]{3}$/);
export const filters = z.strictObject({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  vehicle: uuid.optional(),
  wallet: accountName.optional(),
  category: z.string().max(80).optional(),
  flow: z.enum(["in", "out"]).optional(),
  denomination: currencyCode.optional(),
});
const unique = (names: string[]) =>
  new Set(names.map((s) => s.normalize("NFKC").toLowerCase())).size ===
  names.length;
const labels = z
  .array(z.string().trim().min(1).max(80))
  .max(100)
  .refine(unique);
const bookSchema = z
  .strictObject({
    out: labels,
    in: labels,
    assistantAccess: z.boolean().optional(),
    openings: z
      .array(
        z.strictObject({
          name: accountName,
          currency: currencyCode,
          opening: z.number().int().min(-1e12).max(1e12),
        }),
      )
      .max(80)
      .refine((xs) => unique(xs.map((x) => x.currency + " " + x.name))),
  })
  .refine((v) => JSON.stringify(v).length <= 12000);
const standard = {
  out: [
    "Продукты",
    "Кафе и рестораны",
    "Жильё",
    "Коммунальные услуги",
    "Транспорт",
    "Топливо",
    "Замена масла",
    "Ремонт",
    "Запчасти",
    "Страхование",
    "Техосмотр",
    "Парковка",
    "Здоровье",
    "Одежда",
    "Развлечения",
    "Связь",
    "Образование",
    "Путешествия",
    "Подарки",
    "Подписки",
    "Другое",
  ],
  in: [
    "Зарплата",
    "Премия",
    "Подработка",
    "Бизнес",
    "Проценты",
    "Продажи",
    "Подарки",
    "Возврат",
    "Другое",
  ],
};
const bookQuery =
  "SELECT id,body FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='book' LIMIT 1";
export async function saveBook(m: Memory, data: unknown) {
  const { value, key, version } = z
    .strictObject({ key: uuid, version: uuid.nullable(), value: bookSchema })
    .parse(data);
  const [old] = await m.rows(bookQuery);
  if ((old?.id ?? null) !== version) throw new Failure(409);
  return m.save(
    {
      key: version ? "book." + key : "book.initial",
      body: JSON.stringify(value),
      private: true,
    },
    version,
    JSON.stringify({ kind: "book" }),
  );
}
const transactions =
  " FROM messages WHERE active=1 AND owner_id='local' AND json_extract(meta,'$.kind')='finance'";
const vehicle = "json_extract(meta,'$.vehicle')";
const wallet = "json_extract(meta,'$.wallet')";
const destination = "json_extract(meta,'$.toWallet')";
const amount = "json_extract(meta,'$.minor')";
const currency = "json_extract(meta,'$.currency')";
const day = "coalesce(json_extract(meta,'$.date'),substr(created,1,10))";
const category =
  "coalesce(nullif(json_extract(meta,'$.folder'),''),'Без категории')";
const posted = " AND coalesce(json_extract(meta,'$.scheduled'),0)=0";
const cashflow =
  posted + " AND " + destination + " IS NULL AND " + amount + "<>0";

export function asksFinance(query: string) {
  if (
    /^(?:что такое|объясни (?:термин|понятие)|what is (?:a |an )?|define\b|რა არის )/iu.test(
      query,
    )
  )
    return false;
  return /финанс|расход|доход|трат(?:ы|ам|ил|ит|ишь)|остат(?:ок|к)|баланс|бюджет|плат[её]ж|сколько (?:у меня )?(?:денег|на сч[её]те|на карте|на картах|в кошельке|на руках)|сколько у меня осталось|сколько .{0,15}(?:заработа|ушло|стоила)|движение денег|\b(?:finances?|expenses?|spend|spent|spending|income|earnings|balances?|payments?|budget|ledger)\b|ფინანს|ხარჯ|დავხარჯ|შემოსავალ|ნაშთ|ბალანს|გადასახად|ბიუჯეტ/iu.test(
    query,
  );
}

export const financeActionDraft = z.strictObject({
  amount: z.number().positive().max(1e10),
  currency: currencyCode.nullable(),
  direction: z.enum(["in", "out"]),
  account: accountName.nullable(),
  category: z.string().trim().min(1).max(80).nullable(),
  note: z.string().trim().min(1).max(240),
  date: z.iso.date().nullable(),
});
export type FinanceActionDraft = z.infer<typeof financeActionDraft>;
export type FinancePlanner = (input: {
  query: string;
  now: string;
  zone: string;
  accounts: { name: string; currency: string }[];
  categories: { in: string[]; out: string[] };
}) => Promise<FinanceActionDraft | null>;

export function financeActionRequest(query: string) {
  if (/[?？]\s*$/.test(query)) return false;
  if (
    /^(?:сколько|како[йея]|почему|зачем|когда|где|что|how|what|why|when|where|რა|რამდენი|რატომ)/iu.test(
      query,
    )
  )
    return false;
  if (/\bне\s+(?:добавляй|вноси|записывай|трать)/iu.test(query)) return false;
  return (
    /(?:добав|внес|запиш|записал|начисл|получил|заработал|потратил|оплатил|купил|заплатил|отдал|положил|снял|вернул|\badd\b|\bspent\b|\bspend\b|\bpaid\b|\bpay\b|\bbought\b|\bbuy\b|\bearned\b|\breceived\b|\bdeposit\b|დამატ|დავხარჯ|გადავიხად|მივიღ)/iu.test(
      query,
    ) && /\d/.test(query)
  );
}

const currencyWords: [RegExp, string][] = [
  [/лари|ლარი|\bGEL\b|₾/iu, "GEL"],
  [/доллар|\bUSD\b|\$/iu, "USD"],
  [/рубл|\bRUB\b|₽/iu, "RUB"],
  [/евро|\bEUR\b|€/iu, "EUR"],
  [/гривн|\bUAH\b|₴/iu, "UAH"],
  [/драм|\bAMD\b/iu, "AMD"],
  [/фунт|\bGBP\b|£/iu, "GBP"],
  [/тенге|\bKZT\b/iu, "KZT"],
  [/злот|\bPLN\b/iu, "PLN"],
  [/лир|\bTRY\b/iu, "TRY"],
];
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, name: string) =>
  new RegExp(
    "(?:^|[^\\p{L}\\p{N}])" + escapeRegExp(name) + "(?:$|[^\\p{L}\\p{N}])",
    "iu",
  ).test(text);

function parseFinanceSegment(
  text: string,
  accounts: { name: string; currency: string }[],
  categories: { in: string[]; out: string[] },
  today: string,
  carry: { direction: "in" | "out"; currency: string | null } | null,
): FinanceActionDraft | null {
  const amountText = text.match(/\d+(?:[.,]\d{1,2})?/)?.[0];
  const amount = amountText ? Number(amountText.replace(",", ".")) : null;
  if (amount == null) return null;
  const currencyHit = currencyWords.find(([re]) => re.test(text));
  const currencyText = currencyHit ? text.match(currencyHit[0])?.[0] : null;
  const direction =
    /расход|потратил|оплатил|купил|заплатил|отдал|снял|spent|paid|bought|withdraw|დავხარჯ|გადავიხად/iu.test(
      text,
    )
      ? "out"
      : (carry?.direction ?? "in");
  const knownAccount =
    accounts
      .filter((a) => mentions(text, a.name.normalize("NFKC")))
      .sort((a, b) => b.name.length - a.name.length)[0] ?? null;
  let accountName = knownAccount?.name ?? null;
  if (!accountName) {
    const candidate =
      text.match(/(?:раздел|счёт|счет|account)\s+([\p{L}\p{N}_-]+)/iu)?.[1] ??
      text.match(/(?:на|to)\s+([A-Z][\p{L}\p{N}_-]*)/u)?.[1] ??
      null;
    const isCategory =
      candidate &&
      [...categories.in, ...categories.out].some(
        (c) =>
          c.normalize("NFKC").toLowerCase() ===
          candidate.normalize("NFKC").toLowerCase(),
      );
    if (candidate && !isCategory) accountName = candidate;
  }
  const currency =
    currencyHit?.[1] ?? carry?.currency ?? knownAccount?.currency ?? null;
  const labels = direction === "in" ? categories.in : categories.out;
  const category =
    labels
      .filter((c) => mentions(text, c.normalize("NFKC")))
      .sort((a, b) => b.length - a.length)[0] ?? null;
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ?? null;
  const dayWord = text.match(/вчера|сегодня|yesterday|today|გუშინ|დღეს/iu)?.[0];
  let date = iso;
  if (!date && dayWord) {
    const day = new Date(today + "T12:00:00Z");
    if (/вчера|yesterday|გუშინ/iu.test(dayWord))
      day.setUTCDate(day.getUTCDate() - 1);
    date = day.toISOString().slice(0, 10);
  }
  const verb = text.match(
    /(?:добавь|добавить|внеси|внести|запиши|записать|начисли|получил|заработал|потратил|оплатил|купил|заплатил|отдал|положил|снял|вернул|\badd\b|\bspent\b|\bpaid\b|\bbought\b|\bearned\b|\breceived\b|დამატე|დავხარჯე|გადავიხადე|მივიღე)/iu,
  )?.[0];
  let note = text;
  for (const part of [
    amountText,
    currencyText,
    accountName,
    category,
    iso,
    dayWord,
    verb,
  ])
    if (part)
      note = note.replace(
        new RegExp(escapeRegExp(part.normalize("NFKC")), "iu"),
        " ",
      );
  note =
    note
      .replace(
        /(?:^|\s)(?:на|в|раздел|счёт|счет|to|from|on|for|into)(?=\s|$)/giu,
        " ",
      )
      .replace(/\s{2,}/g, " ")
      .trim()
      .slice(0, 240) || (direction === "in" ? "Доход" : "Расход");
  const parsed = financeActionDraft.safeParse({
    amount,
    currency,
    direction,
    account: accountName,
    category,
    note,
    date,
  });
  return parsed.success ? parsed.data : null;
}

export async function interpretFinanceAction(
  query: string,
  now: number,
  zone: string,
  accounts: { name: string; currency: string }[],
  categories: { in: string[]; out: string[] },
  planner?: FinancePlanner,
): Promise<FinanceActionDraft | null> {
  const text = query.normalize("NFKC");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
    now,
  );
  const local = parseFinanceSegment(text, accounts, categories, today, null);
  if (planner && (!local || (!local.currency && !local.account))) {
    try {
      const parsed = await planner({
        query,
        now: today,
        zone,
        accounts: accounts.map(({ name, currency }) => ({ name, currency })),
        categories,
      });
      if (parsed) {
        const model = financeActionDraft.parse(parsed);
        if (!local) return model;
        return financeActionDraft.parse({
          amount: local.amount,
          currency: local.currency ?? model.currency,
          direction: local.direction,
          account: local.account ?? model.account,
          category: local.category ?? model.category,
          note: model.note || local.note,
          date: local.date ?? model.date,
        });
      }
    } catch {
      // Local parsing remains available without the model.
    }
  }
  return local;
}

export async function interpretFinanceActions(
  query: string,
  now: number,
  zone: string,
  accounts: { name: string; currency: string }[],
  categories: { in: string[]; out: string[] },
  planner?: FinancePlanner,
): Promise<FinanceActionDraft[]> {
  const text = query.normalize("NFKC");
  const segments = text
    .split(/\s+(?:и|and|плюс|plus)\s+|\s*[,;]\s*/iu)
    .filter((s) => /\d/.test(s));
  if (segments.length <= 1) {
    const single = await interpretFinanceAction(
      query,
      now,
      zone,
      accounts,
      categories,
      planner,
    );
    return single ? [single] : [];
  }
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
    now,
  );
  const drafts: FinanceActionDraft[] = [];
  let carry: { direction: "in" | "out"; currency: string | null } | null = null;
  for (const segment of segments) {
    const draft = parseFinanceSegment(
      segment,
      accounts,
      categories,
      today,
      carry,
    );
    if (draft) {
      drafts.push(draft);
      carry = { direction: draft.direction, currency: draft.currency };
    }
  }
  return drafts;
}

const monthNames = [
  "январ|january|იანვარ",
  "феврал|february|თებერვალ",
  "март|march|მარტ",
  "апрел|april|აპრილ",
  "ма[йяе]|\\bmay\\b|მაის",
  "июн|june|ივნის",
  "июл|july|ივლის",
  "август|august|აგვისტ",
  "сентябр|september|სექტემბერ",
  "октябр|october|ოქტომბერ",
  "ноябр|november|ნოემბერ",
  "декабр|december|დეკემბერ",
];

function financialPeriod(query: string, today: string) {
  const explicit = query.match(
    /\b\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?\b/g,
  );
  if (explicit?.length) return [...new Set(explicit)].slice(0, 4);
  if (/за вс[её] время|all.time|ყველა დრო/iu.test(query)) return [];
  const year = query.match(/\b(?:19|20)\d\d\b/)?.[0];
  const months = monthNames.flatMap((name, index) =>
    new RegExp("(?:^|[^\\p{L}])(?:" + name + ")", "iu").test(query)
      ? [String(index + 1).padStart(2, "0")]
      : [],
  );
  if (months.length)
    return months.slice(0, 4).map((month) => {
      const recentYear =
        Number(today.slice(0, 4)) - Number(month > today.slice(5, 7));
      return (year ?? String(recentYear)) + "-" + month;
    });
  if (year) return [year];
  if (/сегодня|\btoday\b|დღეს/iu.test(query)) return [today];
  const previous = new Date(today + "T12:00:00Z");
  if (/вчера|\byesterday\b|გუშინ/iu.test(query)) {
    previous.setUTCDate(previous.getUTCDate() - 1);
    return [previous.toISOString().slice(0, 10)];
  }
  if (/прошл[ыо].{0,8}месяц|last month|გასულ თვე/iu.test(query)) {
    previous.setUTCDate(0);
    const last = previous.toISOString().slice(0, 7);
    return /сравни|compare|შეადარ/iu.test(query)
      ? [last, today.slice(0, 7)]
      : [last];
  }
  return [today.slice(0, 7)];
}

export async function financialContext(m: Memory, query: string, zone: string) {
  const [config] = await m.rows(bookQuery);
  if (
    !config ||
    !bookSchema.parse(JSON.parse(String(config.body))).assistantAccess
  )
    return null;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
    m.now(),
  );
  const { bookVersion, balances, payments } = await garage(m);
  if (bookVersion !== config.id) return null;

  const periods = financialPeriod(query, today);
  const args = periods.map((period) => period + "%");
  const scope =
    transactions +
    (periods.length
      ? " AND (" + periods.map(() => day + " LIKE ?").join(" OR ") + ")"
      : "");
  const periodColumn = periods.length
    ? `CASE ${periods.map(() => `WHEN ${day} LIKE ? THEN ?`).join(" ")} END`
    : "'all'";
  const groupArgs = periods.flatMap((period) => [period + "%", period]);
  const sums = `sum(max(${amount},0)) AS income,-sum(min(${amount},0)) AS spent`;
  const [totals, categories, accounts, recent] = await m.store.batch([
    [
      `SELECT ${periodColumn} AS period,${currency} AS currency,${sums} ${scope} ${cashflow} GROUP BY 1,2 ORDER BY 1,2`,
      ...groupArgs,
      ...args,
    ],
    [
      `SELECT ${periodColumn} AS period,${currency} AS currency,${category} AS category,${sums} ${scope} ${cashflow} GROUP BY 1,2,3 ORDER BY spent DESC,income DESC LIMIT 81`,
      ...groupArgs,
      ...args,
    ],
    [
      `SELECT ${periodColumn} AS period,${currency} AS currency,${wallet} AS account,${sums} ${scope} ${cashflow} AND ${wallet} IS NOT NULL GROUP BY 1,2,3 ORDER BY spent DESC,income DESC LIMIT 81`,
      ...groupArgs,
      ...args,
    ],
    [
      `SELECT ${day} AS date,${currency} AS currency,${amount} AS amount,${category} AS category,${wallet} AS account,${destination} AS transferTo,substr(body,1,240) AS note ${scope} ${posted} ORDER BY ${day} DESC,rowid DESC LIMIT 20`,
      ...args,
    ],
  ]);
  const [current] = await m.rows(bookQuery);
  if (config.id !== current?.id) return null;
  const money = (minor: unknown) => {
    if (!Number.isSafeInteger(minor)) throw new Failure(422);
    return (Number(minor) / 100).toFixed(2);
  };
  const safeText = (value: unknown) => {
    if (value == null) return null;
    return secret(String(value)) ? null : value;
  };
  const displayTotals = ({
    income,
    spent,
    ...row
  }: Record<string, unknown>) => ({
    ...row,
    period: row.period,
    currency: row.currency,
    income: money(income),
    spent: money(spent),
    net: money(Number(income) - Number(spent)),
  });
  return {
    today,
    periods,
    totals: totals.map(displayTotals),
    categoryTotals: categories
      .slice(0, 80)
      .map((row) =>
        displayTotals({ ...row, category: safeText(row.category) }),
      ),
    accountTotals: accounts
      .slice(0, 80)
      .map((row) => displayTotals({ ...row, account: safeText(row.account) })),
    breakdownTruncated: categories.length > 80 || accounts.length > 80,
    balances: balances.slice(0, 80).map((b) => ({
      account: safeText(b.name),
      currency: b.currency,
      balance: money(b.balance),
    })),
    payments: payments.slice(0, 20).map((p) => ({
      date: p.date,
      label: safeText(p.label),
      currency: p.currency,
      amount: money(-Number(p.minor)),
    })),
    recent: recent.map((r) => ({
      ...r,
      amount: money(r.amount),
      note: safeText(r.note),
      category: safeText(r.category),
      account: safeText(r.account),
      transferTo: safeText(r.transferTo),
    })),
  };
}
function nextDate(date: string, months: number) {
  const d = new Date(date + "T00:00:00Z"),
    original = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(original, d.getUTCDate()));
  return d.toISOString().split("T")[0];
}
export async function garage(m: Memory) {
  const [cars, costs, flows, config, services, payments] = await m.store.batch([
    [
      "SELECT coalesce(json_extract(meta,'$.assetId'),id) AS vehicle,substr(body,1,120) AS label,json_extract(meta,'$.mileage') AS mileage,json_extract(meta,'$.former') AS former FROM messages WHERE active=1 AND owner_id='local' AND json_extract(meta,'$.kind')='car' ORDER BY rowid DESC",
    ],
    [
      `SELECT ${vehicle} AS vehicle,${currency} AS currency,-sum(${amount}) AS spent,max(json_extract(meta,'$.mileage')) AS odometer,max(${day}) AS latest,count(*) AS entries ${transactions} ${posted} AND ${vehicle} IS NOT NULL GROUP BY 1,2 ORDER BY 2`,
    ],
    [
      `WITH movements AS (SELECT ${wallet} AS source,${destination} AS target,${currency} AS currency,${amount} AS delta ${transactions} ${posted} AND ${amount}<>0)
    SELECT name,currency,sum(delta) AS delta FROM (
      SELECT source AS name,currency,delta FROM movements WHERE source IS NOT NULL
      UNION ALL SELECT target,currency,-delta FROM movements WHERE target IS NOT NULL
    ) GROUP BY 1,2 ORDER BY 1,2`,
    ],
    [bookQuery],
    [
      `SELECT * FROM (SELECT id,${vehicle} AS vehicle,${category} AS category,${day} AS date,json_extract(meta,'$.mileage') AS mileage,json_extract(meta,'$.intervalMonths') AS months,json_extract(meta,'$.intervalKm') AS km,
    row_number() OVER(PARTITION BY ${vehicle},${category} ORDER BY ${day} DESC,rowid DESC) AS position ${transactions} AND json_extract(meta,'$.service')=1) WHERE position=1 AND (months IS NOT NULL OR km IS NOT NULL) ORDER BY date`,
    ],
    [
      `SELECT id,substr(body,1,100) AS label,${day} AS date,${amount} AS minor,${currency} AS currency,${wallet} AS wallet ${transactions} AND json_extract(meta,'$.scheduled')=1 ORDER BY date,rowid`,
    ],
  ]);
  const book = config[0]
    ? bookSchema.parse(JSON.parse(String(config[0].body)))
    : { ...standard, openings: [] };
  const balances = book.openings.map((o) => ({ ...o, balance: o.opening }));
  for (const f of flows) {
    const name = String(f.name),
      currency = String(f.currency);
    let b = balances.find((v) => v.name === name && v.currency === currency);
    if (!b) {
      b = { name, currency, opening: 0, balance: 0 };
      balances.push(b);
    }
    b.balance += Number(f.delta);
    if (!Number.isSafeInteger(b.balance)) throw new Failure(422);
  }
  return {
    book,
    standard,
    bookVersion: config[0]?.id ?? null,
    balances,
    payments,
    cars: cars.map((car) => {
      const history = costs.filter((c) => c.vehicle === car.vehicle);
      const readings = [car.mileage, ...history.map((c) => c.odometer)]
        .filter((x) => x != null)
        .map(Number);
      const maintenance = services
        .filter((s) => s.vehicle === car.vehicle)
        .map((s) => ({
          id: s.id,
          category: s.category,
          date: s.date,
          dueDate: s.months ? nextDate(String(s.date), Number(s.months)) : null,
          targetMileage: s.km ? Number(s.mileage) + Number(s.km) : null,
        }));
      return {
        ...car,
        history,
        maintenance,
        odometer: readings.length ? Math.max(...readings) : null,
      };
    }),
    wallets: [
      ...new Set([
        ...balances.map((b) => b.name),
        ...payments.filter((p) => p.wallet).map((p) => String(p.wallet)),
      ]),
    ].sort(),
  };
}
export async function ledger(
  m: Memory,
  filter: z.infer<typeof filters>,
  offset = 0,
) {
  const args: string[] = [];
  let where = transactions;
  if (filter.vehicle) {
    where += " AND " + vehicle + "=?";
    args.push(filter.vehicle);
  }
  if (filter.wallet) {
    where += " AND (" + wallet + "=? OR " + destination + "=?)";
    args.push(filter.wallet, filter.wallet);
  }
  const sums = `sum(max(${amount},0)) AS income,-sum(min(${amount},0)) AS spent`;
  const trend = `SELECT ${currency} AS currency,substr(${day},1,7) AS month,${sums} ${where} ${cashflow} GROUP BY 1,2 ORDER BY 2 DESC`;
  const trendArgs = [...args];
  if (filter.month) {
    where += " AND substr(" + day + ",1,7)=?";
    args.push(filter.month);
  }
  let detail = where;
  const params = [...args];
  if (filter.category) {
    detail += cashflow + " AND " + category + "=?";
    params.push(filter.category);
    if (filter.flow)
      detail += " AND " + amount + (filter.flow === "in" ? ">0" : "<0");
    if (filter.denomination) {
      detail += " AND " + currency + "=?";
      params.push(filter.denomination);
    }
  }
  const [entries, totals, groups, months] = await m.store.batch([
    [
      `SELECT id,body,created,private,revision,active,meta ${detail} ORDER BY ${day} DESC,rowid DESC LIMIT 81 OFFSET ?`,
      ...params,
      offset,
    ],
    [
      `SELECT ${currency} AS currency,${sums},count(*) AS entries ${where} ${cashflow} GROUP BY 1 ORDER BY 1`,
      ...args,
    ],
    [
      `SELECT ${currency} AS currency,${category} AS category,${sums} ${where} ${cashflow} GROUP BY 1,2 ORDER BY 2`,
      ...args,
    ],
    [trend, ...trendArgs],
  ]);
  for (const row of [...totals, ...months])
    if (!Number.isSafeInteger(row.income) || !Number.isSafeInteger(row.spent))
      throw new Failure(422);
  return {
    entries: entries.slice(0, 80),
    next: entries.length > 80 ? offset + 80 : null,
    totals,
    months,
    expenses: groups
      .filter((r) => r.spent)
      .sort((a, b) => Number(b.spent) - Number(a.spent)),
    incomes: groups
      .filter((r) => r.income)
      .sort((a, b) => Number(b.income) - Number(a.income)),
  };
}
