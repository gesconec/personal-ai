import { z } from "zod";
import { type Memory, secret } from "./memory.js";
import {
  accountOptions,
  bankIn,
  garage,
  nextDate,
  proposedEntry,
} from "./ledger.js";
import { type Localize } from "./assistant-actions.js";
import {
  matchingRules,
  primaryCar,
  type PersonalRules,
} from "./personal-rules.js";

const kinds = [
  [
    "Замена масла",
    true,
    /(?:поменял|заменил|сменил|менял|замен[ауые])\p{L}*\s+(?:(?:моторн|трансмиссионн)\p{L}* )?масл[оа]|\boil change\b|\bchanged (?:the )?(?:engine )?oil\b|ზეთ(?:ი შევცვალე|ის შეცვლა)|შევცვალე ზეთი/iu,
  ],
  [
    "Топливо",
    false,
    /заправил\p{L}*|заправк[ау]|бензин|дизел\p{L}*|\b(?:refuelled|refueled|filled up|petrol|gasoline|fuel)\b|საწვავ\p{L}*|ბენზინ\p{L}*/iu,
  ],
  [
    "Техосмотр",
    true,
    /техосмотр\p{L}*|vehicle inspection|ტექდათვალიერებ\p{L}*/iu,
  ],
  ["Ремонт", true, /ремонт\p{L}*|починил\p{L}*|\brepairs?\b|შეკეთებ\p{L}*/iu],
  [
    "Запчасти",
    false,
    /запчаст\p{L}*|\b(?:car|spare) parts\b|ავტონაწილ\p{L}*/iu,
  ],
  ["Парковка", false, /парковк\p{L}*|\bparking\b|პარკინგ\p{L}*/iu],
  [
    "Страхование",
    false,
    /страховк\p{L}*|страхование|\binsurance\b|დაზღვევ\p{L}*/iu,
  ],
] as const;

export function vehicleRequest(query: string) {
  if (
    /^(?:покажи|расскажи|проверь|сравни|напомни|вспомни|расходы|статистика|како[йеям]|какие|был|дай отч[её]т|show|compare|check|did |list |მაჩვენე|შეადარე)/iu.test(
      query,
    ) ||
    !/\d/u.test(query) ||
    /[?？]|^(?:когда|сколько|как |что |найди|где|почему|можно ли|кто|помнишь|how |when |why |what |რამდენი)|(?:^|\s)(?:если|например|допустим|хочу|планирую|собираюсь|завтра|буду|надо|нужно|не|никогда|if|will|not|don't|tomorrow|არ|თუ|ხვალ)(?!\p{L})/iu.test(
      query,
    )
  )
    return;
  const matches = kinds.filter(([, , re]) => re.test(query));
  if (!matches.length) return;
  const specific =
    /заменил|поменял|сменил|менял|замен[ау] масл|заправил|техосмотр|запчаст|машин|автомобил|гараж|пробег|(?:^|\s)(?:bmw|бмв|toyota|тойот\p{L}*|audi|ауди|mercedes|мерседес|car|vehicle|oil change|changed .*oil|refueled|refuelled|ზეთი|ზეთის|შევცვალე|მანქანა|ავტომობილ\p{L}*|ტექდათვალიერებ\p{L}*)(?!\p{L})/iu.test(
      query,
    );
  if (
    !specific &&
    !/оплатил|купил|потратил|спиши|запиши|заплатил|заправк|paid|spent|record|bought|გადავიხადე|დავხარჯე/iu.test(
      query,
    )
  )
    return;
  return { matches, specific };
}

export const vehicleProposal = z.strictObject({
  kind: z.literal("vehicle"),
  source: z.string().max(1200),
  changes: z
    .strictObject({
      minor: z.number().int().negative().min(-1e12).optional(),
      account: z.string().min(1).max(64).optional(),
    })
    .optional(),
  vehicle: z.uuid(),
  version: z.uuid(),
  book: z.uuid(),
  previous: z.uuid().nullable(),
  label: z.string().min(1).max(120),
  folder: z.string().min(1).max(80),
  service: z.boolean(),
  wallet: z.string().min(1).max(64),
  minor: z.number().int().negative().min(-1e12),
  currency: z.string().regex(/^[A-Z]{3}$/),
  date: z.iso.date(),
  mileage: z.number().int().min(0).max(99999999).optional(),
  intervalKm: z.number().int().positive().max(9999999).optional(),
  intervalMonths: z.number().int().positive().max(600).optional(),
});
export type VehicleProposal = z.infer<typeof vehicleProposal>;

