import { z } from "zod";
import { birthdayRequest, birthdayAnswer } from "./owner-birthday.js";
import { analytics, analyticsRequest, analyticsAnswer } from "./analytics.js";
import {
  planVehicle,
  vehicleRequest,
  vehicleFollowup,
  serviceTiming,
  type VehicleProposal,
} from "./vehicle-expense.js";
import {
  journalRequest,
  undoRequest,
  undoTarget,
  undoAction,
  actionLog,
  type Origin,
} from "./assistant-actions.js";
import {
  personalCommand,
  personalRules,
  applyPersonalCommand,
  matchingRules,
  tone,
  primaryCar,
  suggestCategory,
} from "./personal-rules.js";
import {
  classify,
  confirmAction,
  cancelAction,
  explicitNote,
  intentSchema,
  isIntentWrite,
  proposalSchema,
  readModule,
  routeName,
  skipIntent,
  type Intent,
  type Proposal,
} from "./intent.js";
import {
  actionKey,
  diagnostic,
  errorCode,
  within,
  publicFreshness,
  personalWebText,
  briefSocial,
} from "./assistant-runtime.js";
import {
  memoryProfile,
  namedProject,
  projectLabel,
  recallRequest,
  recalledMonth,
  rememberRequest,
} from "./memory-profile.js";
import { photoDigest } from "./card.js";
import {
  interpretReminders,
  isReminderKind,
  localClock,
  reminderRequest,
  reminderPart,
  remindersForHome,
  reminderTimestamp,
  zoneSchema,
  type ReminderDraft,
} from "./reminders.js";
import {
  accountOptions,
  accountContext,
  spendingScenario,
  saveEstimate,
  asksCurrentBalance,
  asksFinance,
  bankIn,
  filters,
  financeActionRequest,
  financialContext,
  garage,
  interpretFinanceActions,
  ledger,
  mentionsMoney,
  proposedEntry,
  saveBook,
  selectBalances,
  type FinanceActionDraft,
} from "./ledger.js";
import {
  Memory,
  Failure,
  DailyLimit,
  secret,
  words,
  uuid,
  type Row,
} from "./memory.js";

const kinds = z.enum([
  "memory",
  "note",
  "task",
  "event",
  "person",
  "car",
  "finance",
  "card",
  "document",
  "goal",
  "inbox",
  "reminder",
]);
const view = z.enum([...kinds.options, "home", "chat", "history", "timeline"]);
const settings = z.strictObject({
  name: z.string().trim().min(1).max(40),
  style: z.string().max(600),
  language: z.string().max(40),
  theme: z.enum(["light", "dark", "auto"]),
  start: view,
  order: z.array(view).max(20),
  hidden: z.array(view).max(20),
  widgets: z.array(kinds).max(15),
  wide: z.array(kinds).max(15),
  zone: z
    .string()
    .max(70)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat("ru", { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }),
});
const item = z.strictObject({
  key: uuid,
  revision: uuid.optional(),
  body: z.string().trim().min(1).max(10000),
  private: z.boolean(),
  share: z.boolean().optional(),
  kind: kinds,
  folder: z.string().max(80).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  memoryProject: z.string().trim().min(1).max(80).optional(),
  priority: z.enum(["high", "normal", "low"]).optional(),
  image: z.string().max(1400000).nullable().optional(),
  date: z.iso.date().optional(),
  time: z.iso.time().optional(),
  notify: z.boolean().optional(),
  zone: zoneSchema.optional(),
  done: z.boolean().optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  minor: z.number().int().min(-1e12).max(1e12).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  mileage: z.number().int().min(0).max(99999999).optional(),
  vehicle: uuid.optional(),
  wallet: z.string().trim().min(1).max(64).optional(),
  toWallet: z.string().trim().min(1).max(64).optional(),
  service: z.boolean().optional(),
  intervalKm: z.number().int().positive().max(9999999).optional(),
  intervalMonths: z.number().int().positive().max(600).optional(),
  scheduled: z.boolean().optional(),
  plate: z.string().trim().max(32).optional(),
  year: z.number().int().min(1886).max(2100).optional(),
  former: z.boolean().optional(),
  progress: z.number().int().min(0).max(100).optional(),
});
const project =
  "owner_id='local' AND external_id NOT LIKE 'smoke-e5-%' AND coalesce(json_extract(meta,'$.kind'),'') NOT IN ('book','choice','action-plan','assistant-rules')";
const fields = "id,body,created,private,revision,active,meta";
const format = (r: Row) => ({
  ...r,
  meta: { kind: "memory", ...JSON.parse(String(r.meta)) },
});
const currentSettings = async (m: Memory) =>
  (
    await m.rows(
      "SELECT id,body FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='settings' ORDER BY rowid DESC LIMIT 1",
    )
  )[0];
const parseSettings = (r?: Row) =>
  r ? settings.parse(JSON.parse(String(r.body))) : null;

async function financialPermission(m: Memory) {
  const [row] = await m.rows(
    "SELECT json_extract(body,'$.assistantAccess') AS allowed FROM messages WHERE active=1 AND owner_id='local' AND json_extract(meta,'$.kind')='book' LIMIT 1",
  );
  return row?.allowed === 1;
}

async function savedPlan<T>(
  m: Memory,
  key: string,
  parent: string,
  build: () => Promise<T>,
): Promise<T> {
  const external = "chat." + key + ".plan";
  const read = async () =>
    (
      await m.rows(
        "SELECT body FROM messages WHERE external_id=? AND active=1",
        external,
      )
    )[0];
  const prior = await read();
  if (prior) return JSON.parse(String(prior.body)) as T;
  const value = await build();
  try {
    await m.save(
      { key: external, body: JSON.stringify(value), private: true },
      null,
      JSON.stringify({ kind: "action-plan", parent }),
    );
    return value;
  } catch (error) {
    if (error instanceof Failure && error.code === 409) {
      const winner = await read();
      if (winner) return JSON.parse(String(winner.body)) as T;
    }
    throw error;
  }
}
export const lifeReadModule = readModule;
type LifeReadModule = z.infer<typeof lifeReadModule>;
export interface Dialogue {
  (
    input: {
      query: string;
      preferences: unknown;
      history: Row[];
      publicHistory?: string[];
      localTime?: string;
      evidence: Row[];
      personal: boolean;
      privateScope?: boolean;
      localOnly?: boolean;
      module?: LifeReadModule;
      finances?: NonNullable<Awaited<ReturnType<typeof financialContext>>>;
    },
    readLife?: (module: LifeReadModule) => Promise<Row[]>,
  ): Promise<{
    answer: string;
    ids: string[];
    retryable?: boolean;
    usedLife?: boolean;
    grounded?: boolean;
    webTurn?: boolean;
    suggestions?: { title: string; url: string }[];
    showLinks?: boolean;
    protectedLife?: boolean;
  }>;
}

async function readAssistantLife(
  m: Memory,
  module: LifeReadModule,
  date?: string | null,
  preferred?: string,
) {
  if (module === "garage") {
    const rows = await m.rows(
      "SELECT substr(body,1,120) AS model,private,json_extract(meta,'$.year') AS year,json_extract(meta,'$.mileage') AS mileage,json_extract(meta,'$.former') AS former FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='car' ORDER BY rowid DESC LIMIT 20",
    );
    const matches = rows.filter((r) => !r.former && r.model === preferred);
    return matches.length === 1 ? matches : rows;
  }
  const modules = {
    tasks: ["task"],
    calendar: ["event"],
    agenda: ["event", "task", "reminder"],
    reminders: ["reminder"],
    notes: ["note"],
    goals: ["goal"],
    people: ["person"],
    documents: ["document"],
  };
  return m.rows(
    "SELECT substr(body,1,250) AS title,json_extract(meta,'$.kind') AS kind,json_extract(meta,'$.date') AS date,json_extract(meta,'$.time') AS time,json_extract(meta,'$.done') AS done FROM messages WHERE owner_id='local' AND active=1 AND private=0 AND json_extract(meta,'$.kind') IN (SELECT value FROM json_each(?)) AND coalesce(json_extract(meta,'$.archived'),0)=0 AND (? IS NULL OR json_extract(meta,'$.date')=?) ORDER BY coalesce(json_extract(meta,'$.done'),0),coalesce(json_extract(meta,'$.date'),'9999'),json_extract(meta,'$.time'),rowid DESC LIMIT 20",
    JSON.stringify(modules[module]),
    date ?? null,
    date ?? null,
  );
}
async function recordReminderDrafts(
  m: Memory,
  origin: Origin,
  drafts: ReminderDraft[],
  key: string,
  timeZone: string,
): Promise<string> {
  const lines: string[] = [];
  for (let i = 0; i < drafts.length; i++) {
    const draft = drafts[i];
    const itemKey = i === 0 ? key : await actionKey(key, "reminder", i);
    if (!draft.date) {
      lines.push(
        `⚠️ «${draft.title}»: укажите дату и время, например «завтра в 18:00».`,
      );
      continue;
    }
    let [existing] = await m.rows(
      "SELECT id,body,meta,active FROM messages WHERE external_id=?",
      "item." + itemKey,
    );
    if (!existing) {
      try {
        const saved = (await life(
          m,
          "save",
          {
            key: itemKey,
            kind: draft.kind,
            body: draft.title,
            date: draft.date,
            time: draft.time ?? "09:00",
            notify: true,
            zone: timeZone,
            private: true,
          },
          undefined,
          { chatItem: true, origin },
        )) as { id: string };
        [existing] = await m.rows(
          "SELECT id,body,meta,active FROM messages WHERE id=?",
          saved.id,
        );
      } catch (error) {
        if (!(error instanceof Failure) || ![409, 422].includes(error.code))
          throw error;
        if (error.code === 409)
          [existing] = await m.rows(
            "SELECT id,body,meta,active FROM messages WHERE external_id=?",
            "item." + itemKey,
          );
        else {
          lines.push(
            `⚠️ «${draft.title}»: это время уже прошло или недоступно в выбранном часовом поясе. Укажите другое время.`,
          );
          continue;
        }
      }
    }
    if (existing?.active) {
      const { meta } = format(existing);
      if (
        meta.kind !== draft.kind ||
        existing.body !== draft.title ||
        meta.date !== draft.date ||
        meta.time !== (draft.time ?? "09:00") ||
        meta.reminderZone !== timeZone ||
        !meta.notify
      ) {
        lines.push(
          "⚠️ Не удалось сверить напоминание. Проверьте расписание перед повтором.",
        );
        continue;
      }
      const kind = meta.kind as "task" | "event" | "reminder";
      const type = {
        task: "Задачи",
        event: "Календарь",
        reminder: "Напоминания",
      }[kind];
      const emoji = { task: "✅", event: "📅", reminder: "⏰" }[kind];
      lines.push(
        `${emoji} Добавлено в раздел «${type}»\n${existing.body}\n🔔 Напомню ${meta.date.split("-").reverse().join(".")} в ${meta.time} (${meta.reminderZone}).`,
      );
    } else if (existing) {
      lines.push(
        "ℹ️ Это напоминание уже было создано. Его актуальную версию можно найти в соответствующем разделе.",
      );
    }
  }
  return lines.length
    ? lines.join("\n\n")
    : "⚠️ Укажите дату и время в просьбе. Например, «Напомни завтра в 18:00 забрать заказ».";
}

