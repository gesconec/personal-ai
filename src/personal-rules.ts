import { z } from "zod";
import { type Memory, secret } from "./memory.js";
import {
  bankIn,
  garage,
  accountOptions,
  type FinanceActionDraft,
} from "./ledger.js";
import { type Localize } from "./assistant-actions.js";

const ruleSchema = z.strictObject({
  kind: z.enum(["account", "category", "style", "car"]),
  name: z.string().min(1).max(48),
  value: z.string().min(1).max(120),
});
type Rule = z.infer<typeof ruleSchema>;
const rulesSchema = z.array(ruleSchema).max(32);
const norm = (s: string) =>
  s.normalize("NFKC").trim().toLowerCase().replaceAll("ё", "е");
const same = (a: string, b: string) => norm(a) === norm(b);
const financial = (r: Rule) => r.kind === "account" || r.kind === "category";
const styleNames = /^(?:стиль|style|სტილი)$/iu;
const carNames = /^(?:машина|автомобиль|car|მანქანა)$/iu;
export function personalCommand(text: string) {
  if (
    /^(?:покажи )?(?:мои предпочтения|мои правила|my preferences|ჩემი პარამეტრები)[?!. ]*$/iu.test(
      text,
    )
  )
    return { op: "list" } as const;
  const forget =
    /^(?:забудь правило|удали правило|forget rule|დაივიწყე წესი)[: ]+(.{1,48})$/iu.exec(
      text,
    );
  if (forget) return { op: "forget", name: forget[1].trim() } as const;
  const learn =
    /^(?:запомни|remember|დაიმახსოვრე)[:, ]+(?:что |that |რომ )?([^?？\n]+)$/iu
      .exec(text)?.[1]
      .trim();
  if (!learn) return;
  const style =
    /^(?:всегда )?(?:отвечай|answer|მიპასუხე) (кратко|коротко|подробно|briefly|in detail|მოკლედ|ვრცლად)[!. ]*$/iu.exec(
      learn,
    );
  if (style)
    return {
      op: "set",
      kind: "style",
      name: "стиль",
      value: /подробно|detail|ვრცლად/iu.test(style[1]) ? "detailed" : "brief",
    } as const;
  const car =
    /^(?:моя основная машина|мой основной автомобиль|my main car|ჩემი მთავარი მანქანა)\s*(?:[—=:–-] *(?:это |is )?|это |is )(.{1,120})$/iu.exec(
      learn,
    );
  if (car)
    return {
      op: "set",
      kind: "car",
      name: "машина",
      value: car[1].trim(),
    } as const;
  const mapping =
    /^([\p{L}][\p{L} -]{1,47}?)\s*(?:[—=:–-] *(?:это |is )?|это |is )(?:мой |моя )?(сч[её]т|категория|account|category|ანგარიში|კატეგორია) (.{1,80})$/iu.exec(
      learn,
    );
  if (mapping)
    return {
      op: "set",
      kind: /сч[её]т|account|ანგარიში/iu.test(mapping[2])
        ? "account"
        : "category",
      name: mapping[1].trim(),
      value: mapping[3].trim(),
    } as const;
}
export async function personalRules(m: Memory) {
  const [row] = await m.rows(
    "SELECT id,body FROM messages WHERE owner_id='local' AND active=1 AND private=1 AND json_extract(meta,'$.kind')='assistant-rules' ORDER BY rowid DESC LIMIT 1",
  );
  return {
    version: row ? String(row.id) : null,
    items: row ? rulesSchema.parse(JSON.parse(String(row.body))) : [],
  };
}
export type PersonalRules = Awaited<ReturnType<typeof personalRules>>;
export function tone(rules: PersonalRules, style: string) {
  const pref = rules.items.find((r) => r.kind === "style");
  return pref
    ? style +
        (pref.value === "brief"
          ? "\nKeep replies concise."
          : "\nInclude detailed explanations.")
    : style;
}
export function primaryCar(rules: PersonalRules) {
  return rules.items.find((r) => r.kind === "car")?.value;
}
function display(rule: Rule, t: Localize) {
  if (rule.kind === "style")
    return (
      t("Стиль", "Style", "სტილი") +
      " · " +
      (rule.value === "brief"
        ? t("кратко", "brief", "მოკლედ")
        : t("подробно", "detailed", "ვრცლად"))
    );
  if (rule.kind === "car")
    return t("Машина", "Car", "მანქანა") + " · " + rule.value;
  return (
    rule.name +
    " → " +
    (rule.kind === "account"
      ? t("счёт", "account", "ანგარიში")
      : t("категория", "category", "კატეგორია")) +
    " " +
    rule.value
  );
}
export async function applyPersonalCommand(
  m: Memory,
  cmd: NonNullable<ReturnType<typeof personalCommand>>,
  rules: PersonalRules,
  key: string,
  allowed: boolean,
  t: Localize,
) {
  const visible = rules.items.filter((r) => allowed || !financial(r));
  if (cmd.op === "list")
    return (
      visible.map((r) => display(r, t)).join("\n") ||
      t(
        "Нет активных правил. Пример команды — «Запомни: отвечай кратко».",
        "No active rules. Try “Remember: answer briefly”.",
        "აქტიური წესები არ არის.",
      )
    );
  const name = styleNames.test(cmd.name)
    ? "стиль"
    : carNames.test(cmd.name)
      ? "машина"
      : cmd.name;
  const old = rules.items.find((r) => same(r.name, name));
  const items = rules.items.filter((r) => !same(r.name, name));
  const invalid = t(
    "Правило не изменил. Проверьте название, доступ и наличие записи.",
    "Rule unchanged. Check the label, access and entry.",
    "წესი არ შეცვლილა. შეამოწმეთ სახელი და წვდომა.",
  );
  if (old && financial(old) && !allowed) return invalid;
  let answer = t("Правило отключено.", "Rule disabled.", "წესი გამორთულია.");
  if (cmd.op === "forget") {
    if (!old) return invalid;
  } else {
    const rule: Rule = { kind: cmd.kind, name, value: cmd.value };
    if (items.length >= 32 || secret(rule.value) || !(rule.value && name))
      return invalid;
    if (financial(rule)) {
      if (
        !allowed ||
        styleNames.test(name) ||
        carNames.test(name) ||
        bankIn(name) ||
        /^(?:лари|gel|usd|eur|rub|доллар|евро|ლარი)$/iu.test(name)
      )
        return invalid;
      const { book, balances } = await garage(m);
      if (!book.assistantAccess || balances.some((b) => same(b.name, name)))
        return invalid;
      const values =
        rule.kind === "account"
          ? [
              ...new Set(
                accountOptions(balances, rule.value).map((b) => b.name),
              ),
            ]
          : book.out.filter((c) => same(c, rule.value));
      if (values.length !== 1 || secret(values[0])) return invalid;
      rule.value = values[0];
    }
    if (rule.kind === "car") {
      const cars = (
        await m.rows(
          "SELECT body FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='car' AND coalesce(json_extract(meta,'$.former'),0)=0",
        )
      ).filter((c) => same(String(c.body), rule.value));
      if (cars.length !== 1) return invalid;
      rule.value = String(cars[0].body);
    }
    items.push(rule);
    answer = t("Запомнил", "Saved", "დავიმახსოვრე") + " · " + display(rule, t);
  }
  const body = JSON.stringify(rulesSchema.parse(items));
  const saved = await m.save(
    {
      key: rules.version ? "rules." + key : "rules.initial",
      body,
      private: true,
    },
    rules.version,
    JSON.stringify({ kind: "assistant-rules" }),
    false,
    undefined,
    {
      financeAccess:
        cmd.op === "set" && (cmd.kind === "account" || cmd.kind === "category"),
    },
  );
  const [checked] = await m.rows(
    "SELECT id FROM messages WHERE id=? AND active=1 AND body=?",
    saved.id,
    body,
  );
  return checked ? answer : invalid;
}
export function matchingRules(rules: PersonalRules, query: string) {
  const text =
    " " +
    norm(query)
      .replace(/[^\p{L}\p{N} -]/gu, " ")
      .replace(/\s+/gu, " ") +
    " ";
  return rules.items.filter(
    (r) => financial(r) && text.includes(" " + norm(r.name) + " "),
  );
}