const fold = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/(?<!\p{L})(?:бмв|ბმვ)(?!\p{L})/gu, "bmw")
    .replace(/(?<!\p{L})тойота(?!\p{L})/gu, "toyota")
    .replace(/(?<!\p{L})ауди(?!\p{L})/gu, "audi")
    .replace(/(?<!\p{L})мерседес(?!\p{L})/gu, "mercedes");
function word(label: string) {
  return new RegExp(
    "(?<![\\p{L}\\p{N}])" +
      fold(label).replace(/[.*+?^$(){}|[\]\\]/g, "\\$&") +
      "(?![\\p{L}\\p{N}])",
    "iu",
  );
}
const odo =
  /(?:пробег(?:е|ом)?|одометр|mileage|odometer|გარბენი)\s*[:=]?\s*(\d+)\s*(?:км|km|კმ)?/iu;
const km =
  /(?:через|каждые|спустя|every|in|შემდეგ)\s*(\d+)\s*(?:км|km|კმ)(?!\p{L})/iu;
const months =
  /(?:(?:через|каждые|спустя|every|in|შემდეგ)\s*)?(\d+)\s*(?:мес(?:яц\p{L}*)?|months?|თვე\p{L}*)(?!\p{L})/iu;
export function vehicleFollowup(text: string) {
  return (
    /^(?:пробег|одометр|mileage|odometer|გარბენი|через|каждые|every|in)\s*[:=]?\s*\d/iu.test(
      text,
    ) && text.length <= 120
  );
}
export function serviceTiming(p: VehicleProposal, t: Localize) {
  const lines = [];
  if (p.mileage != null)
    lines.push(
      t("Пробег", "Mileage", "გარბენი") +
        " · " +
        p.mileage +
        " " +
        t("км", "km", "კმ"),
    );
  const next = [
    p.intervalKm
      ? Number(p.mileage) + p.intervalKm + " " + t("км", "km", "კმ")
      : null,
    p.intervalMonths ? nextDate(p.date, p.intervalMonths) : null,
  ].filter(Boolean);
  if (next.length)
    lines.push(
      "🔧 " +
        t("Следующее ТО", "Next service", "შემდეგი სერვისი") +
        " · " +
        next.join(t(" или ", " or ", " ან ")),
    );
  else if (p.service)
    lines.push(
      t(
        "Интервал ТО не задан.",
        "No service interval set.",
        "სერვისის ინტერვალი მითითებული არ არის.",
      ),
    );
  return lines.join("\n");
}

export async function planVehicle(
  m: Memory,
  query: string,
  today: string,
  rules: PersonalRules,
  t: Localize,
  changes?: VehicleProposal["changes"],
): Promise<
  { draft?: VehicleProposal; message: string; follow?: boolean } | undefined
