import { z } from "zod";
import { type Memory, type Row, uuid, Failure, secret } from "./memory.js";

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

// Current balances are a read of posted entries. Keep historical, analytical
// and hypothetical questions on the full finance path.
export function asksCurrentBalance(query: string, followup = false) {
  const text = query
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[?!.,？]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (
    /(?:вчера|был|будет|было|прошл|назад|период|истори|измен|сравни|потра|расход|доход|платеж|почему|если|нужно|надо|хватит|после|за |до |сколько сто|курс |\d|last |previous|yesterday|spent|before|after|would |if |was |გუშინ|წინა|დავხარჯ)/iu.test(
      text,
    )
  )
    return false;
  if (
    followup &&
    bankIn(text) &&
    /^(?:а |и |and |what about |და )?(?:на |в |по |in |on )?(?:бог|bog|тбс|тбц|tbc|თიბისი|ბოგ|bank of georgia|საქართველოს ბანკი)(?:-ზე)?$/iu.test(
      text,
    )
  )
    return true;
  return (
    /(?:^|\s)сколько(?: (?:сейчас|сегодня|всего|еще|у меня|денег|средств|осталось|есть|лежит|доступно|лари|долларов|евро)){0,7} (?:на|в) (?:(?:моих|моем|моей|всех|банковском|банковских|текущем) )*(?:счет(?:у|е|ах)|карт(?:е|ах)|кошельке|бог|тбс|тбц|bog|tbc|bank of georgia)(?!\p{L})/iu.test(
      text,
    ) ||
    /^(?:а |и )?(?:скажи |покажи |проверь |какой |какие )?(?:мои |мой |у меня |текущий |общий )?(?:баланс(?:ы)?|остат(?:ок|ки))(?:$| (?:на |по |в |средств|денег|счет|карт|сейчас|сегодня|у меня|бог|bog|tbc|тбс))/iu.test(
      text,
    ) ||
    /^(?:а )?сколько (?:сейчас |всего |у меня |осталось )*(?:денег|денег осталось|денег у меня|осталось денег|осталось у меня|у меня осталось)$/iu.test(
      text,
    ) ||
    /^(?:what(?:'s| is| are) |show (?:me )?|check )?(?:(?:my|the|current|account|bank|card|wallet|bog|tbc) )*balances?\b|^how much (?:money )?(?:do i have |is (?:there )?)?(?:in|on) (?:my |the )?(?:bank )?(?:accounts?|card|wallet|bog|tbc)\b/iu.test(
      text,
    ) ||
    /^(?:რამდენი|რა თანხა).{0,35}(?:ანგარიშზე|ანგარიშებზე|ბარათზე|ბოგზე|თიბისიზე)|^(?:მაჩვენე |ჩემი |რა არის )*(?:ბალანსი|ნაშთი)/iu.test(
      text,
    )
  );
}

export function asksFinance(query: string) {
  if (
    asksCurrentBalance(query) ||
    /сколько.{0,50}на (?:мо[её]м |моих )?сч[её]т(?:у|е|ах)(?!\p{L})/iu.test(
      query,
    )
  )
    return true;
  if (
    bankIn(query) &&
    /сколько (?:у меня |осталось |денег )?(?:на|в)|остаток|баланс|balance|ნაშთ/iu.test(
      query,
    )
  )
    return true;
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
  history: { kind: string; body: string }[];
}) => Promise<FinanceActionDraft[] | null>;

const banks = [
  [
    "BOG",
    /(?:^|[^\p{L}\p{N}])(?:бог|bog|б[. ]о[. ]г|bank of georgia|банк грузии|საქართველოს ბანკი|ბოგ)(?![\p{L}\p{N}])/iu,
  ],
  ["TBC", /(?:^|[^\p{L}\p{N}])(?:тбс|тбц|tbc|თიბისი)(?![\p{L}\p{N}])/iu],
] as const;
export const bankIn = (text: string) =>
  banks.find(([, pattern]) => pattern.test(text))?.[0];
export const mentionsMoney = (text: string) =>
  spokenAmount.test(text) ||
  /(?:\d\s*(?:лари|ლარი?|gel|доллар\p{L}*|рубл\p{L}*|евро|usd|eur|rub|₾|[$€₽])|[₾$€₽]\s*\d)|(?:^|\s)(?:сч[её]т[аеу]?|наличн\p{L}*|wallet)(?!\p{L})/iu.test(
    text,
  ) ||
  (!!bankIn(text) && /\d/u.test(text));