// A category is only suggested in a preview. No extra profile is built from
// the ledger. Removed, edited and cancelled expenses stop contributing.
export async function suggestCategory(
  m: Memory,
  draft: FinanceActionDraft,
  categories: string[],
) {
  if (draft.direction !== "out" || draft.category || !draft.account)
    return null;
  const phrase = norm(draft.note);
  const mentions = (value: string) =>
    (" " + phrase.replace(/[^\p{L}\p{N}]+/gu, " ") + " ").includes(
      " " + norm(value) + " ",
    );
  const named = categories.filter(mentions);
  if (named.length) return named.length === 1 ? named[0] : null;
  const rows = await m.rows(
    "SELECT body,json_extract(meta,'$.folder') AS category FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='finance' AND json_extract(meta,'$.minor')<0 AND json_extract(meta,'$.wallet')=? AND json_extract(meta,'$.currency')=? AND json_extract(meta,'$.toWallet') IS NULL AND coalesce(json_extract(meta,'$.scheduled'),0)=0 AND EXISTS(SELECT 1 FROM messages b WHERE b.owner_id='local' AND b.active=1 AND json_extract(b.meta,'$.kind')='book' AND json_extract(b.body,'$.assistantAccess')=1) ORDER BY rowid DESC LIMIT 80",
    draft.account,
    draft.currency,
  );
  const labels = new Set<string>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = norm(String(row.body));
    if (
      !/^[\p{L}][\p{L} ]{2,39}$/u.test(label) ||
      /^(?:расход|expense|ხარჯი)$/iu.test(label) ||
      !mentions(label)
    )
      continue;
    labels.add(String(row.category));
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const [value] = labels;
  return labels.size === 1 &&
    categories.includes(value) &&
    !secret(value) &&
    Math.max(0, ...counts.values()) >= 2
    ? value
    : null;
}
