import { z } from "zod";
import { type Memory, uuid, Failure } from "./memory.js";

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