const expenseVerb =
  /спиш|списа[тл]|вычти|отними|минус|убери|сними|потратил|оплатил|купил|заплатил|отдал|снял|spent|paid|bought|withdraw|deduct|დავხარჯ|გადავიხად|ჩამოაჭერი|(?:^|\s)[−-]\s*\d/iu;
const depositVerb =
  /пополни|закинь|закинул|зачисл|прибав|плюс|поступил[ои]|пришло|внеси|внести|положи|добав|შეიტან|დაამატე|\b(?:add|deposit)\b|(?:^|\s)\+\s*\d/iu;
const spokenAmount =
  /(?:^|\s)(?:один|одну|дв[ае]|три|четыре|пять|шесть|семь|восемь|девять|десять|сто|тысяч\p{L}*|\p{L}+(?:надцать|дцать|десят|сот|ста))\s+(?:лари|доллар\p{L}*|евро)(?!\p{L})/iu;

export function financeActionRequest(query: string) {
  if (
    /(?:^|\s)(?:if|თუ)(?!\p{L})/iu.test(query) ||
    /[?？]/u.test(query) ||
    /(?:^|[^\p{L}])(?:если|предположим|возможно|гипотетически|не надо|не нужно|не стоит|не хочу|what if|do not|don't|არ მინდა)(?!\p{L})/iu.test(
      query,
    ) ||
    /^(?:если|как |можно ли|помнишь|вспомни|ты (?:уже )?(?:записал|добавил)|напомни (?:мне )?(?:как|когда|сколько)|if |did |do you |can i )/iu.test(
      query,
    ) ||
    /(?:^|\s)(?:не|никогда не)\s+(?:нужно\s+|надо\s+)?(?:добав\p{L}*|попол\p{L}*|закин\p{L}*|зачисл\p{L}*|спи[шс]\p{L}*|выч\p{L}*|сним\p{L}*|прибав\p{L}*|запи\p{L}*)/iu.test(
      query,
    )
  )
    return false;
  const spoken = spokenAmount.test(query);
  if (
    !spoken &&
    !mentionsMoney(query) &&
    /\d+\s*(?:посыл\p{L}*|письм\p{L}*|сообщени\p{L}*|документ\p{L}*|заказ\p{L}*|шт\p{L}*|лет|год\p{L}*|минут\p{L}*|час\p{L}*|секунд\p{L}*|км|кг|килограмм\p{L}*|emails?|packages?|minutes?|hours?)(?!\p{L})/iu.test(
      query,
    )
  )
    return false;
  if (
    /^(?:сколько|како[йея]|почему|зачем|когда|где|что|how|what|why|when|where|რა|რამდენი|რატომ)/iu.test(
      query,
    )
  )
    return false;
  if (
    /(?:^|[^\p{L}])(?:не\s+(?:добавляй|добавь|вноси|внеси|записывай|запиши|сохраняй|списывай|спиши|зачисляй|пополняй|закидывай|потратил|получил|пополнил|оплатил)|(?:don't|do not)\s+(?:add|record|save|deposit|deduct)|არ\s+(?:დაამატო|ჩაწერო)|допустим|например|если бы|представь|гипотетически|suppose|imagine|დავუშვათ)(?!\p{L})/iu.test(
      query,
    )
  )
    return false;
  return (
    (((mentionsMoney(query) || spoken) &&
      (depositVerb.test(query) || expenseVerb.test(query))) ||
      /(?:добав|внес|запиш|записал|начисл|получил|заработал|потратил|оплатил|купил|заплатил|отдал|положил|снял|вернул|\badd\b|\bspent\b|\bspend\b|\bpaid\b|\bpay\b|\bbought\b|\bbuy\b|\bearned\b|\breceived\b|\bdeposit\b|დამატ|დავხარჯ|გადავიხად|მივიღ)/iu.test(
        query,
      )) &&
    (spoken ||
      /\d/.test(
        query
          .replace(/\b\d{4}-\d{2}-\d{2}\b|(?<!\d)\d{1,2}:\d{2}(?::\d{2})?/g, "")
          .replace(
            /(?:через|\bin)\s+\d+\s*(?:сек\p{L}*|мин\p{L}*|час\p{L}*|seconds?|minutes?|hours?)/giu,
            "",
          ),
      ))
  );
}

const currencyWords: [RegExp, string][] = [
  [/лари|ლარი?|(?<!\p{L})GEL\b|₾/iu, "GEL"],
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

export function namedWallet(query: string, balances: { name: string }[]) {
  return balances.some((b) => mentions(query, b.name));
}
export function selectBalances(
  query: string,
  balances: Awaited<ReturnType<typeof garage>>["balances"],
) {
  const requestedBanks = banks.filter(([, re]) => re.test(query));
  const named = balances.filter((b) => mentions(query, b.name));
  const matches = requestedBanks.length
    ? balances.filter((b) => requestedBanks.some(([, re]) => re.test(b.name)))
    : named.length
      ? named
      : balances;
  const currencies = currencyWords.filter(([re]) => re.test(query));
  return matches.filter(
    (b) =>
      !currencies.length || currencies.some(([, code]) => b.currency === code),
  );
}

type Account = { name: string; currency: string };
export const accountContext = z.strictObject({
  name: accountName,
  currency: currencyCode,
  expense: z.number().int().positive().max(1e12).optional(),
});
export const saveEstimate =
  /^(?:(?:ладно|хорошо|ок|тогда|давай|всё|окей)[, ]+)*(?:запиши|внеси|добавь|оформи|зафиксируй) (?:этот |это как )?расход[!. ]*$|^(?:(?:ok|okay)[, ]+)?(?:record|save|add) (?:this |the |that )?expense[!. ]*$|^ჩაწერე (?:ეს )?ხარჯი[!. ]*$/iu;
export function spendingScenario(
  text: string,
  previous?: z.infer<typeof accountContext>,
) {
  const full =
    /^(?:(?:а |и )?(?:что (?:будет|останется),? |сколько останется,? )?если (?:я )?(?:потрачу|потратить|спишу|заплачу|потратим)|what if i (?:spend|pay)|how much (?:would i have left|will be left) if i spend|თუ დავხარჯავ)\s+(.+?)\s*[?？!.]*$/iu.exec(
      text,
    );
  const short =
    previous?.expense &&
    /^(?:а (?:если )?(?:на )?|what about |და )(\d+(?:[.,]\d{1,2})?(?:\s*(?:лари|gel|usd|eur|рублей|₾|ლარი))?)\s*[?!.]*$/iu.exec(
      text,
    );
  const input = full?.[1] || (short ? short[1] : undefined);
  if (!input) return;
  const amount = input.match(
    /(?:^|\s|[₾$€])(\d+(?:[.,]\d{1,2})?)(?![\d.,])/u,
  )?.[1];
  const value = amount ? Number(amount.replace(",", ".")) : 0;
  const minor = Math.round(value * 100);
  const codes = currencyWords.filter(([re]) => re.test(input));
  if (
    !minor ||
    minor > 1e12 ||
    input.match(/\d+(?:[.,]\d+)?/gu)?.length !== 1 ||
    codes.length > 1
  )
    return;
  // Never silently fall back to a previous wallet when an unknown one is named.
  let rest = input.replace(amount!, " ").trim();
  if (codes.length) rest = rest.replace(codes[0][0], " ").trim();
  rest = rest
    .replace(/^(?:с карты|со сч[её]та|с|из|на|from|on)\s+/iu, "")
    .trim();
  return {
    minor,
    currency: codes[0]?.[1],
    name: rest || previous?.name,
    previousCurrency: rest ? undefined : previous?.currency,
  };
}
// The model may suggest a direction, never invent a counterparty, account or amount.
export function proposedEntry(
  query: string,
  direction: "in" | "out",
  accounts: Account[],
  date: string,
) {
  const amounts = query.match(/\d+(?:[.,]\d+)?/gu) ?? [];
  const currencies = currencyWords.filter(([re]) => re.test(query));
  if (
    amounts.length !== 1 ||
    /[.,]\d{3}/u.test(amounts[0]) ||
    currencies.length > 1 ||
    /перевод|переведи|между|обмен|transfer|exchange|გადარიცხ/iu.test(query)
  )
    return null;
  const named = accounts.filter(
    (a) =>
      mentions(query, a.name) ||
      banks.some(([, re]) => re.test(query) && re.test(a.name)),
  );
  const matches = named.filter(
    (a) => !currencies.length || a.currency === currencies[0][1],
  );
  if (
    matches.length !== 1 ||
    banks.filter(([, re]) => re.test(query)).length > 1
  )
    return null;
  const draft = financeActionDraft.safeParse({
    amount: Number(amounts[0].replace(",", ".")),
    direction,
    date,
    category: null,
    account: matches[0].name,
    currency: matches[0].currency,
    note: query.slice(0, 240),
  });
  return draft.success ? draft.data : null;
}
export function accountOptions<T extends Account>(accounts: T[], name: string) {
  const norm = (s: string) => s.normalize("NFKC").trim().toLowerCase();
  const bank = bankIn(name);
  if (
    bank &&
    banks.some(([key, re]) => key === bank && !name.replace(re, "").trim())
  )
    return accounts.filter((a) => bankIn(a.name) === bank);
  return accounts.filter((a) => norm(a.name) === norm(name));
}

function parseFinanceSegment(
  text: string,
  accounts: { name: string; currency: string }[],
  categories: { in: string[]; out: string[] },
  today: string,
  carry: { direction: "in" | "out"; currency: string | null } | null,
): FinanceActionDraft | null {
  const amountText = text
    .replace(/\b\d{4}-\d\d-\d\d\b/gu, "")
    .match(/\d+(?:[.,]\d{1,2})?/)?.[0];
  const amount = amountText ? Number(amountText.replace(",", ".")) : null;
  if (amount == null) return null;
  const currencyHit = currencyWords.find(([re]) => re.test(text));
  const currencyText = currencyHit ? text.match(currencyHit[0])?.[0] : null;
  const direction =
    expenseVerb.test(text) || /расход/iu.test(text)
      ? "out"
      : depositVerb.test(text)
        ? "in"
        : (carry?.direction ?? "in");
  const knownAccount =
    accounts
      .filter((a) => mentions(text, a.name.normalize("NFKC")))
      .sort((a, b) => b.name.length - a.name.length)[0] ?? null;
  let accountName = knownAccount?.name ?? bankIn(text) ?? null;
  if (!accountName) {
    const candidate =
      text.match(/(?:раздел|счёт|счет|account)\s+([\p{L}\p{N}_-]+)/iu)?.[1] ??
      text.match(/(?:на|в|to|into)\s+([A-Z][\p{L}\p{N}_-]*)/u)?.[1] ??
      (direction === "in"
        ? text.match(/(?:^|\s)(?:в|на|to|into)\s+([\p{L}_-]+)[.!]?$/iu)?.[1]
        : null) ??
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
  const currency = currencyHit?.[1] ?? carry?.currency ?? null;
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
    /(?:добавь|добавить|закинь|закинул|спиши|вычти|прибавь|зачисли|пополни(?:ть|л)?|внеси|внести|запиши|записать|начисли|получил|заработал|потратил|оплатил|купил|заплатил|отдал|положил|снял|вернул|\badd\b|\bspent\b|\bpaid\b|\bbought\b|\bearned\b|\breceived\b|დაამატე|დამატე|დავხარჯე|გადავიხადე|მივიღე)/iu,
  )?.[0];
  let note = text;
  if (accountName && bankIn(accountName)) {
    for (const [name, re] of banks)
      if (name === bankIn(accountName)) note = note.replace(re, " ");
  }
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
        /(?:^|\s)(?:на|в|с|из|раздел|счёт|счет|to|from|on|for|into)(?=\s|$)/giu,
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

export async function interpretFinanceActions(
  query: string,
  now: number,
  zone: string,
  accounts: { name: string; currency: string }[],
  categories: { in: string[]; out: string[] },
  planner?: FinancePlanner,
  history: { kind: string; body: string }[] = [],
): Promise<FinanceActionDraft[]> {
  const text = query.normalize("NFKC").replace(/(?<=\d) (?=\d{3}(?!\d))/gu, "");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
    now,
  );
  const bank = bankIn(text);
  const amounts =
    text.replace(/\b\d{4}-\d\d-\d\d\b/gu, "").match(/\d+(?:[.,]\d+)?/gu) ?? [];
  if (
    bank &&
    amounts.length === 1 &&
    (depositVerb.test(text) ||
      expenseVerb.test(text) ||
      /внеси|запиши|получил|начисли|заработал|received|earned|მივიღ/iu.test(
        text,
      )) &&
    !/позавчера|завтра|(?:прошл|назад)|tomorrow|ხვალ/iu.test(text)
  ) {
    const single = parseFinanceSegment(text, accounts, categories, today, null);
    if (
      !single ||
      /[.,]\d{3}/u.test(amounts[0]) ||
      banks.filter(([, re]) => re.test(text)).length > 1 ||
      accounts.some((a) => mentions(text, a.name) && bankIn(a.name) !== bank) ||
      /переведи|перевод|переброс|transfer|გადარიცხ/iu.test(text) ||
      currencyWords.filter(([re]) => re.test(text)).length > 1
    )
      return [];
    return [single];
  }
  if (planner) {
    try {
      const ops = await planner({
        query,
        now: today,
        zone,
        accounts: accounts.map(({ name, currency }) => ({ name, currency })),
        categories,
        history,
      });
      if (ops && ops.length) {
        const valid = ops
          .map((op) => financeActionDraft.safeParse(op))
          .filter((r) => r.success)
          .map((r) => r.data);
        if (valid.length === ops.length) {
          if (bank && valid.length === 1) {
            const named = accounts.find(
              (a) => mentions(text, a.name) && bankIn(a.name) === bank,
            );
            valid[0].account = named?.name ?? bank;
            const explicitCurrency = currencyWords.find(([re]) =>
              re.test(text),
            )?.[1];
            if (explicitCurrency) valid[0].currency = explicitCurrency;
            if (expenseVerb.test(text) || /расход/iu.test(text))
              valid[0].direction = "out";
            else if (depositVerb.test(text)) valid[0].direction = "in";
          }
          if (
            bank &&
            !valid.some((op) => op.account && bankIn(op.account) === bank)
          )
            return [];
          return valid;
        }
      }
    } catch {
      // Local parsing remains available without the model.
    }
  }
  if (spokenAmount.test(text)) return [];
  const segments = text
    .split(/\s+(?:и|and|плюс|plus)\s+|\s*(?:;|,(?!\d))\s*/iu)
    .filter((s) => /\d/.test(s));
  if (segments.length <= 1) {
    const single = parseFinanceSegment(text, accounts, categories, today, null);
    return single ? [single] : [];
  }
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
export function nextDate(date: string, months: number) {
  const d = new Date(date + "T00:00:00Z"),
    original = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(original, d.getUTCDate()));
  return d.toISOString().split("T")[0];
}
const balanceQuery = `WITH movements AS (SELECT ${wallet} AS source,${destination} AS target,${currency} AS currency,${amount} AS delta ${transactions} ${posted} AND ${amount}<>0)
    SELECT name,currency,sum(delta) AS delta FROM (
      SELECT source AS name,currency,delta FROM movements WHERE source IS NOT NULL
      UNION ALL SELECT target,currency,-delta FROM movements WHERE target IS NOT NULL
    ) GROUP BY 1,2 ORDER BY 1,2`;
function accountBalances(config: Row[], flows: Row[]) {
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
  return { book, balances };
}

// Analysis must see the same wallet openings, transfers and transactions in
// a single snapshot, regardless of the site’s current 80-entry page.
export async function analyticsSnapshot(
  m: Memory,
  start: string,
  through: string,
) {
  const [config, flows, rows] = await m.store.batch([
    [bookQuery],
    [balanceQuery],
    [
      `SELECT ${currency} AS currency,${wallet} AS wallet,${amount} AS minor,${day} AS day,${category} AS category,substr(body,1,100) AS label,coalesce(json_extract(meta,'$.scheduled'),0) AS planned ${transactions} AND ${destination} IS NULL AND ${amount}<>0 AND ${day}<=? AND (${day}>=? OR json_extract(meta,'$.scheduled')=1) ORDER BY day DESC,rowid DESC LIMIT 5001`,
      through,
      start,
    ],
  ]);
  return { ...accountBalances(config, flows), rows, version: config[0]?.id };
}
export async function garage(m: Memory) {
  const [cars, costs, flows, config, services, payments] = await m.store.batch([
    [
      "SELECT coalesce(json_extract(meta,'$.assetId'),id) AS vehicle,substr(body,1,120) AS label,json_extract(meta,'$.mileage') AS mileage,json_extract(meta,'$.former') AS former FROM messages WHERE active=1 AND owner_id='local' AND json_extract(meta,'$.kind')='car' ORDER BY rowid DESC",
    ],
    [
      `SELECT ${vehicle} AS vehicle,${currency} AS currency,-sum(${amount}) AS spent,max(json_extract(meta,'$.mileage')) AS odometer,max(${day}) AS latest,count(*) AS entries ${transactions} ${posted} AND ${vehicle} IS NOT NULL GROUP BY 1,2 ORDER BY 2`,
    ],
    [balanceQuery],
    [bookQuery],
    [
      `SELECT * FROM (SELECT id,${vehicle} AS vehicle,${category} AS category,${day} AS date,json_extract(meta,'$.mileage') AS mileage,json_extract(meta,'$.intervalMonths') AS months,json_extract(meta,'$.intervalKm') AS km,
    row_number() OVER(PARTITION BY ${vehicle},${category} ORDER BY ${day} DESC,rowid DESC) AS position ${transactions} AND json_extract(meta,'$.service')=1) WHERE position=1 AND (months IS NOT NULL OR km IS NOT NULL) ORDER BY date`,
    ],
    [
      `SELECT id,substr(body,1,100) AS label,${day} AS date,${amount} AS minor,${currency} AS currency,${wallet} AS wallet ${transactions} AND json_extract(meta,'$.scheduled')=1 ORDER BY date,rowid`,
    ],
  ]);
  const { book, balances } = accountBalances(config, flows);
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
        vehicle: car.vehicle,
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