async function recordFinanceDrafts(
  m: Memory,
  origin: Origin,
  drafts: FinanceActionDraft[],
  query: string,
  key: string,
  book: { in: string[]; out: string[] },
  balances: { name: string; currency: string; balance: number }[],
  timeZone: string,
  localized: (ru: string, en: string, ka: string) => string,
): Promise<string> {
  const bank = bankIn(query);
  if (bank && !drafts.some((d) => d.account && bankIn(d.account) === bank)) {
    if (drafts.length !== 1 || drafts[0].account)
      return localized(
        "Не записал. Не удалось однозначно определить счёт. Пришлите операции по одной.",
        "Nothing recorded. Please send one account and amount at a time.",
        "არ ჩაიწერა. გამოგზავნეთ ოპერაციები ცალ-ცალკე.",
      );
    drafts = [{ ...drafts[0], account: bank }];
  }
  const resolved: {
    draft: FinanceActionDraft;
    account: (typeof balances)[number] | undefined;
    currency: string;
  }[] = [];
  for (const draft of drafts) {
    const options = draft.account
      ? accountOptions(balances, draft.account)
      : [];
    const matching = options.filter(
      (b) => !draft.currency || b.currency === draft.currency,
    );
    const account = matching[0];
    if (matching.length > 1)
      return localized(
        "Не записал. Уточните счёт и валюту: " +
          matching.map((b) => b.name + " " + b.currency).join(", ") +
          ".",
        "Not recorded. Specify the account and currency.",
        "არ ჩაიწერა. მიუთითეთ ანგარიში და ვალუტა.",
      );
    if (draft.account && !options.length)
      return localized(
        `⚠️ Счёт «${draft.account}» не найден. Доступны: ${balances.map((b) => b.name).join(", ") || "нет счетов"}.`,
        `⚠️ Account “${draft.account}” not found. Available: ${balances.map((b) => b.name).join(", ") || "none"}.`,
        `⚠️ ანგარიში „${draft.account}“ ვერ მოიძებნა.`,
      );
    if (draft.account && !account)
      return localized(
        "У этого счёта нет указанной валюты.",
        "The account is unavailable in that currency.",
        "ანგარიშს ეს ვალუტა არ აქვს.",
      );
    const currency = account?.currency ?? draft.currency;
    if (!currency)
      return localized(
        "⚠️ Уточните валюту или счёт, например «10 лари на BOG».",
        "⚠️ Specify a currency or account, e.g. “10 GEL to BOG”.",
        "⚠️ მიუთითეთ ვალუტა ან ანგარიში.",
      );
    if (Math.round(draft.amount * 100) < 1)
      return localized(
        "Сумма операции должна быть не меньше 0,01.",
        "Amounts must be at least 0.01.",
        "თანხა უნდა იყოს მინიმუმ 0.01.",
      );
    resolved.push({ draft, account, currency });
  }
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: timeZone,
  }).format(m.now());
  const lines: string[] = [];
  for (let i = 0; i < resolved.length; i++) {
    const { draft, account, currency } = resolved[i];
    const minor =
      Math.round(draft.amount * 100) * (draft.direction === "in" ? 1 : -1);
    const list = draft.direction === "in" ? book.in : book.out;
    const category =
      draft.category && list.includes(draft.category)
        ? draft.category
        : list.includes("Другое")
          ? "Другое"
          : undefined;
    const date = draft.date ?? today;
    const itemKey = i === 0 ? key : await actionKey(key, "finance", i);
    const [existing] = await m.rows(
      "SELECT id FROM messages WHERE external_id=? UNION ALL SELECT id FROM tombstones WHERE external_id=? LIMIT 1",
      "item." + itemKey,
      "item." + itemKey,
    );
    if (!existing && !(await financialPermission(m)))
      return localized(
        "Доступ к финансам выключен. Оставшиеся операции не записаны.",
        "Finance access is disabled. Remaining operations were not recorded.",
        "ფინანსებზე წვდომა გამორთულია.",
      );
    if (!existing)
      await life(
        m,
        "save",
        {
          key: itemKey,
          kind: "finance",
          body: draft.note,
          minor,
          currency,
          wallet: account?.name,
          folder: category,
          date,
          private: true,
        },
        undefined,
        { financeAccess: true, origin },
      );
    const [posted] = await m.rows(
      "SELECT id FROM messages WHERE owner_id='local' AND external_id=? AND active=1 AND json_extract(meta,'$.kind')='finance' AND json_extract(meta,'$.minor')=? AND json_extract(meta,'$.currency')=? AND json_extract(meta,'$.wallet') IS ? AND json_extract(meta,'$.date')=? AND coalesce(json_extract(meta,'$.scheduled'),0)=0",
      "item." + itemKey,
      minor,
      currency,
      account?.name ?? null,
      date,
    );
    if (!posted)
      return localized(
        "⚠️ Не удалось подтвердить операцию. Проверьте раздел «Финансы» перед повтором.",
        "⚠️ Could not verify the entry. Check Finances before retrying.",
        "⚠️ ჩანაწერი ვერ დადასტურდა. შეამოწმეთ ფინანსები.",
      );
    const amountText =
      (minor > 0 ? "+" : "−") +
      (Math.abs(minor) / 100).toFixed(2) +
      " " +
      currency;
    const emoji = minor > 0 ? "💰" : "💸";
    lines.push(
      localized(
        `${emoji} ${amountText}${account ? " на " + account.name : " · без счёта"} · ${category ?? "Без категории"} · ${date.split("-").reverse().join(".")}`,
        `${emoji} ${amountText}${account ? " to " + account.name : ""} · ${category ?? "Uncategorised"} · ${date}`,
        `${emoji} ${amountText}${account ? " " + account.name + "-ზე" : ""} · ${category ?? "კატეგორიის გარეშე"} · ${date}`,
      ),
    );
  }
  const after = await garage(m);
  const affected = [
    ...new Map(
      resolved
        .filter((r) => r.account)
        .map((r) => [r.account!.name + " " + r.currency, r.account!]),
    ).values(),
  ];
  const balanceText = affected
    .map((a) => {
      const b = after.balances.find(
        (x) => x.name === a.name && x.currency === a.currency,
      );
      return b
        ? localized(
            `💵 Остаток ${a.name}: ${(b.balance / 100).toFixed(2)} ${a.currency}.`,
            `💵 Balance of ${a.name}: ${(b.balance / 100).toFixed(2)} ${a.currency}.`,
            `💵 ${a.name}-ის ნაშთი: ${(b.balance / 100).toFixed(2)} ${a.currency}.`,
          )
        : "";
    })
    .filter(Boolean)
    .join("\n");
  const head =
    lines.length > 1
      ? localized("✅ Записал:\n", "✅ Recorded:\n", "✅ ჩავწერე:\n")
      : localized("✅ Записал ", "✅ Recorded ", "✅ ჩავწერე ");
  return head + lines.join("\n") + (balanceText ? "\n" + balanceText : "");
}

// Garage history, spending and the next service all derive from one private
// finance record. A retried confirmation checks the same record by key.
async function recordVehicle(
  m: Memory,
  p: VehicleProposal,
  key: string,
  origin: Origin,
  today: string,
  rules: Awaited<ReturnType<typeof personalRules>>,
  t: (ru: string, en: string, ka: string) => string,
) {
  const stale = t(
    "Не удалось подтвердить запись. Проверьте историю машины и счёт перед повтором.",
    "Could not verify. Check Garage and Finances before retrying.",
    "შეამოწმეთ ავტოფარეხი და ფინანსები.",
  );
  const read = async () =>
    (
      await m.rows(
        "SELECT id,body,meta,private,active FROM messages WHERE owner_id='local' AND external_id=?",
        "item." + key,
      )
    )[0];
  const body = p.folder + " · " + p.label;
  const meta = {
    kind: "finance",
    wallet: p.wallet,
    minor: p.minor,
    currency: p.currency,
    folder: p.folder,
    vehicle: p.vehicle,
    date: p.date,
    ...(p.service ? { service: true } : {}),
    ...(p.mileage != null ? { mileage: p.mileage } : {}),
    ...(p.intervalKm ? { intervalKm: p.intervalKm } : {}),
    ...(p.intervalMonths ? { intervalMonths: p.intervalMonths } : {}),
  };
  let row = await read();
  if (!row) {
    const fresh = await planVehicle(m, p.source, today, rules, t, p.changes);
    if (!fresh?.draft || JSON.stringify(fresh.draft) !== JSON.stringify(p))
      return t(
        "Данные изменились. Пришлите команду заново, чтобы сверить её перед записью.",
        "Details changed. Repeat the request for a new preview.",
        "მონაცემები შეიცვალა. გაიმეორეთ მოთხოვნა.",
      );
    try {
      await life(m, "save", { key, body, private: true, ...meta }, undefined, {
        origin,
        financeAccess: true,
        vehicleVersions: {
          car: p.version,
          book: p.book,
          previous: p.previous,
          service: p.service,
        },
      });
    } catch (error) {
      if (!(error instanceof Failure && error.code === 409)) throw error;
    }
    row = await read();
  }
  if (!row?.active || !row.private || row.body !== body) return stale;
  const saved = format(row).meta;
  if (
    saved.origin?.chat !== origin.chat ||
    Object.entries(meta).some(([k, v]) => saved[k] !== v) ||
    saved.scheduled ||
    saved.toWallet
  )
    return stale;
  const after = await garage(m);
  if (!after.book.assistantAccess) return stale;
  const wallet = after.balances.find(
    (b) => b.name === p.wallet && b.currency === p.currency,
  );
  const car = after.cars.find((c) => c.vehicle === p.vehicle);
  if (
    !wallet ||
    !car ||
    ((p.intervalKm || p.intervalMonths) &&
      !car.maintenance.some((s) => s.id === row.id))
  )
    return stale;
  return [
    t(
      "✅ Записал в гараж и финансы",
      "✅ Saved in Garage and Finances",
      "✅ ჩაიწერა ავტოფარეხსა და ფინანსებში",
    ),
    "🚗 " + body + " · " + p.date,
    "💸 −" + (-p.minor / 100).toFixed(2) + " " + p.currency + " · " + p.wallet,
    "💵 " +
      t("Остаток", "Balance", "ნაშთი") +
      " · " +
      (wallet.balance / 100).toFixed(2) +
      " " +
      p.currency,
    serviceTiming(p, t),
  ]
    .filter(Boolean)
    .join("\n");
}