> {
  const intent = vehicleRequest(query);
  if (!intent) return;
  const { balances, book, bookVersion } = await garage(m);
  const cars = await m.rows(
    "SELECT id,coalesce(json_extract(meta,'$.assetId'),id) AS vehicle,substr(body,1,120) AS label,json_extract(meta,'$.former') AS former FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='car'",
  );
  let text = fold(query);
  const full = cars.filter((c) => word(String(c.label)).test(text));
  const make = (label: string) => label.split(/\s+/u)[0];
  const partial = cars.filter((c) => {
    const name = make(String(c.label));
    return name.length >= 3 && /\p{L}/u.test(name) && word(name).test(text);
  });
  if (!intent.specific && !full.length && !partial.length) return;
  const invalid = {
    message: t(
      "Ничего не записал. Укажите одну машину, вид работы, сумму, валюту и счёт отдельным сообщением.",
      "Nothing recorded. Send one car, job, amount, currency and account.",
      "არ ჩაიწერა. მიუთითეთ მანქანა, სამუშაო, თანხა, ვალუტა და ანგარიში.",
    ),
  };
  if (
    !book.assistantAccess ||
    !bookVersion ||
    intent.matches.length !== 1 ||
    /позавчера|назад|прошл|перев[ео]д|transfer|last (?:week|month)|ago|წინ(?!\p{L})|\d[./]\d{1,2}[./]\d/iu.test(
      text,
    )
  )
    return invalid;
  const [folder, service, re] = intent.matches[0];
  if (!book.out.includes(folder))
    return {
      message:
        t(
          "Нет категории расходов",
          "Missing expense category",
          "ხარჯის კატეგორია არ არსებობს",
        ) +
        " «" +
        folder +
        "». " +
        t(
          "Верните её в настройках финансов. Ничего не записал.",
          "Restore it in Finances. Nothing recorded.",
          "აღადგინეთ ფინანსებში. არაფერი ჩაიწერა.",
        ),
    };
  const current = cars.filter((c) => !c.former && !secret(String(c.label)));
  if (!current.length)
    return {
      message: t(
        "В гараже нет действующего автомобиля. Добавьте машину и повторите команду. Расход не записан.",
        "Add a current vehicle to Garage first. Nothing recorded.",
        "ჯერ დაამატეთ მანქანა. ხარჯი არ ჩაწერილა.",
      ),
    };
  const preferred = current.filter((c) => c.label === primaryCar(rules));
  const candidates = full.length
    ? full
    : partial.length
      ? partial
      : preferred.length
        ? preferred
        : current;
  const car = candidates[0];
  const askCar = {
    message:
      t(
        "Уточните автомобиль в полной команде. Доступны",
        "Repeat with the exact vehicle name. Available",
        "მიუთითეთ მანქანა. ხელმისაწვდომია",
      ) +
      " · " +
      (current
        .map((c) => c.label)
        .slice(0, 8)
        .join(", ") || "—"),
  };
  if (
    candidates.length !== 1 ||
    !current.includes(car) ||
    partial.some(
      (c) =>
        !full.includes(c) &&
        !word(make(String(c.label))).test(fold(String(car.label))),
    )
  )
    return askCar;
  if (full.length) text = text.replace(word(String(car.label)), " ");
  else if (partial.length)
    text = text.replace(word(make(String(car.label))), " ");
  // Remove model identifiers before joining thousands (e.g. "X5 120 GEL").
  text = text.replace(
    /((?:пробег(?:е|ом)?|одометр|mileage|odometer|გარბენი|через|каждые|every|in|შემდეგ|за|for|на|paid)\s*[:=]?\s*\d{1,3}) (?=\d{3}(?!\d))/giu,
    "$1",
  );
  const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/u)?.[0];
  const yesterday = /вчера|yesterday|გუშინ/iu.test(text);
  if (iso && yesterday) return invalid;
  const date =
    iso ??
    (yesterday
      ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
      : today);
  if (!z.iso.date().safeParse(date).success || date > today) return invalid;
  if (iso) text = text.replace(iso, " ");
  const mileage = odo.exec(text)?.[1];
  const step = km.exec(text)?.[1],
    period = months.exec(text)?.[1];
  text = text.replace(odo, " ").replace(km, " ").replace(months, " ");
  if (
    ((step || period) && !service) ||
    /(?:^|[^\p{L}])(?!(?:gel|usd|rub|eur|gbp|ლარი)\d)\p{L}+\d|\d(?:[.,]\d+)?\s*(?:л\.|литров|литра|litres?|liters?|%)/iu.test(
      text,
    ) ||
    /\d\s*(?:км|km|კმ|литр|л(?!\p{L})|год|лет|тыс)|\d\s*[+−-]\s*\d/iu.test(text)
  )
    return invalid;
  const aliases = matchingRules(rules, query).filter(
    (r) => r.kind === "account",
  );
  if (aliases.length > 1) return invalid;
  if (
    aliases.length &&
    !bankIn(text) &&
    !balances.some((b) => word(b.name).test(text))
  )
    text = text.replace(word(aliases[0].name), () => aliases[0].value);
  const entry = proposedEntry(text, "out", balances, date);
  const originalAccount = entry?.account;
  if (changes?.account && entry) {
    const options = accountOptions(balances, changes.account).filter(
      (b) => b.currency === entry.currency,
    );
    if (options.length !== 1) return invalid;
    entry.account = options[0].name;
  }
  if (changes?.minor != null && entry) entry.amount = -changes.minor / 100;
  if (
    !entry?.currency ||
    !entry.account ||
    entry.amount < 0.01 ||
    secret(entry.account)
  )
    return invalid;
  // If a car name is omitted, accept only a plain job description. A new
  // or unknown vehicle must not silently inherit the favourite car.
  const residual = text
    .replace(re, " ")
    .replace(word(originalAccount ?? entry.account), " ")
    .replace(
      /(?<!\p{L})(?:бог|тбс|банк грузии|bank of georgia|bog|tbc|б[. ]о[. ]г|бмв|ბოგ|თიბისი|საქართველოს ბანკი)(?!\p{L})/giu,
      " ",
    );
  if (!full.length && !partial.length) {
    const unknown = residual.replace(
      /(?<!\p{L})(?:вчера|сегодня|я|мне|моей|мою|машин[аеуы]|автомобил[ьея]|на|для|в|за|по|с|из|со|счета|карты|картой|оплатил|потратил|заплатил|запиши|спиши|добавь|следующее|то|или|и|лари|доллар\p{L}*|евро|рубл\p{L}*|gel|usd|eur|rub|today|yesterday|paid|for|in|on|from|with|my|car|i|or|and|ლარი|გადავიხადე|დღეს|გუშინ)(?!\p{L})/giu,
      " ",
    );
    if (/\p{L}/u.test(unknown)) return askCar;
  }
  const [last] = service
    ? await m.rows(
        "SELECT id,json_extract(meta,'$.intervalKm') AS km,json_extract(meta,'$.intervalMonths') AS months,json_extract(meta,'$.date') AS day,json_extract(meta,'$.mileage') AS mileage FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='finance' AND json_extract(meta,'$.service')=1 AND json_extract(meta,'$.vehicle')=? AND json_extract(meta,'$.folder')=? ORDER BY day DESC,rowid DESC LIMIT 1",
        car.vehicle,
        folder,
      )
    : [];
  if (
    last &&
    (date < String(last.day) ||
      (mileage != null &&
        last.mileage != null &&
        Number(mileage) < Number(last.mileage)))
  )
    return {
      message: t(
        "Указанная дата или пробег раньше последнего ТО. Проверьте историю машины.",
        "Date or mileage precedes the latest service. Check the vehicle history.",
        "შეამოწმეთ ბოლო სერვისის თარიღი და გარბენი.",
      ),
    };
  const intervalKm = step ?? last?.km,
    intervalMonths = period ?? last?.months;
  if (intervalKm && mileage == null)
    return {
      message: t(
        "Какой пробег был при обслуживании? Ответьте, например, «Пробег 85000 км». Пока ничего не записал.",
        "Reply with the service mileage, e.g. “Mileage 85000 km”. Nothing saved.",
        "მიუთითეთ გარბენი, მაგალითად „გარბენი 85000 კმ“. არაფერი ჩაიწერა.",
      ),
      follow: true,
    };
  const checked = vehicleProposal.safeParse({
    kind: "vehicle",
    source: query,
    ...(changes ? { changes } : {}),
    vehicle: car.vehicle,
    version: car.id,
    book: bookVersion,
    previous: last?.id ?? null,
    label: car.label,
    folder,
    service,
    wallet: entry.account,
    currency: entry.currency,
    minor: -Math.round(entry.amount * 100),
    date,
    ...(mileage != null ? { mileage: Number(mileage) } : {}),
    ...(intervalKm != null ? { intervalKm: Number(intervalKm) } : {}),
    ...(intervalMonths != null
      ? { intervalMonths: Number(intervalMonths) }
      : {}),
  });
  if (!checked.success) return invalid;
  const draft = checked.data;
  const [duplicate] = await m.rows(
    "SELECT id FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='finance' AND json_extract(meta,'$.vehicle')=? AND json_extract(meta,'$.folder')=? AND json_extract(meta,'$.date')=? AND json_extract(meta,'$.minor')=? AND json_extract(meta,'$.wallet')=? AND json_extract(meta,'$.currency')=? LIMIT 1",
    draft.vehicle,
    folder,
    date,
    draft.minor,
    draft.wallet,
    draft.currency,
  );
  const message = [
    duplicate
      ? t(
          "⚠️ Похожий расход уже есть за эту дату. Подтверждение добавит ещё один.",
          "⚠️ A similar expense already exists for that date. Confirming adds another.",
          "⚠️ მსგავსი ხარჯი უკვე არსებობს. დადასტურება დაამატებს კიდევ ერთს.",
        )
      : null,
    "🚗 " + draft.label + " · " + folder + " · " + date,
    "💸 −" +
      entry.amount.toFixed(2) +
      " " +
      draft.currency +
      " · " +
      draft.wallet,
    serviceTiming(draft, t),
    t(
      "Записать в гараж и финансы?",
      "Save in Garage and Finances?",
      "ჩავწერო ავტოფარეხსა და ფინანსებში?",
    ),
  ]
    .filter(Boolean)
    .join("\n");
  return { draft, message };
}
