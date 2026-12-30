import { z } from "zod";
import { Failure, type Memory } from "./memory.js";

export const reminderKinds = ["task", "event", "reminder"] as const;
export const isReminderKind = (kind: string) =>
  reminderKinds.some((value) => value === kind);
export const zoneSchema = z
  .string()
  .max(70)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  });
export const reminderDraft = z.strictObject({
  kind: z.enum(reminderKinds),
  title: z.string().trim().min(1).max(240),
  date: z.iso.date().nullable(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/)
    .nullable(),
});
type Draft = z.infer<typeof reminderDraft>;
export type ReminderDraft = Draft;
export type ReminderPlanner = (input: {
  query: string;
  now: string;
  zone: string;
  history: { kind: string; body: string }[];
}) => Promise<Draft[] | null>;
function isReminderRequest(query: string) {
  return (
    /^(?:пожалуйста[, ]+)?(?:(?:просто\s+)?напомни(?!\s+(?:мне\s+)?(?:как|где|кто|почему|сколько|како[йеяе])(?!\p{L}))|remind me|(?:create|add|schedule) (?:a |an )?(?:task|event|reminder|meeting)|შემახსენე|დაამატე.{0,20}(?:შეხვედრ|დავალებ|შეხსენებ))/iu.test(
      query,
    ) ||
    (/^(?:пожалуйста[, ]+)?(?:поставь|создай|добавь|запланируй|назначь|установи|запиши|организуй)(?!\p{L})/iu.test(
      query,
    ) &&
      /задач|календар|событи|встреч|напоминан|уведомлен/iu.test(query))
  );
}
function commandParts(query: string) {
  return query.split(
    /(?:,\s*|\s+(?:и|а|and)\s+)(?=(?:просто\s+напомни|напомни|создай|добавь|запиши|поставь|назначь|запланируй|remind|add|schedule|create)\s)/iu,
  );
}
export function reminderPart(query: string) {
  const parts = commandParts(query);
  const selected = parts.filter(isReminderRequest);
  return selected.length ? selected.join(", ") : null;
}
export const reminderRequest = (query: string) => reminderPart(query) !== null;

export function localClock(ms: number, zone: string, seconds = false) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).formatToParts(ms);
  const values = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return (
    values.year +
    "-" +
    values.month +
    "-" +
    values.day +
    "T" +
    values.hour +
    ":" +
    values.minute +
    (seconds ? ":" + values.second : "")
  );
}
export function reminderTimestamp(date: string, time: string, zone: string) {
  const seconds = time.length > 5;
  const local = date + "T" + time.slice(0, seconds ? 8 : 5);
  const naive = Date.parse(local + "Z");
  const offsets = new Set(
    [-86400000, 0, 86400000].map(
      (delta) =>
        Date.parse(localClock(naive + delta, zone, seconds) + "Z") -
        naive -
        delta,
    ),
  );
  const possible = [...offsets]
    .map((offset) => naive - offset)
    .filter((ms) => localClock(ms, zone, seconds) === local)
    .sort((a, b) => a - b);
  if (!possible.length) throw new Failure(422);
  return possible[0];
}

