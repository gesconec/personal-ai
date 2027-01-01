import { type Memory, type Row, secret } from "./memory.js";

export type Localize = (ru: string, en: string, ka: string) => string;
export type Origin = { chat: string; request: string; grouped: boolean };
export const journalRequest =
  /^(?:покажи )?(?:журнал действий(?: ассистента)?|последние действия|что ты записал|action log|recent actions|მოქმედებების ჟურნალი)[?!. ]*$/iu;
export const undoRequest =
  /^(?:отмени(?:ть)? последн(?:ее действие|юю (?:операцию|запись|заметку|задачу)|ий расход|ий доход|ее напоминание|ее событие)|undo (?:my )?last (?:action|entry|expense|income|note|task|reminder|event)|გააუქმე ბოლო მოქმედება)[!. ]*$/iu;

// The source tag can only be attached by an internal chat write. Keep it
// separate from meta.thread so that the item is not itself a chat message.
const scope =
  "owner_id='local' AND private=1 AND json_extract(meta,'$.origin.chat')=? AND json_extract(meta,'$.kind') IN ('finance','reminder','note','task','event')";
const recent =
  "SELECT id,body,created,active,meta FROM messages WHERE " +
  scope +
  " ORDER BY rowid DESC LIMIT ";
function describe(row: Row, t: Localize) {
  const meta = JSON.parse(String(row.meta));
  if (meta.kind === "finance")
    return (
      (meta.minor > 0 ? "💰 +" : "💸 ") +
      (meta.minor / 100).toFixed(2) +
      " " +
      meta.currency +
      " · " +
      (meta.wallet ?? t("без счёта", "no account", "ანგარიშის გარეშე")) +
      (meta.vehicle ? " · 🚗 " + String(row.body).slice(0, 180) : "") +
      " · " +
      meta.date
    );
  const label: Record<string, string> = {
    note: "📝",
    task: "✅",
    reminder: "⏰",
    event: "📅",
  };
  return [
    label[meta.kind],
    String(row.body).slice(0, 180),
    meta.date,
    meta.time,
  ]
    .filter(Boolean)
    .join(" ");
}
export async function actionLog(
  m: Memory,
  thread: string,
  finance: boolean,
  t: Localize,
  zone: string,
) {
  const rows = await m.rows(recent + "10", thread);
  const lines = rows
    .filter(
      (r) =>
        (finance || JSON.parse(String(r.meta)).kind !== "finance") &&
        !secret(String(r.body)),
    )
    .map((r) => {
      const stamp = new Intl.DateTimeFormat("sv-SE", {
        timeZone: zone,
        dateStyle: "short",
        timeStyle: "short",
      }).format(Date.parse(String(r.created)));
      const status = r.active
        ? ""
        : JSON.parse(String(r.meta)).undoneBy
          ? t("Отменено", "Undone", "გაუქმდა")
          : t("Изменено", "Edited", "შეცვლილია");
      return [stamp, status, describe(r, t)].filter(Boolean).join(" · ");
    });
  return (
    lines.join("\n") ||
    t(
      "В этом чате нет доступных записей журнала.",
      "No recent actions in this chat.",
      "ამ ჩატში მოქმედებები არ არის.",
    )
  );
}
const eligible =
  "active=1 AND revision IS NULL AND json_extract(meta,'$.origin.grouped')=0 AND (json_extract(meta,'$.reminderDue') IS NULL OR json_extract(meta,'$.reminderDue')>?) AND NOT EXISTS(SELECT 1 FROM reminder_delivery d WHERE d.schedule=json_extract(messages.meta,'$.reminderKey')) AND (json_extract(meta,'$.kind')<>'finance' OR EXISTS(SELECT 1 FROM messages b WHERE b.owner_id='local' AND b.active=1 AND json_extract(b.meta,'$.kind')='book' AND json_extract(b.body,'$.assistantAccess')=1))";
export async function undoTarget(
  m: Memory,
  thread: string,
  query: string,
  finance: boolean,
  t: Localize,
) {
  const [row] = await m.rows(recent + "1", thread);
  if (!row || !row.active || secret(String(row.body))) return;
  const meta = JSON.parse(String(row.meta));
  if (meta.kind === "finance" && !finance) return;
  const expected = /операцию|расход|доход|expense|income/iu.test(query)
    ? "finance"
    : /заметку|note/iu.test(query)
      ? "note"
      : /задачу|task/iu.test(query)
        ? "task"
        : /событие|event/iu.test(query)
          ? "event"
          : /напоминание|reminder/iu.test(query)
            ? "reminder"
            : null;
  if (
    (expected && expected !== meta.kind) ||
    (/расход|expense/iu.test(query) && meta.minor >= 0) ||
    (/доход|income/iu.test(query) && meta.minor <= 0)
  )
    return;
  const [safe] = await m.rows(
    "SELECT id FROM messages WHERE id=? AND " + eligible,
    row.id,
    m.now(),
  );
  if (safe)
    return {
      id: String(row.id),
      label: describe(row, t),
      finance: meta.kind === "finance",
    };
}
// Soft cancellation. Check the exact item, current access, group, time,
// latest position and delivery state together in the UPDATE.
export async function undoAction(
  m: Memory,
  thread: string,
  id: string,
  request: string,
) {
  const result = await m.store.batch([
    [
      "UPDATE messages SET active=0,meta=json_set(meta,'$.undoneBy',?) WHERE id=? AND id=(SELECT id FROM messages WHERE " +
        scope +
        " ORDER BY rowid DESC LIMIT 1) AND " +
        eligible,
      request,
      id,
      thread,
      m.now(),
    ],
    [
      "SELECT id FROM messages WHERE id=? AND active=0 AND json_extract(meta,'$.undoneBy')=?",
      id,
      request,
    ],
  ]);
  return !!result[1].length;
}