async function talk(m: Memory, input: unknown, respond?: Dialogue) {
  const { thread, key, query, zone, retry } = z
    .strictObject({
      thread: uuid,
      key: uuid,
      query: z.string().trim().min(1).max(1000),
      zone: zoneSchema.optional(),
      retry: z.boolean().optional(),
    })
    .parse(input);
  if (secret(query)) throw new Failure(422);
  const ext = "chat." + key;
  const [prior] = await m.rows(
    "SELECT id,body,meta,created,active FROM messages WHERE external_id=?",
    ext,
  );
  if (prior && (prior.body !== query || format(prior).meta.thread !== thread))
    throw new Failure(409);
  const [done] = prior
    ? await m.rows(
        "SELECT id,meta FROM messages WHERE active=1 AND json_extract(meta,'$.parent')=? AND json_extract(meta,'$.kind')='assistant' LIMIT 1",
        prior.id,
      )
    : [];
  if (done && (!retry || !format(done).meta.retryable)) return { id: done.id };
  if (retry && (!done || !prior?.active)) throw new Failure(409);
  const [setting, financeAllowed, rules, conversation] = await Promise.all([
    currentSettings(m),
    financialPermission(m),
    personalRules(m),
    m.rows(
      "SELECT m.id,m.created,json_extract(m.meta,'$.vehicleInput') AS vehicleInput,json_extract(m.meta,'$.account') AS account,json_extract(m.meta,'$.proposalZone') AS proposalZone,json_extract(m.meta,'$.proposal') AS proposal,json_extract(m.meta,'$.topic') AS topic,substr(m.body,1,750) AS body,json_extract(m.meta,'$.kind') AS kind,json_extract(m.meta,'$.financialContext') AS finance,json_extract(m.meta,'$.grounded') AS grounded,json_extract(m.meta,'$.webTurn') AS webTurn,json_extract(m.meta,'$.protectedLife') AS protectedLife,json_extract(m.meta,'$.memoryProject') AS project,p.body AS prompt FROM messages m LEFT JOIN messages p ON p.id=json_extract(m.meta,'$.parent') AND p.active=1 AND json_extract(p.meta,'$.thread')=json_extract(m.meta,'$.thread') WHERE m.active=1 AND json_extract(m.meta,'$.thread')=? AND json_extract(m.meta,'$.kind') IN ('user','assistant') AND m.external_id<>? ORDER BY coalesce(p.rowid,m.rowid) DESC,m.rowid DESC LIMIT 12",
      thread,
      ext,
    ),
  ]);
  const savedPrefs = parseSettings(setting);
  const prefs = savedPrefs ?? {
    name: "Лира",
    style: "Отвечай кратко и дружелюбно.",
    language: "Русский",
  };
  const localized = (ru: string, en: string, ka: string) =>
    prefs.language === "ქართული" ? ka : prefs.language === "English" ? en : ru;
  const question =
    /[?？]|^(?:სად|ვინ|როდის|რა|რომელი|რატომ|რამდენი|როგორ|მითხარი|შემახსენე|где|кто|когда|как|сколько|почему|расскажи|напомни|which|what|how|where|who|when|why)(?!\p{L})|^како[йеяюи]/iu.test(
      query,
    );
  const note = explicitNote(query);
  const createReminder = !note && reminderRequest(query);
  const last = conversation[0];
  const recent =
    last?.kind === "assistant" &&
    last.prompt &&
    m.now() - Date.parse(String(last.created)) <= 600000;
  const account =
    recent && last.account
      ? accountContext.safeParse(JSON.parse(String(last.account))).data
      : undefined;
  const pending =
    recent &&
    last.proposal &&
    last.proposalZone === (savedPrefs?.zone ?? zone ?? "Asia/Tbilisi")
      ? proposalSchema.safeParse(JSON.parse(String(last.proposal))).data
      : undefined;
  const correction =
    pending?.kind === "finance" || pending?.kind === "vehicle"
      ? /^(?:(?:нет|поправка|no)[, ]+)?(сумма|категория|сч[её]т|amount|category|account|თანხა|კატეგორია|ანგარიში)[: ]+([^?？\n]{1,80})$/iu.exec(
          query,
        )
      : null;
  const scenario = spendingScenario(query, account);
  const commitEstimate = saveEstimate.test(query);
  const journal = journalRequest.test(query);
  const undo = undoRequest.test(query);
  const ruleCommand = personalCommand(query);
  const matched = financeAllowed ? matchingRules(rules, query) : [];
  const alias = matched.find((r) => r.kind === "account");
  const aliasRead =
    !!alias &&
    /^(?:(?:а )?сколько (?:у меня )?(?:на|в) |а на |баланс |balance |how much (?:is )?(?:on|in) |რამდენი )/iu.test(
      query,
    ) &&
    !/\d|если|расход|доход|вчера|курс|потрат|за |будет|в прошлом|yesterday|spent|if /iu.test(
      query,
    );
  const directBalance = aliasRead || asksCurrentBalance(query, !!last?.finance);
  const localZone = savedPrefs?.zone ?? zone ?? "Asia/Tbilisi";
  const requestTime = prior?.created
    ? Date.parse(String(prior.created))
    : m.now();
  const nowLocal = localClock(requestTime, localZone);
  const birth = birthdayRequest(
    query,
    nowLocal.slice(0, 10),
    !!recent && last.topic === "birth-needed",
  );
  const analysis =
    !note &&
    !createReminder &&
    !ruleCommand &&
    !rememberRequest(query) &&
    !scenario &&
    !correction &&
    !financeActionRequest(query)
      ? analyticsRequest(query, recent ? String(last.topic) : undefined)
      : undefined;
  const vehicleText =
    recent &&
    vehicleFollowup(query) &&
    (last.topic === "vehicle-mileage" || pending?.kind === "vehicle")
      ? (pending?.kind === "vehicle"
          ? pending.source
          : String(last.vehicleInput ?? last.prompt)) +
        " " +
        query
      : query;
  const vehicleIntent =
    !analysis &&
    !note &&
    !createReminder &&
    !ruleCommand &&
    !rememberRequest(query) &&
    !scenario &&
    !/заметк|блокнот|\bnote\b|ჩანაწერ/iu.test(query) &&
    vehicleRequest(vehicleText);
  const vehicle =
    vehicleIntent && financeAllowed
      ? await planVehicle(
          m,
          vehicleText,
          nowLocal.slice(0, 10),
          rules,
          localized,
          pending?.kind === "vehicle" && vehicleText !== query
            ? pending.changes
            : undefined,
        )
      : undefined;
  const vehicleTurn =
    !!vehicle || !!(vehicleIntent && vehicleIntent.specific && !financeAllowed);
  const control = !!(
    birth ||
    analysis ||
    vehicleTurn ||
    correction ||
    ruleCommand ||
    journal ||
    undo ||
    scenario ||
    commitEstimate
  );
  const remember = rememberRequest(query);
  const money = mentionsMoney(query);
  const noteRequest =
    /(?:блокнот|заметк|записн\p{L}* книжк|\bnotebook\b|\bnote\b|ჩანაწერ|ბლოკნოტ)/iu.test(
      query,
    );
  const financeAction =
    !directBalance &&
    !remember &&
    !noteRequest &&
    (!createReminder || money) &&
    financeActionRequest(query);
  const explicitProject = namedProject(query);
  const memoryProject =
    explicitProject ??
    conversation.find((row) => row.project)?.project ??
    undefined;
  const profile = memoryProfile(
    query,
    typeof memoryProject === "string" ? memoryProject : undefined,
  );
  const confirm = confirmAction.test(query);
  const cancel = cancelAction.test(query) && !!last?.proposal;
  const previous = last?.finance
    ? "finances"
    : (last?.topic ??
      (last?.protectedLife && !last?.proposal ? "garage" : null));
  const knownFinance = directBalance || asksFinance(query);
  const agendaDay =
    recent &&
    /^(agenda|tasks|calendar|reminders)$/u.test(String(last.topic)) &&
    /^(?:а |и |and |what about |და )?(сегодня|завтра|послезавтра|today|tomorrow|day after tomorrow|დღეს|ხვალ|ზეგ)[?! .]*$/iu.exec(
      query,
    )?.[1];
  let route: Intent = { intent: "chat" };
  if (prior) {
    route = intentSchema.safeParse(format(prior).meta.route).data ?? route;
  } else if (note) {
    route = note;
  } else if (agendaDay) {
    const offset = /послезавтра|day after tomorrow|ზეგ/iu.test(agendaDay)
      ? 2
      : /завтра|tomorrow|ხვალ/iu.test(agendaDay)
        ? 1
        : 0;
    const date = new Date(nowLocal.slice(0, 10) + "T12:00:00Z");
    date.setUTCDate(date.getUTCDate() + offset);
    route = {
      intent: routeName.parse(last.topic),
      date: date.toISOString().slice(0, 10),
    };
  } else if (
    !control &&
    m.ai.classifyIntent &&
    !confirm &&
    !cancel &&
    !remember &&
    !financeAction &&
    !createReminder &&
    (!knownFinance || noteRequest) &&
    !memoryProject &&
    (!profile || question || noteRequest) &&
    !recallRequest(query) &&
    !(money && !financeAllowed && !noteRequest) &&
    !skipIntent(
      query,
      !!(last?.grounded || last?.webTurn),
      previous === "garage",
    )
  ) {
    route = await classify(
      m.ai.classifyIntent,
      {
        query,
        localTime: nowLocal + " " + localZone,
        ...(routeName.safeParse(previous).success
          ? { previous: String(previous) }
          : {}),
      },
      requestTime,
      localZone,
    );
  }
  const module = readModule.safeParse(route.intent).data;
  const balanceQuestion = directBalance || route.intent === "balance";
  const financeQuestion =
    knownFinance || balanceQuestion || route.intent === "finances";
  const inferredEntry = route.intent === "income" || route.intent === "expense";
  const financialTurn =
    !!analysis ||
    vehicleTurn ||
    !!correction ||
    !!scenario ||
    commitEstimate ||
    financeQuestion ||
    financeAction ||
    money ||
    inferredEntry ||
    ((confirm || cancel) && !!last?.finance);
  const isFinancial = (row: Row) =>
    !!row.finance ||
    [row.body, row.prompt].some(
      (value) =>
        asksFinance(String(value ?? "")) ||
        financeActionRequest(String(value ?? "")) ||
        /💰|💸|💵|\b(?:GEL|USD|EUR|RUB)\b/u.test(String(value ?? "")),
    );
  // A financial answer can be used for a follow-up, but must not make
  // unrelated turns financial merely because it remains in the window.
  const useFinanceHistory =
    financeAllowed &&
    (financialTurn ||
      (!profile &&
        conversation[0] &&
        isFinancial(conversation[0]) &&
        /^(?:а |и |туда же|почему|объясни|продолжи|ещ[её]|and |why|what about|და |რატომ)/iu.test(
          query,
        )));
  const history = conversation
    .filter(
      (row) =>
        !row.protectedLife &&
        (useFinanceHistory || !isFinancial(row)) &&
        (!memoryProject || !row.project || row.project === memoryProject),
    )
    .map(({ body, kind, grounded }) => ({
      body,
      kind,
      ...(grounded ? { grounded } : {}),
    }));
  const historyHasFinancialContext =
    useFinanceHistory && conversation.some(isFinancial);
  const user = prior?.active
    ? { id: prior.id }
    : await m.save(
        {
          key: ext,
          body: query,
          private:
            control ||
            question ||
            route.intent !== "chat" ||
            financialTurn ||
            createReminder ||
            historyHasFinancialContext ||
            !profile,
        },
        null,
        JSON.stringify({
          thread,
          kind: "user",
          ...(control ? { protectedLife: true } : {}),
          ...(birth && "value" in birth ? { ownerBirthday: birth.value } : {}),
          ...(confirm && last?.proposal ? { accepted: last.id } : {}),
          ...(route.intent !== "chat" ? { route } : {}),
          ...(financialTurn ? { financialContext: true } : {}),
          ...(memoryProject ? { memoryProject } : {}),
          ...(profile && !control && route.intent === "chat"
            ? { memoryClass: profile }
            : {}),
        }),
      );
  const origin = (count = 1): Origin => ({
    chat: thread,
    request: String(user.id),
    grouped: count !== 1,
  });
  const receipt = (
    body: string,
    proposal?: Proposal,
    topic?: string,
    account?: z.infer<typeof accountContext>,
  ) =>
    m.save(
      { key: ext + ".reply", private: true, body },
      null,
      JSON.stringify({
        thread,
        kind: "assistant",
        parent: user.id,
        refs: [],
        protectedLife: true,
        ...(topic === "vehicle-mileage" ? { vehicleInput: vehicleText } : {}),
        ...(account ? { account } : {}),
        ...(topic ? { topic } : {}),
        ...(financialTurn ? { financialContext: true } : {}),
        ...(proposal ? { proposal, proposalZone: localZone } : {}),
      }),
    );
  const clarify = localized(
    "Ничего не изменил. Уточните, что и в какой раздел записать.",
    "Nothing changed. What should I record and where?",
    "არაფერი შეცვლილა. რა ჩავწერო და სად?",
  );
  const noFinance = localized(
    "Операцию не записал. Включите «Доступ ассистента» в настройках финансов.",
    "Nothing recorded. Enable assistant access in Finances.",
    "არ ჩაიწერა. ჩართეთ ასისტენტის წვდომა ფინანსებში.",
  );
  const decision = localized(
    "Ответьте «Подтверждаю» или «Отмена» в течение 10 минут.",
    "Reply “Confirm” or “Cancel” within 10 minutes.",
    "10 წუთში მომწერეთ „ვადასტურებ“ ან „გაუქმება“.",
  );
  if (birth) {
    const answer = await birthdayAnswer(
      m,
      birth,
      nowLocal.slice(0, 10),
      String(user.id),
      localized,
    );
    return receipt(answer.body, undefined, answer.topic);
  }
  if (analysis) {
    const report = financeAllowed
      ? await analytics(m, nowLocal.slice(0, 10), {
          assistant: true,
          query,
          wallet: !bankIn(query) ? alias?.value : undefined,
        })
      : null;
    if (!report)
      return receipt(
        localized(
          "Для аналитики включите «Доступ ассистента» в настройках финансов.",
          "Enable assistant access in Finance settings for analysis.",
          "ჩართეთ ასისტენტის წვდომა ფინანსების პარამეტრებში.",
        ),
        undefined,
        "finances",
      );
    return receipt(
      analyticsAnswer(report, analysis, localized),
      undefined,
      "analytics-" + analysis,
    );
  }
  if (vehicleTurn) {
    if (!vehicle) return receipt(noFinance);
    return receipt(
      vehicle.message + (vehicle.draft ? "\n" + decision : ""),
      vehicle.draft,
      vehicle.follow ? "vehicle-mileage" : "vehicle",
    );
  }
  if (ruleCommand)
    return receipt(
      await applyPersonalCommand(
        m,
        ruleCommand,
        rules,
        key,
        financeAllowed,
        localized,
      ),
      undefined,
      "rules",
    );
  if (journal)
    return receipt(
      await actionLog(m, thread, financeAllowed, localized, localZone),
      undefined,
      "journal",
    );
  if (undo) {
    const target = await undoTarget(
      m,
      thread,
      query,
      financeAllowed,
      localized,
    );
    if (!target)
      return receipt(
        localized(
          "Ничего не отменил. Доступна только последняя одиночная запись этого чата, если её ещё не меняли и уведомление не отправлено.",
          "Only the last unchanged single action in this chat can be undone before delivery.",
          "მხოლოდ ბოლო უცვლელი მოქმედების გაუქმებაა შესაძლებელი.",
        ),
      );
    return receipt(
      localized("Отменить запись?", "Undo this entry?", "გავაუქმო ჩანაწერი?") +
        "\n" +
        target.label +
        "\n" +
        decision,
      { kind: "undo", id: target.id, finance: target.finance },
      "undo",
    );
  }
  if (cancel)
    return receipt(
      localized(
        "Отменено. Ничего не записал.",
        "Cancelled. Nothing recorded.",
        "გაუქმდა. არაფერი ჩაიწერა.",
      ),
    );
  const previewEntry = (draft: FinanceActionDraft, notice = "") =>
    receipt(
      notice +
        "📝 " +
        (draft.direction === "in" ? "+" : "−") +
        draft.amount.toFixed(2) +
        " " +
        draft.currency +
        " · " +
        draft.account +
        " · " +
        draft.date +
        (draft.category ? " · " + draft.category : "") +
        "\n" +
        decision,
      { kind: "finance", draft },
      "finances",
    );
  if (correction && pending?.kind === "vehicle") {
    if (!financeAllowed) return receipt(noFinance);
    const [, field, raw] = correction;
    const value = raw.trim().replace(/[.!]$/u, "");
    const changes = { ...pending.changes };
    if (/сумма|amount|თანხა/iu.test(field)) {
      if (!/^\d+(?:[.,]\d{1,2})?$/u.test(value)) return receipt(clarify);
      changes.minor = -Math.round(Number(value.replace(",", ".")) * 100);
    } else if (/сч[её]т|account|ანგარიში/iu.test(field)) {
      changes.account = value;
    } else return receipt(clarify);
    const revised = await planVehicle(
      m,
      pending.source,
      nowLocal.slice(0, 10),
      rules,
      localized,
      changes,
    );
    if (!revised?.draft || revised.draft.vehicle !== pending.vehicle)
      return receipt(clarify);
    return receipt(revised.message + "\n" + decision, revised.draft, "vehicle");
  }
  if (correction && pending?.kind === "finance") {
    if (!financeAllowed) return receipt(noFinance);
    const { book, balances } = await garage(m);
    if (!book.assistantAccess) return receipt(noFinance);
    const [, field, raw] = correction;
    const value = raw.trim().replace(/[.!]$/u, "");
    const draft = { ...pending.draft };
    if (/сумма|amount|თანხა/iu.test(field)) {
      if (!/^\d+(?:[.,]\d{1,2})?$/u.test(value)) return receipt(clarify);
      draft.amount = Number(value.replace(",", "."));
      if (!draft.amount || draft.amount > 1e10) return receipt(clarify);
    } else if (/категория|category|კატეგორია/iu.test(field)) {
      const label = book[draft.direction].find(
        (c) => c.toLowerCase() === value.toLowerCase(),
      );
      if (!label) return receipt(clarify);
      draft.category = label;
    } else {
      const options = accountOptions(balances, value).filter(
        (b) => b.currency === draft.currency,
      );
      if (options.length !== 1) return receipt(clarify);
      draft.account = options[0].name;
    }
    return previewEntry(draft);
  }
  if (confirm) {
    const proposal =
      !prior || format(prior).meta.accepted === last?.id ? pending : undefined;
    if (!proposal)
      return receipt(
        localized(
          "Нет активной операции для подтверждения. Повторите запрос.",
          "No pending action. Repeat the request.",
          "დასადასტურებელი მოქმედება არ არის.",
        ),
      );
    if (proposal.kind === "undo") {
      if (proposal.finance && !financeAllowed) return receipt(noFinance);
      return receipt(
        (await undoAction(m, thread, proposal.id, String(user.id)))
          ? localized(
              "↩️ Действие отменено. Запись больше не активна.",
              "↩️ Undone. Entry is inactive.",
              "↩️ მოქმედება გაუქმდა.",
            )
          : localized(
              "Не отменил. Запись изменилась или недоступна.",
              "Not undone. The entry changed or is unavailable.",
              "ჩანაწერი შეიცვალა ან მიუწვდომელია.",
            ),
      );
    }
    const itemKey = await actionKey(String(last.id), "confirmed", 0);
    if (proposal.kind === "vehicle") {
      if (!financeAllowed) return receipt(noFinance);
      return receipt(
        await recordVehicle(
          m,
          proposal,
          itemKey,
          origin(),
          nowLocal.slice(0, 10),
          rules,
          localized,
        ),
        undefined,
        "vehicle",
      );
    }
    if (proposal.kind === "finance") {
      if (!financeAllowed) return receipt(noFinance);
      const { book, balances } = await garage(m);
      if (!book.assistantAccess) return receipt(noFinance);
      if (
        (proposal.draft.category &&
          !book[proposal.draft.direction].includes(proposal.draft.category)) ||
        !balances.some(
          (b) =>
            b.name === proposal.draft.account &&
            b.currency === proposal.draft.currency,
        )
      )
        return receipt(clarify);
      return receipt(
        await recordFinanceDrafts(
          m,
          origin(),
          [proposal.draft],
          String(last.prompt),
          itemKey,
          book,
          balances,
          localZone,
          localized,
        ),
      );
    }
    if (proposal.kind !== "note" && proposal.date && proposal.time)
      return receipt(
        await recordReminderDrafts(m, origin(), [proposal], itemKey, localZone),
        undefined,
        "agenda",
      );
    if (proposal.kind !== "note" && proposal.kind !== "task")
      return receipt(clarify);
    const saved = (await life(
      m,
      "save",
      {
        key: itemKey,
        kind: proposal.kind,
        body: proposal.title,
        private: true,
        ...(proposal.kind === "task" && proposal.date
          ? { date: proposal.date }
          : {}),
      },
      undefined,
      { chatItem: true, origin: origin() },
    )) as { id: string };
    const [verified] = await m.rows(
      "SELECT id FROM messages WHERE owner_id='local' AND id=? AND active=1 AND body=? AND json_extract(meta,'$.kind')=?",
      saved.id,
      proposal.title,
      proposal.kind,
    );
    if (!verified)
      return receipt(
        localized(
          "Не удалось проверить запись.",
          "Cannot verify the saved entry.",
          "ჩანაწერი ვერ დადასტურდა.",
        ),
      );
    return receipt(
      (proposal.kind === "note"
        ? localized("📝 В блокноте", "📝 In Notes", "📝 ჩანაწერები")
        : localized("✅ В задачах", "✅ In Tasks", "✅ დავალებები")) +
        "\n" +
        proposal.title,
      undefined,
      proposal.kind === "task" ? "tasks" : "notes",
    );
  }
  if (scenario || commitEstimate) {
    if (!financeAllowed) return receipt(noFinance);
    const { book, balances } = await garage(m);
    if (!book.assistantAccess) return receipt(noFinance);
    const name = scenario?.name ?? account?.name;
    const currency = scenario
      ? (scenario.currency ?? scenario.previousCurrency)
      : account?.currency;
    const minor = scenario?.minor ?? account?.expense;
    const options = (name ? accountOptions(balances, name) : balances).filter(
      (b) => !currency || b.currency === currency,
    );
    if (
      options.length !== 1 ||
      !minor ||
      secret(options[0].name) ||
      !Number.isSafeInteger(options[0].balance - minor)
    )
      return receipt(
        localized(
          "Ничего не записал. Уточните сумму, счёт и валюту, например «А если потрачу 300 GEL с BOG?»",
          "Nothing recorded. Specify amount, account and currency.",
          "მიუთითეთ თანხა, ანგარიში და ვალუტა.",
        ),
      );
    const b = options[0];
    if (commitEstimate) {
      const draft: FinanceActionDraft = {
        direction: "out",
        amount: minor / 100,
        account: b.name,
        currency: b.currency,
        category: null,
        date: nowLocal.slice(0, 10),
        note: localized("Расход", "Expense", "ხარჯი"),
      };
      return previewEntry(draft);
    }
    const remaining = b.balance - minor;
    return receipt(
      "🧮 " +
        b.name +
        " · " +
        (b.balance / 100).toFixed(2) +
        " − " +
        (minor / 100).toFixed(2) +
        " = " +
        (remaining / 100).toFixed(2) +
        " " +
        b.currency +
        "\n" +
        localized(
          "Это расчёт. Расход не записан.",
          "Estimate only. No expense recorded.",
          "ეს გამოთვლაა. ხარჯი არ ჩაწერილა.",
        ),
      undefined,
      "balance",
      { name: b.name, currency: b.currency, expense: minor },
    );
  }
  if ((financeAction || inferredEntry) && !createReminder && matched.length) {
    const { book, balances } = await garage(m);
    if (!book.assistantAccess || !financeAllowed) return receipt(noFinance);
    const category = matched.find((r) => r.kind === "category");
    const specific =
      bankIn(query) ||
      balances.some((b) => query.toLowerCase().includes(b.name.toLowerCase()));
    const mapped = alias && !specific ? alias.value : null;
    if (
      matched.filter((r) => r.kind === "account").length > 1 ||
      matched.filter((r) => r.kind === "category").length > 1 ||
      (mapped && !balances.some((b) => b.name === mapped)) ||
      (category && !book.out.includes(category.value))
    )
      return receipt(clarify);
    const text = mapped ? query + " " + mapped : query;
    const [parsed] = await interpretFinanceActions(
      text,
      requestTime,
      localZone,
      balances,
      book,
    );
    if (!parsed) return receipt(clarify);
    const direction = inferredEntry
      ? route.intent === "income"
        ? "in"
        : "out"
      : parsed.direction;
    const draft = proposedEntry(
      text,
      direction,
      balances,
      route.date ?? parsed.date ?? nowLocal.slice(0, 10),
    );
    if (
      !draft ||
      draft.amount !== parsed.amount ||
      draft.amount < 0.01 ||
      (mapped && draft.account !== mapped)
    )
      return receipt(clarify);
    draft.category =
      parsed.category ??
      (direction === "out" ? (category?.value ?? null) : null);
    draft.note = parsed.note;
    draft.category ??= await suggestCategory(m, draft, book.out);
    return previewEntry(draft);
  }
  if (route.intent === "clarify") return receipt(clarify);
  if (isIntentWrite(route.intent)) {
    let proposal: Proposal;
    let preview: string;
    if (inferredEntry) {
      if (!financeAllowed) return receipt(noFinance);
      const { book, balances } = await garage(m);
      if (!book.assistantAccess) return receipt(noFinance);
      const draft = proposedEntry(
        query,
        route.intent === "income" ? "in" : "out",
        balances,
        route.date ?? nowLocal.slice(0, 10),
      );
      if (!draft)
        return receipt(
          localized(
            "Не записал. Укажите доход или расход, одну сумму, валюту и счёт.",
            "Specify one income or expense, amount, currency and account.",
            "მიუთითეთ ოპერაცია, თანხა, ვალუტა და ანგარიში.",
          ),
        );
      draft.category = await suggestCategory(m, draft, book.out);
      return previewEntry(draft);
    } else {
      const checked = proposalSchema.safeParse(
        route.intent === "note"
          ? { kind: "note", title: route.title }
          : {
              kind: route.intent,
              title: route.title,
              date: route.date ?? null,
              time: route.time ?? null,
            },
      );
      if (
        !checked.success ||
        checked.data.kind === "finance" ||
        checked.data.kind === "vehicle" ||
        checked.data.kind === "undo"
      )
        return receipt(clarify);
      proposal = checked.data;
      if (
        proposal.kind !== "note" &&
        ((!proposal.date && proposal.time) ||
          (proposal.kind !== "task" && (!proposal.date || !proposal.time)))
      )
        return receipt(
          localized(
            "Укажите дело, дату и время в одном сообщении. Пока ничего не записал.",
            "Please specify the date and time. Nothing saved.",
            "მიუთითეთ თარიღი და დრო. ჯერ არ ჩამიწერია.",
          ),
        );
      const label = {
        note: localized("Блокнот", "Notes", "ჩანაწერები"),
        task: localized("Задачи", "Tasks", "დავალებები"),
        event: localized("Календарь", "Calendar", "კალენდარი"),
        reminder: localized("Напоминания", "Reminders", "შეხსენებები"),
      };
      preview = [
        label[proposal.kind],
        proposal.title,
        proposal.kind !== "note" ? proposal.date : null,
        proposal.kind !== "note" ? proposal.time : null,
        proposal.kind !== "note" && proposal.time ? localZone : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    return receipt(
      "📝 " +
        preview +
        "\n" +
        localized(
          "Записать? Ответьте «Подтверждаю» или «Отмена» в течение 10 минут.",
          "Save? Reply “Confirm” or “Cancel” within 10 minutes.",
          "ჩავწერო? 10 წუთში მომწერეთ „ვადასტურებ“ ან „გაუქმება“.",
        ),
      proposal,
      route.intent,
    );
  }
  if (
    module &&
    (module === "agenda" ||
      module === "tasks" ||
      module === "calendar" ||
      module === "reminders")
  ) {
    const scopes = {
      agenda: ["task", "event", "reminder"],
      tasks: ["task"],
      calendar: ["event"],
      reminders: ["reminder"],
    };
    // Chat-created alerts are rendered only for the signed-in owner, never
    // passed to a model or included in the next turn's history.
    const day = route.date ?? null;
    const rows = await m.rows(
      "SELECT substr(body,1,200) AS title,json_extract(meta,'$.kind') AS kind,json_extract(meta,'$.date') AS day,json_extract(meta,'$.time') AS clock FROM messages WHERE owner_id='local' AND active=1 AND (private=0 OR json_extract(meta,'$.chatItem')=1) AND coalesce(json_extract(meta,'$.archived'),0)=0 AND coalesce(json_extract(meta,'$.done'),0)=0 AND json_extract(meta,'$.kind') IN (SELECT value FROM json_each(?)) AND ((? IS NOT NULL AND json_extract(meta,'$.date')=?) OR (? IS NULL AND (json_extract(meta,'$.kind')='task' OR json_extract(meta,'$.date')>=?))) ORDER BY coalesce(day,'9999'),clock,rowid DESC LIMIT 16",
      JSON.stringify(scopes[module]),
      day,
      day,
      day,
      nowLocal.slice(0, 10),
    );
    const list = rows
      .filter((r) => !secret(String(r.title)))
      .map((r) =>
        [
          r.kind === "event" ? "📅" : r.kind === "task" ? "✅" : "⏰",
          r.day,
          r.clock,
          r.title,
        ]
          .filter(Boolean)
          .join(" "),
      );
    if (list.length > 15)
      list[15] = localized(
        "Остальные записи доступны в приложении.",
        "More entries in the app.",
        "სხვა ჩანაწერები აპშია.",
      );
    return receipt(
      list.join("\n") ||
        [
          day,
          localized(
            "Активных записей не нашёл.",
            "No matching active entries.",
            "აქტიური ჩანაწერები ვერ მოიძებნა.",
          ),
        ]
          .filter(Boolean)
          .join(" · "),
      undefined,
      module,
    );
  }
  if (remember && !createReminder) {
    const [saved] = await m.rows(
      "SELECT id FROM messages WHERE id=? AND owner_id='local' AND active=1 AND private=0 AND EXISTS (SELECT 1 FROM terms WHERE id=messages.id)",
      user.id,
    );
    const receipt = saved
      ? localized(
          "✅ Запомнил. Запись доступна в разделе «Память».",
          "✅ Saved to Memory.",
          "✅ მეხსიერებაში შევინახე.",
        )
      : financialTurn
        ? localized(
            "Финансовые данные не добавил в память. Операций не проводил.",
            "Financial data was not saved to memory. No transaction was recorded.",
            "ფინანსური მონაცემები მეხსიერებაში არ შენახულა. ოპერაცია არ შესრულებულა.",
          )
        : localized(
            "Не сохранил в долгосрочную память. Уточните факт отдельным сообщением.",
            "Not saved to memory. State the fact separately.",
            "მეხსიერებაში არ შენახულა. ფაქტი ცალკე მომწერეთ.",
          );
    return m.save(
      { key: ext + ".reply", body: receipt, private: true },
      null,
      JSON.stringify({
        thread,
        kind: "assistant",
        parent: user.id,
        refs: saved ? [user.id] : [],
      }),
    );
  }
  // Only genuinely mixed messages (finance AND reminders together) need the
  // unified planner. Pure reminders use the dedicated branch below, which
  // resolves short relative delays ("через 15 секунд") locally with second
  // precision — a model round trip would eat the interval and only sees whole
  // minutes.
  if (createReminder && financeAction && financeAllowed && m.ai.planActions) {
    const timeZone = savedPrefs?.zone ?? zone ?? "Asia/Tbilisi";
    const { book, balances } = await garage(m);
    const plan = await savedPlan(
      m,
      key + ".mixed",
      String(user.id),
      async () => {
        try {
          return await m.ai.planActions?.({
            query,
            now: new Intl.DateTimeFormat("sv-SE", {
              timeZone,
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            }).format(requestTime),
            zone: timeZone,
            accounts: balances.map(({ name, currency }) => ({
              name,
              currency,
            })),
            categories: { in: book.in, out: book.out },
            history: history.map((h) => ({
              kind: String(h.kind),
              body: String(h.body),
            })),
          });
        } catch {
          return null;
        }
      },
    );
    if (plan && (plan.finance.length || plan.reminders.length)) {
      const parts: string[] = [];
      if (plan.reminders.length)
        parts.push(
          await recordReminderDrafts(
            m,
            origin(plan.finance.length + plan.reminders.length),
            plan.reminders,
            key,
            timeZone,
          ),
        );
      if (plan.finance.length)
        parts.push(
          book.assistantAccess && (await financialPermission(m))
            ? await recordFinanceDrafts(
                m,
                origin(plan.finance.length + plan.reminders.length),
                plan.finance,
                query,
                plan.reminders.length
                  ? await actionKey(key, "mixed-finance", 0)
                  : key,
                book,
                balances,
                timeZone,
                localized,
              )
            : localized(
                "Чтобы я мог записывать операции, включите «Доступ ассистента» в разделе «Финансы» → «Настройки».",
                "To let me record entries, enable assistant access under Finances → Settings.",
                "ჩანაწერების დასამატებლად ჩართეთ ასისტენტის წვდომა ფინანსების პარამეტრებში.",
              ),
        );
      return m.save(
        {
          key: ext + ".reply",
          body: parts.filter(Boolean).join("\n\n"),
          private: true,
        },
        null,
        JSON.stringify({
          thread,
          kind: "assistant",
          parent: user.id,
          financialContext: financeAllowed,
          refs: [],
        }),
      );
    }
  }
  if (createReminder) {
    const timeZone = savedPrefs?.zone ?? zone ?? "UTC";
    const drafts = await savedPlan(m, key + ".reminders", String(user.id), () =>
      interpretReminders(
        financeAction ? (reminderPart(query) ?? query) : query,
        requestTime,
        timeZone,
        m.ai.planReminder,
        history.map((h) => ({ kind: String(h.kind), body: String(h.body) })),
      ),
    );
    const message =
      (await recordReminderDrafts(
        m,
        origin(drafts.length),
        drafts,
        key,
        timeZone,
      )) +
      (financeAction
        ? "\n\n" +
          localized(
            "Финансовую часть этого запроса не записал. " +
              (financeAllowed
                ? "Отправьте её отдельно."
                : "Доступ к финансам выключен."),
            "The finance part was not recorded. Send it separately or check your finance access.",
            "ფინანსური ნაწილი არ ჩაიწერა. შეამოწმეთ ფინანსებზე წვდომა.",
          )
        : "");
    return m.save(
      { key: ext + ".reply", body: message, private: true },
      null,
      JSON.stringify({ thread, kind: "assistant", parent: user.id, refs: [] }),
    );
  }
  const identity =
    /^(?:როგორ გქვია|რა გქვია|ვინ ხარ|как тебя зовут|кто ты|какое у тебя имя|тво[её] имя|what(?:'s| is) your name|who are you)[?!. ]*$/iu.test(
      query,
    );
  if (identity)
    return m.save(
      {
        key: ext + ".reply",
        body:
          prefs.language === "ქართული"
            ? "მე მქვია " + prefs.name + ". მე თქვენი პირადი ასისტენტი ვარ."
            : prefs.language !== "English"
              ? "Меня зовут " + prefs.name + ". Я ваш персональный ассистент."
              : "I'm " + prefs.name + ", your personal assistant.",
        private: true,
      },
      null,
      JSON.stringify({ thread, kind: "assistant", parent: user.id, refs: [] }),
    );
  if (financeAction) {
    const timeZone = savedPrefs?.zone ?? zone ?? "Asia/Tbilisi";
    const say = (body: string) =>
      m.save(
        { key: ext + ".reply", body, private: true },
        null,
        JSON.stringify({
          thread,
          kind: "assistant",
          parent: user.id,
          financialContext: true,
          refs: [],
        }),
      );
    const { book, balances } = await garage(m);
    if (!book.assistantAccess)
      return say(
        localized(
          "Чтобы я мог записывать операции, включите «Доступ ассистента» в разделе «Финансы» → «Настройки».",
          "To let me record entries, enable assistant access under Finances → Settings.",
          "ჩანაწერების დასამატებლად ჩართეთ ასისტენტის წვდომა ფინანსების პარამეტრებში.",
        ),
      );
    const drafts = await savedPlan(
      m,
      key + ".finance",
      String(user.id),
      async () => {
        const proposed = await interpretFinanceActions(
          query,
          requestTime,
          timeZone,
          balances,
          { in: book.in, out: book.out },
          m.ai.planFinance,
          history.map((h) => ({ kind: String(h.kind), body: String(h.body) })),
        );
        const day = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(
          requestTime,
        );
        return proposed.map((d) => ({ ...d, date: d.date ?? day }));
      },
    );
    if (!drafts.length)
      return say(
        localized(
          "Не записал. Уточните сумму, валюту и счёт одной операции, например «Добавь 10 лари на BOG».",
          "Specify an amount, e.g. “Add 10 GEL to BOG” or “Spent 25 GEL on a taxi”.",
          "მიუთითეთ თანხა, მაგალითად „დაამატე 10 ლარი BOG-ზე“.",
        ),
      );
    // A new delivery key may still be an accidental second send. Ask instead
    // of suppressing it altogether: identical, intentional expenses are valid.
    if (drafts.length === 1 && drafts[0].account) {
      const draft = drafts[0];
      const options = accountOptions(balances, draft.account!).filter(
        (b) => !draft.currency || draft.currency === b.currency,
      );
      if (options.length === 1) {
        const wallet = options[0];
        const [same] = await m.rows(
          "SELECT f.id FROM messages f JOIN messages u ON u.id=json_extract(f.meta,'$.origin.request') WHERE f.owner_id='local' AND f.active=1 AND f.created>=? AND f.external_id<>? AND json_extract(f.meta,'$.origin.chat')=? AND json_extract(f.meta,'$.kind')='finance' AND json_extract(f.meta,'$.minor')=? AND json_extract(f.meta,'$.wallet')=? AND json_extract(f.meta,'$.currency')=? AND json_extract(f.meta,'$.date')=? AND u.body=? LIMIT 1",
          new Date(requestTime - 120000).toISOString(),
          "item." + key,
          thread,
          Math.round(draft.amount * 100) * (draft.direction === "in" ? 1 : -1),
          wallet.name,
          wallet.currency,
          draft.date,
          query,
        );
        if (same)
          return previewEntry(
            { ...draft, account: wallet.name, currency: wallet.currency },
            localized(
              "⚠️ Такая операция уже записана. Повторить?",
              "⚠️ Already recorded. Post again?",
              "⚠️ უკვე ჩაიწერა. გავიმეორო?",
            ) + "\n",
          );
      }
    }
    const message = await recordFinanceDrafts(
      m,
      origin(drafts.length),
      drafts,
      query,
      key,
      book,
      balances,
      timeZone,
      localized,
    );
    return say(message);
  }
  const bank = bankIn(query);
  if (
    bank &&
    money &&
    !financeQuestion &&
    !publicFreshness.test(query) &&
    /^(?:[+−\d-]|бог(?!\p{L})|bog\b|пополни|добав|зачисл|закин|спиш|на (?:бог|bog)|в (?:бог|bog))/iu.test(
      query,
    )
  )
    return m.save(
      {
        key: ext + ".reply",
        private: true,
        body: localized(
          "Операцию не записал. Уточните, это доход или расход? Например, «Добавь 15 лари на " +
            bank +
            "» или «Спиши 15 лари с " +
            bank +
            "».",
          "Nothing recorded. Specify an income or expense, amount and account.",
          "არ ჩაიწერა. მიუთითეთ შემოსავალი ან ხარჯი, თანხა და ანგარიში.",
        ),
      },
      null,
      JSON.stringify({
        thread,
        kind: "assistant",
        parent: user.id,
        financialContext: true,
        refs: [],
      }),
    );
  // Use the same balances as the site and check permission on that snapshot.
  // A read should never require a provider call or rely on a previous reply.
  const snapshot = balanceQuestion && financeAllowed ? await garage(m) : null;
  const finances =
    financeQuestion && !balanceQuestion
      ? await financialContext(
          m,
          query,
          savedPrefs?.zone ?? zone ?? "Asia/Tbilisi",
        )
      : null;
  if (financeQuestion && !finances && !snapshot?.book.assistantAccess)
    return m.save(
      {
        key: ext + ".reply",
        body: localized(
          "Чтобы я мог ответить по вашим операциям, включите «Доступ ассистента» в разделе «Финансы» → «Настройки».",
          "To let me answer from your records, enable assistant access under Finances → Settings.",
          "თქვენს ოპერაციებზე პასუხისთვის ჩართეთ ასისტენტის წვდომა ფინანსების პარამეტრებში.",
        ),
        private: true,
      },
      null,
      JSON.stringify({ thread, kind: "assistant", parent: user.id, refs: [] }),
    );
  if (snapshot?.book.assistantAccess) {
    const balances = selectBalances(
      query,
      alias && !bankIn(query)
        ? snapshot.balances.filter((b) => b.name === alias.value)
        : snapshot.balances,
    );
    const lines = balances.map(
      (b) =>
        "💵 " +
        (secret(b.name) ? localized("Счёт", "Account", "ანგარიში") : b.name) +
        " · **" +
        (b.balance / 100).toFixed(2) +
        " " +
        b.currency +
        "**",
    );
    if (balances.length > 1) {
      const totals = new Map<string, number>();
      for (const b of balances)
        totals.set(b.currency, (totals.get(b.currency) ?? 0) + b.balance);
      if ([...totals.values()].every(Number.isSafeInteger))
        lines.push(
          "\n" +
            localized("Итого", "Total", "ჯამი") +
            " · **" +
            Array.from(
              totals,
              ([currency, n]) => (n / 100).toFixed(2) + " " + currency,
            ).join(" · ") +
            "**",
        );
    }
    const empty = snapshot.balances.length
      ? localized(
          "Не нашёл такой счёт или валюту в «Финансах».",
          "No matching account or currency in Finances.",
          "ანგარიში ან ვალუტა ვერ მოიძებნა.",
        )
      : localized(
          "В «Финансах» пока нет счетов. Добавьте счёт, чтобы видеть остаток.",
          "Add an account in Finances to see its balance.",
          "ნაშთის სანახავად დაამატეთ ანგარიში ფინანსებში.",
        );
    return m.save(
      {
        key: ext + ".reply",
        body: lines.join("\n") || empty,
        private: true,
      },
      null,
      JSON.stringify({
        thread,
        kind: "assistant",
        parent: user.id,
        financialContext: true,
        ...(balances.length === 1
          ? {
              account: {
                name: balances[0].name,
                currency: balances[0].currency,
              },
            }
          : {}),
        refs: [],
      }),
    );
  }
  const lookupStarted = performance.now();
  const month = recalledMonth(query, requestTime);
  const lookup = {
    query,
    budget: 4800,
    ...(typeof memoryProject === "string"
      ? { filters: { project: memoryProject } }
      : {}),
  };
  const directWeb =
    !memoryProject && publicFreshness.test(query) && !personalWebText(query);
  const search =
    financeQuestion || directWeb || briefSocial(query)
      ? { route: "none", sources: [] }
      : await within(m.search(lookup), 2600).catch(async (error) => {
          diagnostic("memory", { ok: false, status: errorCode(error) });
          if (error instanceof Error && error.name === "TimeoutError")
            return within(m.search({ ...lookup, mode: "lexical" }), 1000).catch(
              () => ({ route: "error", sources: [] }),
            );
          return { route: "error", sources: [] };
        });
  diagnostic("memory", {
    ok: search.route !== "error",
    ms: Math.round(performance.now() - lookupStarted),
    route: search.route,
    sources: search.sources.length,
  });
  let evidence = search.sources.filter((s) => s.id !== user.id);
  if (month && !financeQuestion && !directWeb) {
    const dated = await m
      .rows(
        "SELECT id,substr(body,1,450) AS body,created,json_extract(meta,'$.memoryClass') AS memoryClass FROM messages WHERE owner_id='local' AND active=1 AND private=0 AND json_extract(meta,'$.kind')='user' AND json_extract(meta,'$.memoryClass') IS NOT NULL AND json_extract(meta,'$.memoryProject') IS ? AND substr(created,1,7)=? ORDER BY created DESC LIMIT 6",
        memoryProject ?? null,
        month,
      )
      .catch(() => []);
    const original = evidence;
    evidence = original.filter((row) => String(row.created).startsWith(month));
    for (const row of [...dated, ...original]) {
      if (
        !secret(String(row.body)) &&
        !evidence.some((e) => e.id === row.id) &&
        new TextEncoder().encode(JSON.stringify([...evidence, row])).length <=
          lookup.budget
      )
        evidence.push(row);
    }
  }
  const queryTerms = words(query).filter(
    (w) => w.length >= 4 && /^\p{L}+$/u.test(w),
  );
  const matchesRecord =
    !directWeb &&
    evidence.some((row) => {
      if (!row.memoryClass) return false;
      const terms = new Set(words(String(row.body)));
      return queryTerms.filter((t) => terms.has(t)).length >= 2;
    });
  let answer = localized(
    "Сообщение сохранено. Ассистент временно недоступен.",
    "Message saved. The assistant is temporarily unavailable.",
    "შეტყობინება შენახულია. ასისტენტი დროებით მიუწვდომელია.",
  );
  let offline = !respond;
  let retryable = false;
  let grounded = false;
  let webTurn = false;
  let suggestions: Awaited<ReturnType<Dialogue>>["suggestions"];
  let showLinks = false;
  let protectedLife = false;
  let refs: string[] = [];
  if (respond) {
    try {
      // Only consecutive public requests in this thread. Never pass answer
      // text, private records or a derived model summary into a web search.
      const publicHistory: string[] = [];
      for (let i = 0; i < conversation.length; i += 2) {
        const row = conversation[i];
        if (
          row.kind !== "assistant" ||
          !(row.webTurn || row.grounded) ||
          row.project ||
          row.protectedLife ||
          !row.prompt ||
          conversation[i + 1]?.kind !== "user" ||
          asksFinance(String(row.prompt)) ||
          financeActionRequest(String(row.prompt))
        )
          break;
        publicHistory.unshift(String(row.prompt));
      }
      const timeZone = savedPrefs?.zone ?? zone ?? "Asia/Tbilisi";
      const result = await respond(
        {
          query,
          publicHistory,
          localTime:
            new Intl.DateTimeFormat("sv-SE", {
              timeZone,
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            }).format(requestTime) +
            " " +
            timeZone,
          preferences: prefs && {
            name: prefs.name,
            style: tone(rules, prefs.style),
            language: prefs.language,
          },
          history: history.reverse(),
          evidence,
          personal: search.route !== "none" && search.route !== "error",
          privateScope: !!memoryProject,
          localOnly:
            noteRequest ||
            route.intent !== "chat" ||
            !!month ||
            matchesRecord ||
            recallRequest(query) ||
            (!!profile && !directWeb) ||
            (money && !publicFreshness.test(query)),
          ...(module ? { module } : {}),
          ...(finances ? { finances } : {}),
        },
        (selected) =>
          readAssistantLife(
            m,
            selected,
            selected === module ? route.date : null,
            /(?:моя машина|моей машины|моей машине|моего автомобиля|мой автомобиль|my car\b|ჩემი მანქანა)[?!. ]*$/iu.test(
              query,
            )
              ? primaryCar(rules)
              : undefined,
          ),
      );
      retryable = result.retryable === true;
      grounded = result.grounded === true;
      webTurn = result.webTurn === true;
      suggestions = result.suggestions;
      showLinks = result.showLinks === true;
      protectedLife = result.protectedLife === true;
      const selected = evidence.filter((s) =>
        result.ids.includes(String(s.id)),
      );
      const active = selected.length
        ? await m.rows(
            "SELECT id FROM messages WHERE active=1 AND private=0 AND coalesce(json_extract(meta,'$.kind'),'')<>'finance' AND id IN(SELECT value FROM json_each(?))",
            JSON.stringify(selected.map((r) => r.id)),
          )
        : [];
      refs = active.map((r) => String(r.id));
      const unsupported =
        refs.length !== result.ids.length ||
        (question &&
          (explicitProject ||
            /(?:\bmy\b|\bmine\b|(?:^|[^\p{L}])(?:мой|моя|моё|мое|мои|моего|моей|мою|моих|меня|мне|ჩემი|ჩემს)(?!\p{L}))/iu.test(
              query,
            )) &&
          search.route !== "none" &&
          !refs.length &&
          !result.usedLife);
      answer =
        unsupported && search.route === "error"
          ? localized(
              "Не удалось проверить записи в памяти. Попробуйте ещё раз.",
              "I couldn't check your records. Please try again.",
              "ჩანაწერების გადამოწმება ვერ მოხერხდა. სცადეთ ხელახლა.",
            )
          : unsupported
            ? localized(
                "В памяти пока нет подтверждения. Уточните вопрос или добавьте запись.",
                "I couldn't verify this in your records. Please clarify or add an entry.",
                "ჩანაწერებში დასტური ვერ ვიპოვე. დააზუსტეთ კითხვა ან დაამატეთ ჩანაწერი.",
              )
            : result.answer;
      if (unsupported) {
        refs = [];
        webTurn = grounded = false;
        suggestions = undefined;
      }
    } catch (error) {
      offline = true;
      diagnostic("response", { ok: false, status: errorCode(error) });
      if (error instanceof DailyLimit)
        answer = localized(
          "Сообщение сохранено. Достигнут суточный лимит DeepSeek на стенде. Он обновится в 00:00 UTC.",
          "Message saved. This site's daily DeepSeek limit resets at 00:00 UTC.",
          "შეტყობინება შენახულია. DeepSeek-ის დღიური ლიმიტი განახლდება 00:00 UTC-ზე.",
        );
    }
  }
  if (offline && question && evidence.length) {
    answer +=
      " " +
      localized(
        "Ниже похожие записи. Ответ по ним не проверен.",
        "These records may be related. No answer has been verified.",
        "ქვემოთ მოცემულია მსგავსი ჩანაწერები. პასუხი გადამოწმებული არ არის.",
      );
    refs = evidence.slice(0, 3).map((r) => String(r.id));
  }
  if (offline && finances && finances.totals.length) {
    answer +=
      "\n\n" +
      localized(
        "Сводка из «Финансов»",
        "Figures from Finances",
        "ფინანსების მიმოხილვა",
      ) +
      "\n" +
      finances.totals
        .slice(0, 12)
        .map(
          (t) =>
            `• ${t.period === "all" ? localized("Всё время", "All time", "ყველა დრო") : t.period} · ${t.currency} · ` +
            localized(
              `Доходы ${t.income}, расходы ${t.spent}`,
              `Income ${t.income}, expenses ${t.spent}`,
              `შემოსავალი ${t.income}, ხარჯი ${t.spent}`,
            ),
        )
        .join("\n");
  }
  return m.save(
    {
      key: done ? ext + ".retry." + done.id : ext + ".reply",
      body: answer,
      private: true,
    },
    done ? String(done.id) : null,
    JSON.stringify({
      thread,
      kind: "assistant",
      parent: user.id,
      refs,
      ...(offline || retryable || search.route === "error"
        ? { retryable: true, requestKey: key }
        : {}),
      ...(memoryProject ? { memoryProject } : {}),
      ...(module ? { topic: module } : {}),
      ...(grounded ? { grounded: true } : {}),
      ...(webTurn ? { webTurn: true } : {}),
      ...(showLinks ? { showLinks: true } : {}),
      ...(suggestions?.length ? { suggestions } : {}),
      ...(protectedLife ? { protectedLife: true } : {}),
      ...(financialTurn || historyHasFinancialContext
        ? { financialContext: true }
        : {}),
    }),
  );
}
export async function life(
  m: Memory,
  path: string,
  data: unknown,
  respond?: Dialogue,
  writeGuard?: {
    financeAccess?: boolean;
    chatItem?: boolean;
    origin?: Origin;
    vehicleVersions?: {
      car: string;
      book: string;
      previous: string | null;
      service: boolean;
    };
  },
) {
  switch (path) {
    case "photo": {
      const { id } = z.strictObject({ id: uuid }).parse(data);
      const [photo] = await m.rows(
        "SELECT image FROM card_images JOIN messages USING(id) WHERE owner_id='local' AND active=1 AND private=1 AND json_extract(meta,'$.kind')='card' AND id=?",
        id,
      );
      if (!photo) throw new Failure(404);
      return photo;
    }
    case "choice": {
      const { section, field, name, key } = z
        .strictObject({
          section: kinds,
          field: z.enum(["folder", "category"]),
          name: z.string().trim().min(1).max(80),
          key: uuid,
        })
        .parse(data);
      if (section === "finance") throw new Failure(400);
      return m.save(
        { key: "choice." + key, body: name, private: true },
        null,
        JSON.stringify({ kind: "choice", section, field }),
      );
    }
    case "choices": {
      z.strictObject({}).parse(data);
      return m.rows(`WITH entries AS (
        SELECT coalesce(json_extract(meta,'$.kind'),'memory') AS k,meta,body FROM messages
        WHERE owner_id='local' AND active=1 AND external_id NOT LIKE 'smoke-e5-%'
      ), labels AS (
        SELECT CASE WHEN k='user' THEN 'memory' ELSE k END AS section,'folder' AS field,json_extract(meta,'$.folder') AS name FROM entries
        UNION SELECT k,'category',json_extract(meta,'$.category') FROM entries
        UNION SELECT json_extract(meta,'$.section'),json_extract(meta,'$.field'),body FROM entries WHERE k='choice'
      ) SELECT section,field,name FROM labels WHERE name IS NOT NULL AND trim(name)<>'' AND section<>'finance' ORDER BY name`);
    }
    case "find": {
      const { query, before } = z
        .strictObject({
          query: z.string().trim().min(1).max(1000),
          before: z.number().int().positive().optional(),
        })
        .parse(data);
      const cursor = before ?? Number.MAX_SAFE_INTEGER;
      // SQLite's built-in lower() only covers ASCII. Search bounded pages on the owner side.
      const entries = await m.rows(
        "SELECT rowid as cursor," +
          fields +
          " FROM messages WHERE " +
          project +
          " AND active=1 AND coalesce(json_extract(meta,'$.kind'),'memory')<>'settings' AND rowid<? ORDER BY rowid DESC LIMIT 81",
        cursor,
      );
      const fold = (s: string) =>
        s.normalize("NFKC").toLowerCase().replaceAll("ё", "е");
      const q = fold(query);
      return {
        items: entries
          .slice(0, 80)
          .filter((row) =>
            fold(
              [
                row.body,
                format(row).meta.folder,
                format(row).meta.category,
                format(row).meta.date,
              ].join(" "),
            ).includes(q),
          )
          .map(format),
        next: entries.length > 80 ? entries[79].cursor : null,
      };
    }
    case "book":
      return saveBook(m, data);
    case "analytics": {
      const { wallet, zone } = z
        .strictObject({
          wallet: filters.shape.wallet,
          zone: zoneSchema.optional(),
        })
        .parse(data);
      const timeZone =
        parseSettings(await currentSettings(m))?.zone ?? zone ?? "Asia/Tbilisi";
      const today = localClock(m.now(), timeZone).slice(0, 10);
      return analytics(m, today, { wallet });
    }
    case "garage": {
      z.strictObject({}).parse(data);
      return garage(m);
    }
    case "notifications":
      z.strictObject({}).parse(data);
      return remindersForHome(m);
    case "list": {
      const {
        before,
        section,
        thread,
        filter: selection,
      } = z
        .strictObject({
          filter: filters.optional(),
          section: view.optional(),
          thread: uuid.optional(),
          before: z.number().int().positive().optional(),
        })
        .parse(data);
      const saved = await currentSettings(m);
      if (section === "finance") {
        const { entries, ...report } = await ledger(m, selection ?? {}, before);
        return {
          ...report,
          ...(await garage(m)),
          items: entries.map(format),
          settings: parseSettings(saved),
          version: saved?.id ?? null,
        };
      }
      const filter = thread
        ? " AND json_extract(meta,'$.thread')=?"
        : section === "memory"
          ? " AND (coalesce(json_extract(meta,'$.kind'),'memory')='memory' OR (json_extract(meta,'$.kind')='user' AND private=0))"
          : section && kinds.safeParse(section).success
            ? " AND json_extract(meta,'$.kind')=?"
            : section === "history" || section === "chat"
              ? " AND json_extract(meta,'$.thread') IS NOT NULL"
              : "";
      const rows = await m.rows(
        "SELECT rowid as cursor," +
          fields +
          " FROM messages WHERE " +
          project +
          filter +
          " AND active=1 AND coalesce(json_extract(meta,'$.kind'),'memory')<>'settings' AND rowid<? ORDER BY rowid DESC LIMIT 81",
        ...(filter.endsWith("=?") ? [thread ?? section!] : []),
        before ?? Number.MAX_SAFE_INTEGER,
      );
      return {
        items: rows.slice(0, 80).map(format),
        ...(section === "car" || section === "home" ? await garage(m) : {}),
        ...(section === "home" || section === "reminder"
          ? { notifications: await remindersForHome(m) }
          : {}),
        next: rows.length > 80 ? rows[79].cursor : null,
        settings: parseSettings(saved),
        version: saved?.id ?? null,
      };
    }
    case "settings": {
      const { key, version, value } = z
        .strictObject({ key: uuid, version: uuid.nullable(), value: settings })
        .parse(data);
      const current = await currentSettings(m);
      if ((current?.id ?? null) !== version) throw new Failure(409);
      return m.save(
        { key: "prefs." + key, body: JSON.stringify(value), private: true },
        version,
        JSON.stringify({ kind: "settings" }),
      );
    }
    case "facts": {
      const { id, processNow } = z
        .strictObject({ id: uuid, processNow: z.boolean().optional() })
        .parse(data);
      const [row] = await m.rows(
        "SELECT id FROM messages WHERE " +
          project +
          " AND active=1 AND private=0 AND coalesce(json_extract(meta,'$.kind'),'')<>'finance' AND id=?",
        id,
      );
      if (!row) throw new Failure(404);
      if (processNow) await m.work(id);
      const [job] = await m.rows("SELECT state,due FROM jobs WHERE id=?", id);
      const facts = await m.rows(
        "SELECT field,value,quote,status FROM facts WHERE id=? ORDER BY field,value LIMIT 12",
        id,
      );
      return {
        state:
          job?.state === "pending" && Number(job.due) > m.now()
            ? "waiting"
            : (job?.state ?? "unknown"),
        facts,
      };
    }
    case "save": {
      const {
        body,
        key,
        revision,
        private: hidden,
        share,
        image,
        zone,
        ...meta
      } = item.parse(data);
      if (meta.memoryProject)
        meta.memoryProject = projectLabel(meta.memoryProject);
      else if (
        ["memory", "note", "task", "event", "document", "goal"].includes(
          meta.kind,
        )
      )
        meta.memoryProject = namedProject(body);
      if (meta.notify && !isReminderKind(meta.kind)) throw new Failure(400);
      const notify =
        isReminderKind(meta.kind) &&
        (meta.kind === "reminder" || meta.notify === true);
      if (notify && !meta.date) throw new Failure(400);
      if (image !== undefined && meta.kind !== "card") throw new Failure(400);
      if (meta.priority && meta.kind !== "task") throw new Failure(400);
      if (meta.category && meta.kind === "finance") throw new Failure(400);
      let photo = image ? await photoDigest(image) : undefined;
      if (
        meta.kind === "finance" &&
        (meta.minor == null || (!meta.minor && !meta.service) || !meta.currency)
      )
        throw new Failure(400);
      if (meta.service && (!meta.vehicle || !meta.date || !meta.folder?.trim()))
        throw new Failure(400);
      if ((meta.intervalMonths || meta.intervalKm) && !meta.service)
        throw new Failure(400);
      if (meta.intervalKm && meta.mileage == null) throw new Failure(400);
      if (
        meta.scheduled &&
        (!meta.date || meta.vehicle || Number(meta.minor) >= 0)
      )
        throw new Failure(400);
      if (meta.toWallet) {
        if (
          !meta.wallet ||
          meta.wallet === meta.toWallet ||
          meta.scheduled ||
          meta.vehicle ||
          meta.folder ||
          Number(meta.minor) >= 0 ||
          !hidden
        )
          throw new Failure(400);
        const { balances } = await garage(m);
        if (
          ![meta.wallet, meta.toWallet].every((name) =>
            balances.some(
              (b) => b.name === name && b.currency === meta.currency,
            ),
          )
        )
          throw new Failure(400);
      }
      if (
        meta.kind !== "finance" &&
        (meta.vehicle ||
          meta.wallet ||
          meta.minor != null ||
          meta.currency ||
          meta.scheduled ||
          meta.service ||
          meta.toWallet)
      )
        throw new Failure(400);
      if (meta.kind !== "car" && (meta.plate || meta.year || meta.former))
        throw new Failure(400);
      if (meta.vehicle && Number(meta.minor) > 0) throw new Failure(400);
      if (meta.mileage != null && meta.kind !== "car" && !meta.vehicle)
        throw new Failure(400);
      if (meta.kind === "event" && !meta.date) throw new Failure(400);
      let stored = JSON.stringify(meta);
      let previous: ReturnType<typeof format>["meta"] | undefined;
      if (revision) {
        const [old] = await m.rows(
          "SELECT meta FROM messages WHERE " + project + " AND id=?",
          revision,
        );
        if (old) previous = format(old).meta;
        if (meta.kind === "card" && image === undefined && old)
          photo = format(old).meta.photo;
        if (old && format(old).meta.kind === "car" && meta.kind === "car") {
          stored = JSON.stringify({
            ...meta,
            assetId: format(old).meta.assetId ?? revision,
          });
        } else if (
          old &&
          format(old).meta.kind !== meta.kind &&
          [format(old).meta.kind, meta.kind].some(
            (k) => k === "car" || k === "finance" || k === "card",
          )
        ) {
          throw new Failure(409);
        } else if (
          old &&
          format(old).meta.kind === "user" &&
          meta.kind === "memory"
        ) {
          stored = JSON.stringify({
            ...meta,
            kind: "user",
            thread: format(old).meta.thread,
            memoryProject: meta.memoryProject ?? format(old).meta.memoryProject,
            memoryClass: format(old).meta.memoryClass,
          });
        } else if (!old || !kinds.safeParse(format(old).meta.kind).success)
          throw new Failure(409);
      }
      if (photo) stored = JSON.stringify({ ...meta, photo });
      if (notify) {
        const time = meta.time?.slice(0, 8) || "09:00";
        const same =
          previous?.reminderKey &&
          previous.date === meta.date &&
          previous.time === time &&
          previous.kind === meta.kind;
        const timeZone = same
          ? String(previous?.reminderZone)
          : (parseSettings(await currentSettings(m))?.zone ?? zone ?? "UTC");
        const due = same
          ? Number(previous?.reminderDue)
          : reminderTimestamp(meta.date!, time, timeZone);
        if (!same && due <= m.now()) {
          const [duplicate] = await m.rows(
            "SELECT id FROM messages WHERE external_id=?",
            "item." + key,
          );
          if (!duplicate) throw new Failure(422);
        }
        stored = JSON.stringify({
          ...meta,
          time,
          notify: true,
          reminderDue: due,
          reminderZone: timeZone,
          reminderKey: same ? previous?.reminderKey : key,
        });
      }
      if (writeGuard?.origin)
        stored = JSON.stringify({
          ...JSON.parse(stored),
          origin: writeGuard.origin,
          ...(writeGuard.chatItem ? { chatItem: true } : {}),
        });
      return m.save(
        {
          key: "item." + key,
          body,
          private: hidden || meta.kind === "card" || meta.kind === "finance",
        },
        revision ?? null,
        stored,
        share,
        meta.kind === "card" ? { image } : undefined,
        writeGuard,
      );
    }
    case "versions": {
      const { id } = z.strictObject({ id: uuid }).parse(data);
      const rows = await m.rows(
        "WITH RECURSIVE versions AS (SELECT " +
          fields +
          " FROM messages WHERE " +
          project +
          " AND id=? UNION ALL SELECT m.id,m.body,m.created,m.private,m.revision,m.active,m.meta FROM messages m JOIN versions v ON v.revision=m.id LIMIT 100) SELECT * FROM versions",
        id,
      );
      return rows.map(format);
    }
    case "delete": {
      const { id } = z.strictObject({ id: uuid }).parse(data);
      const chain =
        "WITH RECURSIVE versions(id,revision) AS (SELECT id,revision FROM messages WHERE " +
        project +
        " AND id=? AND active=1 AND coalesce(json_extract(meta,'$.kind'),'memory')<>'settings' AND NOT EXISTS (SELECT 1 FROM messages f WHERE f.active=1 AND json_extract(f.meta,'$.vehicle')=coalesce(json_extract(messages.meta,'$.assetId'),messages.id)) UNION ALL SELECT m.id,m.revision FROM messages m JOIN versions v ON v.revision=m.id) ";
      const affected =
        " WHERE id IN (SELECT id FROM versions) OR json_extract(meta,'$.parent') IN (SELECT id FROM versions) OR EXISTS (SELECT 1 FROM json_each(messages.meta,'$.refs') WHERE value IN (SELECT id FROM versions))";
      const result = await m.store.batch([
        [
          chain +
            "INSERT OR IGNORE INTO tombstones SELECT owner_id,id,external_id FROM messages" +
            affected,
          id,
        ],
        [chain + "DELETE FROM messages" + affected, id],
        ["SELECT id FROM messages WHERE id=? AND active=1", id],
      ]);
      if (result[2].length) throw new Failure(423);
      return { ok: true };
    }
    case "talk": {
      const started = performance.now();
      try {
        return await talk(m, data, respond);
      } catch (error) {
        if (error instanceof Failure && error.code === 409) {
          const request = data as {
            key: string;
            query: string;
            thread: string;
          };
          const [finished] = await m.rows(
            "SELECT a.id FROM messages u JOIN messages a ON u.id=json_extract(a.meta,'$.parent') WHERE u.external_id=? AND u.body=? AND json_extract(u.meta,'$.thread')=? AND a.active=1 AND json_extract(a.meta,'$.kind')='assistant' LIMIT 1",
            "chat." + request.key,
            request.query.trim(),
            request.thread,
          );
          if (finished) return finished;
        }
        diagnostic("request-failed", { status: errorCode(error) });
        throw error;
      } finally {
        diagnostic("request", { ms: Math.round(performance.now() - started) });
      }
    }
    default:
      throw new Failure(404);
  }
}