export async function interpretReminder(
  query: string,
  now: number,
  zone: string,
): Promise<Draft | null> {
  const local = localClock(now, zone);
  const delay = query.match(
    /(?:через|\bin)\s+(\d{1,4})\s*(сек\p{L}*|мин\p{L}*|час\p{L}*|seconds?\b|minutes?\b|hours?\b)/iu,
  );
  const iso = query.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const dayWord = query.match(
    /послезавтра|завтра|сегодня|tomorrow|today|ხვალ|დღეს/iu,
  )?.[0];
  const time = query
    .match(/(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)(?::([0-5]\d))?(?!\d)/)
    ?.slice(1)
    .filter(Boolean)
    .map((n) => n.padStart(2, "0"))
    .join(":");
  let date = iso ?? null;
  let clock = time ?? null;
  if (!date && dayWord) {
    const day = new Date(local.slice(0, 10) + "T12:00:00Z");
    day.setUTCDate(
      day.getUTCDate() +
        (/послезавтра/iu.test(dayWord)
          ? 2
          : /завтра|tomorrow|ხვალ/iu.test(dayWord)
            ? 1
            : 0),
    );
    date = day.toISOString().slice(0, 10);
  }
  if (!date && delay && Number(delay[1]) > 0) {
    const withSeconds = /сек|second/iu.test(delay[2]);
    const unit = withSeconds
      ? 1000
      : /час|hour/iu.test(delay[2])
        ? 3600000
        : 60000;
    const target = localClock(now + Number(delay[1]) * unit, zone, withSeconds);
    [date, clock] = target.split("T");
  }
  // A named time without a date ("на 19:59") means today.
  if (!date && clock) date = local.slice(0, 10);
  const explicitKind = /просто напомни|отдельн\p{L}* напоминан/iu.test(query)
    ? "reminder"
    : /^(?:пожалуйста[, ]+)?(?:создай|добавь|поставь)\s+задач|\b(?:add|create) (?:a )?task\b/iu.test(
          query,
        )
      ? "task"
      : /в календарь|\bin (?:the )?calendar\b/iu.test(query)
        ? "event"
        : undefined;
  const kind =
    explicitKind ??
    (/встреч|календар|событи|meeting|event|შეხვედრ/iu.test(query)
      ? "event"
      : /задач|task|დავალებ/iu.test(query)
        ? "task"
        : "reminder");
  let title = query.replace(
    /^(?:пожалуйста[, ]+)?(?:просто\s+)?(?:напомни(?:\s+мне)?|remind me|შემახსენე)[,\s]+/iu,
    "",
  );
  if (dayWord) title = title.replace(dayWord, "");
  if (delay) title = title.replace(delay[0], "");
  if (iso) title = title.replace(iso, "");
  if (time)
    title = title.replace(
      /(?:\s(?:в|at)\s*)?(?<!\d)([01]?\d|2[0-3])[:.]([0-5]\d)(?!\d)/iu,
      "",
    );
  const parsed = reminderDraft.safeParse({
    kind,
    title: title
      .replace(/\s{2,}/g, " ")
      .trim()
      .slice(0, 240),
    date,
    time: clock,
  });
  return parsed.success ? parsed.data : null;
}

export async function interpretReminders(
  query: string,
  now: number,
  zone: string,
  planner?: ReminderPlanner,
  history: { kind: string; body: string }[] = [],
): Promise<Draft[]> {
  const local = localClock(now, zone);
  const delay =
    /(?:через|\bin)\s+\d{1,4}\s*(?:сек|мин|час|second|minute|hour)/iu.test(
      query,
    );
  // Short relative delays are resolved locally: a model round trip would eat
  // most of an interval like "in 15 seconds".
  if (planner && !delay) {
    try {
      const items = await planner({ query, now: local, zone, history });
      if (items && items.length) {
        const valid = items
          .map((item) => reminderDraft.safeParse(item))
          .filter((r) => r.success)
          .map((r) => r.data);
        if (valid.length === 1) {
          const localDraft = await interpretReminder(query, now, zone);
          const oneDate =
            (query.match(/\b\d{4}-\d{2}-\d{2}\b/g)?.length ?? 0) === 1 ||
            (query.match(
              /послезавтра|завтра|сегодня|tomorrow|today|ხვალ|დღეს/giu,
            )?.length ?? 0) === 1;
          const oneTime =
            (query.match(/(?<!\d)\d{1,2}:\d{2}(?::\d{2})?/g)?.length ?? 0) ===
            1;
          if (localDraft) {
            if (oneDate && localDraft.date) valid[0].date = localDraft.date;
            if (oneTime && localDraft.time) valid[0].time = localDraft.time;
            if (/^просто напомни|^отдельное напоминание/iu.test(query))
              valid[0].kind = "reminder";
            else if (/^(?:создай|добавь|поставь)\s+задач/iu.test(query))
              valid[0].kind = "task";
            else if (/в календарь|\bin (?:the )?calendar\b/iu.test(query))
              valid[0].kind = "event";
          }
        }
        if (valid.length) return valid;
      }
    } catch {
      // Common date and time formats remain available without the model.
    }
  }
  const single = await interpretReminder(query, now, zone);
  return single ? [single] : [];
}

const due = "json_extract(m.meta,'$.reminderDue')";
const schedule = "json_extract(m.meta,'$.reminderKey')";
const eligible = `m.owner_id='local' AND m.active=1 AND ${due} IS NOT NULL AND coalesce(json_extract(m.meta,'$.done'),0)=0 AND coalesce(json_extract(m.meta,'$.archived'),0)=0`;
export const remindersForHome = (m: Memory) =>
  m.rows(
    `SELECT m.id,substr(m.body,1,150) AS title,json_extract(m.meta,'$.kind') AS kind,${due} AS due,coalesce(d.status,'waiting') AS status
 FROM messages m LEFT JOIN reminder_delivery d ON d.schedule=${schedule}
 WHERE ${eligible} AND (d.status IS NULL OR d.status<>'sent' OR ${due}>?) ORDER BY ${due},m.rowid LIMIT 24`,
    m.now() - 7 * 86400000,
  );

export async function nextReminderAt(m: Memory): Promise<number | null> {
  const [row] = await m.rows(
    `SELECT MIN(CASE WHEN d.status='waiting' THEN max(${due},d.next_at) ELSE ${due} END) AS next
 FROM messages m LEFT JOIN reminder_delivery d ON d.schedule=${schedule}
 WHERE ${eligible} AND (d.schedule IS NULL OR d.status='waiting')`,
  );
  return row?.next == null ? null : Number(row.next);
}

export async function deliverReminders(
  m: Memory,
  send: (title: string, kind: string) => Promise<void>,
) {
  const rows = await m.rows(
    `SELECT m.id,${schedule} AS schedule FROM messages m LEFT JOIN reminder_delivery d ON d.schedule=${schedule}
  WHERE ${eligible} AND ${due}<=? AND (d.schedule IS NULL OR (d.status='waiting' AND d.next_at<=?))
  ORDER BY ${due} LIMIT 10`,
    m.now(),
    m.now(),
  );
  for (const row of rows) {
    const lease = crypto.randomUUID();
    const [claim] = await m.rows(
      `INSERT INTO reminder_delivery(schedule,status,attempts,next_at,lease)
   SELECT ?,'waiting',1,?,? WHERE EXISTS(SELECT 1 FROM messages m WHERE m.id=? AND ${eligible} AND ${due}<=?)
   ON CONFLICT(schedule) DO UPDATE SET attempts=attempts+1,next_at=excluded.next_at,lease=excluded.lease
   WHERE status='waiting' AND next_at<=? RETURNING attempts`,
      row.schedule,
      m.now() + 120000,
      lease,
      row.id,
      m.now(),
      m.now(),
    );
    if (!claim) continue;
    const [current] = await m.rows(
      `SELECT substr(m.body,1,800) AS title,json_extract(m.meta,'$.kind') AS kind FROM messages m WHERE ${eligible} AND ${schedule}=? AND ${due}<=?`,
      row.schedule,
      m.now(),
    );
    if (!current) continue;
    let delivered = false;
    let lastError: string | null = null;
    try {
      await send(String(current.title), String(current.kind));
      delivered = true;
    } catch (error) {
      // Keep the reminder visible and retry a failed delivery.
      lastError = (
        error instanceof Error ? error.message : String(error)
      ).slice(0, 300);
    }
    const attempt = Number(claim.attempts);
    await m.rows(
      "UPDATE reminder_delivery SET status=?,next_at=?,lease=NULL,last_error=? WHERE schedule=? AND lease=?",
      delivered ? "sent" : attempt >= 5 ? "failed" : "waiting",
      m.now() + Math.min(60, attempt * 5) * 60000,
      delivered ? null : lastError,
      row.schedule,
      lease,
    );
  }
}
