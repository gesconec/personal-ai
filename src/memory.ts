import { z } from "zod";
import { photoChanges } from "./card.js";
import { vocabulary, conceptOverlap } from "./vocabulary.js";
import { asksForCompletedDelivery, completionWeight } from "./delivery.js";
import {
  exactProjectFact,
  historicalQuestion,
  namedProject,
  projectLabel,
  queriedProjectField,
} from "./memory-profile.js";
import { diagnostic, errorCode } from "./assistant-runtime.js";
export type Row = Record<string, string | number | null>;
export type Statement = [string, ...(string | number | null)[]];
export interface Store {
  batch(list: Statement[]): Promise<Row[][]>;
}
export class Failure extends Error {
  constructor(public code: number) {
    super(String(code));
  }
}
export class DailyLimit extends Error {}
export class ProviderStatus extends Error {
  constructor(public status: number) {
    super("provider");
  }
}
export const uuid = z.uuid();
export const secret = (s: string) =>
  /парол[ья]|password|bearer\s|sk-[\w-]{10}|api[_ -]?key|токен|private key|\b\d{6,14}:[A-Za-z0-9_-]{30,}\b|\b(?:gh[pousr]_|github_pat_|cfut_)[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(
    s,
  );
export const message = z.strictObject({
  key: z.string().regex(/^[\w:.-]{1,128}$/),
  body: z
    .string()
    .max(12000)
    .refine((s) => s.trim().length > 0),
  private: z.boolean().default(false),
  created: z.iso.datetime().optional(),
});
const translit =
  "a b v g d e zh z i y k l m n o p r s t u f h ts ch sh sch _ y _ e yu ya".split(
    " ",
  );
function normalize(s: string) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/\p{Nd}/gu, (c) => {
      let n = c.codePointAt(0)!;
      let first = n;
      while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--;
      return String((n - first) % 10);
    });
}
export function words(s: string) {
  const text = normalize(s);
  const extra: string[] = vocabulary(text);
  for (const [, num] of text.matchAll(/\p{L}(\d+)/gu)) extra.push("@" + num);
  for (const [, prefix, num] of text.matchAll(/(\p{L}+)\s*[-#№]?\s*(\d+)/gu)) {
    extra.push("#" + num);
    if (prefix.length >= 4) extra.push(":" + prefix.slice(0, 4) + num);
  }
  for (const num of text.match(/\d+/g) ?? []) extra.push("=" + num);
  for (const run of text.match(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]+/gu,
  ) ?? []) {
    const chars = [...run];
    for (let i = 1; i < chars.length; i++) extra.push(chars[i - 1] + chars[i]);
  }
  return [
    ...new Set(extra),
    ...new Set(
      (text.match(/[\p{L}\p{N}]+/gu) ?? [])
        .filter(
          (w) =>
            ![
              "я",
              "у",
              "в",
              "и",
              "на",
              "как",
              "что",
              "какой",
              "моя",
              "мой",
              "меня",
              "где",
              "სად",
              "რა",
              "არის",
              "როდის",
              "ჩემი",
              "ჩემს",
              "ვინ",
              "და",
              "მე",
              "მაქვს",
              "რომელი",
              "the",
              "where",
              "are",
              "is",
              "my",
              "a",
              "an",
              "to",
              "of",
              "in",
              "for",
              "do",
              "did",
              "was",
            ].includes(w),
        )
        .map((w) =>
          w.replace(/[а-я]/g, (c) => translit[c.charCodeAt(0) - 1072]),
        )
        .map((w) => w.slice(0, 80)),
    ),
  ];
}
const personalReference =
  /(?:^|[^\p{L}\p{M}])(?:мо[йяёеихю]|моего|моему|моей|моём|моем|моим|меня|наш[аеиу]?|наших|my|mine|our|ours|mío|mía|mi|mis|mein(?:e[rmns]?)?|meinen|unser(?:e[rmns]?)?|mon|ma|mes|nos|meu|minha)(?=$|[^\p{L}\p{M}])|私の|僕の|我的|\b(?:previous|last)\s+(?:conversation|note|message)\b/iu;
const generalRequest =
  /^(?:(?:объясни|переведи|напиши|сколько будет|what is|explain|translate|write|how many|explica|écris|erkläre|o que é|اشرح)(?=$|[^\p{L}\p{M}])|[^。！？]{1,80}(?:説明して|翻訳して)[。！？]?$)/iu;
function usesMemory(query: string) {
  if (
    /^(?:привет|здравствуй|спасибо|добрый день|пока|hello|hi|thanks|გამარჯობა|მადლობა)[!. ]*$/iu.test(
      query,
    )
  )
    return false;
  const personalKa =
    /(?:^|[^\p{L}])(?:ჩემ\p{L}*|ჩვენ\p{L}*|მაქვს|მყავს|მქონდა|მყავდა)(?!\p{L})/u;
  return (
    personalReference.test(query) ||
    personalKa.test(query) ||
    !(
      generalRequest.test(query) ||
      /^(?:რა არის|ამიხსენი|თარგმნე|დაწერე|რამდენია)(?!\p{L})/u.test(query)
    )
  );
}
function fittingExcerpt(source: Row, keys: string[], limit: number) {
  const body = String(source.body);
  const length = Math.floor(
    (limit - byteSize({ ...source, body: "", offset: body.length })) / 4,
  );
  if (length < 20) return undefined;
  const chars = [...body];
  const query = new Set(keys);
  let best: Row | undefined;
  let bestHits = 0;
  let offset = 0;
  const stride = Math.max(1, Math.floor(length / 2));
  for (let i = 0; i < chars.length; i += stride) {
    const excerpt = chars.slice(i, i + length).join("");
    const hits = words(excerpt).reduce(
      (sum, word) => sum + Number(query.has(word)),
      0,
    );
    if (hits > bestHits) {
      const candidate = { ...source, body: excerpt, offset };
      if (byteSize(candidate) <= limit) {
        best = candidate;
        bestHits = hits;
      }
    }
    offset += chars.slice(i, i + stride).join("").length;
  }
  return best;
}
function byteSize(row: Row) {
  return new TextEncoder().encode(JSON.stringify(row)).length + 1;
}
export const candidates = z.strictObject({
  facts: z
    .array(
      z.strictObject({
        field: z.string().min(1).max(100),
        value: z.string().min(1).max(300),
        quote: z.string().min(1).max(800),
      }),
    )
    .max(12),
});
export interface Provider {
  classifyIntent?: (
    input: import("./intent.js").IntentInput,
  ) => Promise<unknown>;
  planReminder?: import("./reminders.js").ReminderPlanner;
  planFinance?: import("./ledger.js").FinancePlanner;
  planActions?: (input: {
    query: string;
    now: string;
    zone: string;
    accounts: { name: string; currency: string }[];
    categories: { in: string[]; out: string[] };
    history: { kind: string; body: string }[];
  }) => Promise<{
    finance: import("./ledger.js").FinanceActionDraft[];
    reminders: import("./reminders.js").ReminderDraft[];
  } | null>;
  respond?: import("./life.js").Dialogue;
  nearest?: (m: Memory, query: number[]) => Promise<Map<string, number>>;
  profile?: string;
  embed?: (s: string, kind?: "query" | "passage") => Promise<number[]>;
  extract?: (s: string) => Promise<z.infer<typeof candidates>>;
  choose?: (q: string, rows: Row[]) => Promise<string[]>;
  rerank?: (query: string, items: string[]) => Promise<number[]>;
}
export function unit(v: number[]) {
  const n = Math.hypot(...v);
  if (!v.length || !v.every(Number.isFinite) || !Number.isFinite(n) || !n)
    throw Error("invalid embedding");
  return v.map((x) => x / n);
}
export class Memory {
  web = false;
  constructor(
    public store: Store,
    public ai: Provider = {},
    public now = Date.now,
  ) {}
  async rows(sql: string, ...args: (string | number | null)[]) {
    return (await this.store.batch([[sql, ...args]]))[0];
  }
  async save(
    input: unknown,
    revision: string | null = null,
    meta = "{}",
    allowShare = false,
    attachment?: { image?: string | null },
    guard?: {
      financeAccess?: boolean;
      vehicleVersions?: {
        car: string;
        book: string;
        previous: string | null;
        service: boolean;
      };
    },
  ) {
    const { key, body, created, private: hidden } = message.parse(input);
    const id = crypto.randomUUID(),
      priv = Number(hidden || secret(body));
    const batch: Statement[] = [
      [
        "INSERT INTO messages(owner_id,id,external_id,body,created,private,revision,meta) SELECT 'local',?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM tombstones WHERE external_id=? OR id=?) AND (? IS NULL OR EXISTS(SELECT 1 FROM messages WHERE id=? AND active=1 AND private<=?)) " +
          "AND (json_extract(?,'$.parent') IS NULL OR EXISTS(SELECT 1 FROM messages WHERE id=json_extract(?,'$.parent') AND active=1)) " +
          "AND (json_extract(?,'$.vehicle') IS NULL OR EXISTS(SELECT 1 FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='car' AND coalesce(json_extract(meta,'$.assetId'),id)=json_extract(?,'$.vehicle'))) " +
          "AND NOT EXISTS(SELECT 1 FROM json_each(?,'$.refs') ref WHERE NOT EXISTS(SELECT 1 FROM messages WHERE id=ref.value AND active=1 AND private=0)) " +
          (guard?.financeAccess
            ? "AND EXISTS(SELECT 1 FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='book' AND json_extract(body,'$.assistantAccess')=1) "
            : "") +
          (guard?.vehicleVersions
            ? "AND EXISTS(SELECT 1 FROM messages WHERE id=? AND active=1 AND json_extract(meta,'$.kind')='car' AND coalesce(json_extract(meta,'$.former'),0)=0) AND EXISTS(SELECT 1 FROM messages WHERE id=? AND active=1 AND json_extract(meta,'$.kind')='book') " +
              (guard.vehicleVersions.service
                ? "AND (SELECT id FROM messages WHERE active=1 AND json_extract(meta,'$.kind')='finance' AND json_extract(meta,'$.service')=1 AND json_extract(meta,'$.vehicle')=json_extract(?,'$.vehicle') AND json_extract(meta,'$.folder')=json_extract(?,'$.folder') ORDER BY json_extract(meta,'$.date') DESC,rowid DESC LIMIT 1) IS ? "
                : "")
            : "") +
          "ON CONFLICT(owner_id,external_id) DO NOTHING",
        id,
        key,
        body,
        new Date(created ?? this.now()).toISOString(),
        priv,
        revision,
        meta,
        key,
        id,
        revision,
        revision,
        allowShare ? 1 : priv,
        meta,
        meta,
        meta,
        meta,
        meta,
        ...(guard?.vehicleVersions
          ? [
              guard.vehicleVersions.car,
              guard.vehicleVersions.book,
              ...(guard.vehicleVersions.service
                ? [meta, meta, guard.vehicleVersions.previous]
                : []),
            ]
          : []),
      ],
      [
        "UPDATE messages SET active=0 WHERE id=? AND EXISTS(SELECT 1 FROM messages WHERE id=?)",
        revision,
        id,
      ],
      [
        "INSERT INTO jobs(owner_id,id) SELECT owner_id,id FROM messages WHERE id=? AND private=0",
        id,
      ],
      [
        "INSERT OR IGNORE INTO terms SELECT owner_id,value,messages.id FROM messages,json_each(?) WHERE messages.id=? AND private=0",
        JSON.stringify(words(body)),
        id,
      ],
      [
        "SELECT id,private FROM messages WHERE owner_id='local' AND external_id=? AND body=? AND revision IS ? AND private=? AND meta=?",
        key,
        body,
        revision,
        priv,
        meta,
      ],
    ];
    if (revision) {
      // Keep the original for the owner's history, retire its searchable copies.
      for (const table of ["jobs", "terms", "chunks", "facts"]) {
        batch.splice(-1, 0, [
          "DELETE FROM " +
            table +
            " WHERE id=? AND EXISTS(SELECT 1 FROM messages WHERE id=? AND revision=?)",
          revision,
          id,
          revision,
        ]);
      }
    }
    if (attachment)
      batch.splice(-1, 0, ...photoChanges(id, revision, attachment.image));
    const [row] = (await this.store.batch(batch)).at(-1)!;
    if (!row) throw new Failure(409);
    return row;
  }
  async remove(id: string) {
    await this.store.batch([
      [
        "INSERT OR IGNORE INTO tombstones SELECT owner_id,id,external_id FROM messages WHERE id=?",
        id,
      ],
      ["DELETE FROM messages WHERE id=?", id],
    ]);
    return { deleted: true };
  }
  async reindex() {
    await this.rows(
      "UPDATE jobs SET state='pending',attempt=0,due=0,lease=NULL WHERE state!='running' AND id IN (SELECT id FROM messages WHERE active=1 AND private=0)",
    );
  }
  async work(onlyId?: string) {
    const lease = crypto.randomUUID(),
      now = this.now();
    const [job] = await this.rows(
      "UPDATE jobs SET state='running',attempt=attempt+1,due=?,lease=? WHERE id=(SELECT id FROM jobs WHERE state IN ('pending','running') AND due<=? " +
        (onlyId ? "AND id=? " : "") +
        "ORDER BY due LIMIT 1) RETURNING id,attempt",
      now + 120000,
      lease,
      now,
      ...(onlyId ? [onlyId] : []),
    );
    if (!job) return false;
    const id = String(job.id);
    try {
      const [m] = await this.rows(
        "SELECT body,active,json_extract(meta,'$.memoryProject') AS project FROM messages WHERE id=? AND private=0 AND coalesce(json_extract(meta,'$.kind'),'')<>'finance'",
        id,
      );
      if (!m?.active || secret(String(m.body))) {
        await this.rows(
          "UPDATE jobs SET state='done',lease=NULL WHERE id=? AND lease=?",
          id,
          lease,
        );
        return true;
      }
      const body = String(m.body);
      const batch: Statement[] = [];
      const guard = " FROM jobs WHERE id=? AND lease=?";
      batch.push(
        [
          "DELETE FROM terms WHERE id=? AND EXISTS(SELECT 1" + guard + ")",
          id,
          id,
          lease,
        ],
        [
          "INSERT OR IGNORE INTO terms SELECT jobs.owner_id,value,jobs.id FROM jobs,json_each(?) WHERE jobs.id=? AND lease=?",
          JSON.stringify(words(body)),
          id,
          lease,
        ],
      );
      for (let i = 0; i < body.length; i += 1120) {
        const part = body.slice(i, i + 1200);
        const vec = this.ai.embed
          ? JSON.stringify(unit(await this.ai.embed(part)))
          : null;
        batch.push([
          "INSERT OR REPLACE INTO chunks SELECT owner_id,id,?,?,?,?" + guard,
          i,
          part,
          vec,
          this.ai.profile ?? null,
          id,
          lease,
        ]);
        if (i + 1200 >= body.length) break;
      }
      const exact = /^!([\p{L} ]{2,60}): ([^?\n]{1,250})$/u.exec(body);
      const fact = exact
        ? { field: exact[1].toLowerCase(), value: exact[2], quote: body }
        : exactProjectFact(
            body,
            typeof m.project === "string" ? m.project : undefined,
          );
      if (fact)
        batch.push([
          "INSERT OR REPLACE INTO facts SELECT owner_id,id,?,?,?,'confirmed'" +
            guard,
          fact.field,
          fact.value,
          fact.quote,
          id,
          lease,
        ]);
      if (this.ai.extract && !fact) {
        const data = await this.ai
          .extract(body)
          .then((raw) => candidates.parse(raw))
          .catch(async (error) => {
            // Preserve search availability while the extraction is pending.
            if (error instanceof DailyLimit) {
              const tomorrow = (Math.floor(now / 86400000) + 1) * 86400000;
              await this.store.batch([
                ...batch,
                [
                  "UPDATE jobs SET state='pending',due=?,attempt=attempt-1,lease=NULL WHERE id=? AND lease=?",
                  tomorrow,
                  id,
                  lease,
                ],
              ]);
              return null;
            }
            await this.store.batch(batch);
            throw error;
          });
        if (!data) return true;
        for (const f of data.facts) {
          if (!body.includes(f.quote) || !f.quote.includes(f.value))
            throw Error("invalid quote");
          batch.push([
            "INSERT OR IGNORE INTO facts SELECT owner_id,id,?,?,?,'candidate'" +
              guard,
            f.field,
            f.value,
            f.quote,
            id,
            lease,
          ]);
        }
      }
      batch.push([
        "UPDATE jobs SET state='done',lease=NULL WHERE id=? AND lease=?",
        id,
        lease,
      ]);
      await this.store.batch(batch);
    } catch (error) {
      diagnostic("index", {
        status: errorCode(error),
        attempt: Number(job.attempt),
        ok: false,
      });
      await this.rows(
        "UPDATE jobs SET state=?,due=?,lease=NULL WHERE id=? AND lease=?",
        Number(job.attempt) >= 5 ? "dead" : "pending",
        now + 1000 * 2 ** Number(job.attempt) + Math.floor(Math.random() * 500),
        id,
        lease,
      );
    }
    return true;
  }
  async search(input: unknown): Promise<{
    ranked?: string[];
    route: string;
    sources: Row[];
    partial: string[];
    vectorBackend?: string;
    total?: number;
  }> {
    const { query, mode, budget, filters } = search.parse(input);
    const project = filters.project
      ? projectLabel(filters.project)
      : namedProject(query);
    const route =
      mode === "auto"
        ? project || usesMemory(query)
          ? "mixed"
          : "none"
        : mode;
    const partial: string[] = [];
    let vectorBackend: string | undefined;
    if (route === "none" || secret(query))
      return { route: "none", sources: [], partial };
    const scope =
      "m.active=1 AND m.private=0 AND coalesce(json_extract(m.meta,'$.kind'),'')<>'finance' AND m.created>=? AND m.created<?" +
      (this.web ? " AND m.external_id NOT LIKE 'smoke-e5-%'" : "") +
      (project ? " AND json_extract(m.meta,'$.memoryProject')=?" : "") +
      (!historicalQuestion(query) && !filters.from && !filters.to
        ? " AND coalesce(json_extract(m.meta,'$.archived'),0)=0"
        : "");
    const range = [
      filters.from ? new Date(filters.from).toISOString() : "",
      filters.to ? new Date(filters.to).toISOString() : "Z",
      ...(project ? [project] : []),
    ];
    const field = (filters.field ?? query).toLowerCase();
    if (route === "aggregate") {
      const [row] = await this.rows(
        "SELECT count(*) AS total FROM facts f JOIN messages m USING(id) WHERE f.status='confirmed' AND f.field=? AND " +
          scope,
        field,
        ...range,
      );
      return { route, total: Number(row.total), partial, sources: [] };
    }
    const tokens = words(query);
    const keys = [
      ...new Set([
        ...tokens,
        ...tokens.filter((t) => t.startsWith("=")).map((t) => "@" + t.slice(1)),
      ]),
    ].slice(0, 32);
    const lexical: Promise<Row[][]> =
      route === "semantic"
        ? Promise.resolve([])
        : this.store
            .batch([
              [
                "SELECT m.id FROM facts f JOIN messages m USING(id) WHERE f.status='confirmed' AND f.field=? AND " +
                  scope +
                  " ORDER BY m.created DESC,m.rowid DESC LIMIT 40",
                field,
                ...range,
              ],
              ...(route === "exact"
                ? []
                : [
                    [
                      "SELECT m.id,sum(CASE substr(term,1,1) WHEN ':' THEN 9 WHEN '#' THEN 3 WHEN '=' THEN 4 WHEN '@' THEN 2 ELSE 1 END) hits FROM terms t JOIN messages m USING(id) WHERE t.owner_id='local' AND term IN(SELECT value FROM json_each(?)) AND " +
                        scope +
                        " GROUP BY m.id ORDER BY hits DESC,m.created DESC,m.external_id LIMIT 40",
                      JSON.stringify(keys),
                      ...range,
                    ] as Statement,
                  ]),
            ])
            .catch((error) => {
              diagnostic("memory-lexical", {
                ok: false,
                status: errorCode(error),
              });
              partial.push("lexical");
              return route === "exact" ? [[]] : [[], []];
            });
    const semantic: Row[][] = [];
    if (["semantic", "mixed"].includes(route)) {
      try {
        if (!this.ai.embed || secret(query)) throw Error();
        const q = unit(await this.ai.embed(query, "query"));
        let scores = new Map<string, number>();
        if (this.ai.nearest && !filters.from && !filters.to && !project) {
          try {
            scores = await this.ai.nearest(this, q);
            if (scores.size) vectorBackend = "vectorize";
          } catch {
            partial.push("vectorize");
          }
        }
        if (!scores.size) vectorBackend = "sql";
        // A successful ANN query can still miss newly indexed passages.
        // Merge only a bounded window when the index already returned hits.
        const supplement = scores.size > 0;
        try {
          for (const c of await this.rows(
            "SELECT c.id,c.vector FROM chunks c JOIN messages m USING(id) WHERE c.profile=? AND c.vector IS NOT NULL AND " +
              scope +
              (supplement ? " ORDER BY c.rowid DESC LIMIT 32" : ""),
            this.ai.profile ?? "",
            ...range,
          )) {
            const v = unit(JSON.parse(String(c.vector)));
            if (q.length !== v.length) throw Error();
            const score = q.reduce((sum, x, i) => sum + x * v[i], 0);
            if (score > 0)
              scores.set(
                String(c.id),
                Math.max(scores.get(String(c.id)) ?? 0, score),
              );
          }
        } catch (error) {
          if (!supplement) throw error;
          partial.push("recent_vectors");
        }
        if (!scores.size) partial.push("empty_vector");
        semantic.push(
          [...scores]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 40)
            .map(([id]) => ({ id })),
        );
      } catch {
        partial.push("vector");
      }
    }
    const channels = [...(await lexical), ...semantic];
    if (route === "semantic" && partial.includes("vector"))
      return {
        ...(await this.search({ ...search.parse(input), mode: "lexical" })),
        partial,
      };

    const rank = new Map<string, number>();
    // A single shared word can be a function word in another language.
    // Keep it for recall, but let semantic order decide between close matches.
    for (const channel of channels)
      channel.forEach(({ id, hits }, i) => {
        const weight =
          route === "mixed" && channels[2]?.length && hits === 1 ? 0.005 : 1;
        rank.set(String(id), (rank.get(String(id)) ?? 0) + weight / (61 + i));
      });
    if (route === "mixed") {
      for (const row of channels[0]) rank.set(String(row.id), 1);
      for (const row of channels[1]) {
        const id = String(row.id);
        const hits = Number(row.hits);
        if (hits >= 2)
          rank.set(id, (rank.get(id) ?? 0) + Math.min(hits, 20) * 0.003);
      }
    }
    const projectFacts = project
      ? await this.rows(
          "SELECT m.id,f.field,f.value,m.created FROM facts f JOIN messages m USING(id) WHERE f.status='confirmed' AND " +
            scope +
            " ORDER BY m.created DESC,m.rowid DESC LIMIT 40",
          ...range,
        )
      : [];
    const newestByField = new Map<string, Row>();
    const historical =
      historicalQuestion(query) || !!(filters.from || filters.to);
    const requestedField = queriedProjectField(query);
    for (const fact of projectFacts) {
      const label = String(fact.field);
      if (!newestByField.has(label)) {
        newestByField.set(label, fact);
        if (!historical && (!requestedField || label === requestedField))
          rank.set(
            String(fact.id),
            Math.max(rank.get(String(fact.id)) ?? 0, 0.99),
          );
      }
    }
    const superseded = new Set(
      projectFacts
        .filter((f) => newestByField.get(String(f.field))?.id !== f.id)
        .map((f) => f.id),
    );
    const pool = [...rank]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([id]) => id);
    const rows = (
      await this.rows(
        "SELECT m.id,m.body,m.created,json_extract(m.meta,'$.memoryClass') AS memoryClass FROM messages m WHERE m.id IN(SELECT value FROM json_each(?)) AND " +
          scope,
        JSON.stringify(pool),
        ...range,
      )
    ).filter((row) => !secret(String(row.body)));
    const numbers = tokens.filter((token) => token.startsWith("="));
    if (
      route === "mixed" &&
      !channels[0].length &&
      numbers.length === 1 &&
      asksForCompletedDelivery(query)
    ) {
      const weights = new Map(
        rows.map((row) => {
          const body = String(row.body);
          return [
            String(row.id),
            words(body).includes(numbers[0]) ? completionWeight(body) : 0,
          ];
        }),
      );
      pool.sort((a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0));
    }
    if (
      route === "mixed" &&
      this.ai.rerank &&
      !channels[0].length &&
      !tokens.some((t) => t.startsWith("=")) &&
      pool.length >= 2
    ) {
      const head = pool.slice(0, 4);
      const items = head.map((id) => rows.find((r) => r.id === id));
      if (items.every(Boolean)) {
        try {
          const scores = await this.ai.rerank(
            query,
            items.map((r) => String(r!.body)),
          );
          if (scores.length !== head.length || !scores.every(Number.isFinite))
            throw Error();
          const ordered = head
            .map((id, i) => ({ id, score: scores[i] }))
            .sort((a, b) => b.score - a.score);
          pool.splice(0, head.length, ...ordered.map((x) => x.id));
        } catch {
          partial.push("rerank");
        }
      }
    }
    // Resolve close results within the shortlist, preserving identifiers and exact facts.
    const concepts = tokens.filter((t) => t.startsWith("~"));
    if (
      (route === "mixed" || route === "lexical") &&
      concepts.length &&
      !numbers.length &&
      !channels[0].length &&
      pool.length > 1
    ) {
      const head = pool.slice(0, 4);
      const scored = head.map((id) => ({
        id,
        overlap: conceptOverlap(
          concepts,
          String(rows.find((r) => r.id === id)?.body ?? ""),
        ),
      }));
      scored.sort((a, b) => b.overlap - a.overlap);
      pool.splice(0, head.length, ...scored.map((r) => r.id));
    }
    const current = requestedField && newestByField.get(requestedField);
    if (!historical && current) {
      const position = pool.indexOf(String(current.id));
      if (position > 0) pool.unshift(...pool.splice(position, 1));
    }
    const sources: Row[] = [];
    let left = budget;
    const seen = new Set<string>();
    for (const id of pool) {
      const row = rows.find((r) => r.id === id);
      if (!row) continue;
      const content = String(row.body)
        .normalize("NFKC")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (seen.has(content)) continue;
      seen.add(content);
      const full = {
        ...row,
        url: "/v1/memory/sources/" + id,
        ...(project
          ? {
              project,
              relevance: "project",
              ...(superseded.has(row.id)
                ? { factStatus: "historical" }
                : [...newestByField.values()].some((f) => f.id === row.id)
                  ? { factStatus: "current" }
                  : {}),
            }
          : {}),
      };
      const source =
        byteSize(full) <= left ? full : fittingExcerpt(full, keys, left);
      if (!source) {
        partial.push("budget");
        continue;
      }
      sources.push(source);
      left -= byteSize(source);
      if (
        sources.length ===
        (channels[2]?.length && !tokens.some((t) => t.startsWith("=")) ? 4 : 12)
      )
        break;
    }
    return {
      route,
      sources,
      ranked: pool.filter((id) => rows.some((r) => r.id === id)).slice(0, 20),
      partial: [...new Set(partial)],
      vectorBackend,
    };
  }
  async chat(input: unknown) {
    const request = search.parse(input);
    const result = await this.search(request);
    if ("total" in result) return result;
    let sources = result.sources;
    if (sources.length && this.ai.choose) {
      try {
        const ids = await this.ai.choose(request.query, sources);
        const selected = sources.filter((s) => ids.includes(String(s.id)));
        if (selected.length) {
          const active = await this.rows(
            "SELECT id FROM messages WHERE owner_id='local' AND active=1 AND private=0 AND id IN (SELECT value FROM json_each(?))",
            JSON.stringify(selected.map((s) => s.id)),
          );
          const valid = new Set(active.map((s) => s.id));
          sources = selected.filter((s) => valid.has(s.id));
        } else sources = [];
      } catch (error) {
        result.partial.push("llm");
        if (error instanceof ProviderStatus)
          result.partial.push("provider_http_" + error.status);
        else if (error instanceof DailyLimit)
          result.partial.push("daily_limit");
        else if (error instanceof SyntaxError || error instanceof z.ZodError)
          result.partial.push("provider_format");
        else result.partial.push("provider_transport");
      }
    } else result.partial.push("llm");
    return {
      ...result,
      sources,
      answer:
        sources.length && !result.partial.includes("llm")
          ? sources.map((s) => "«" + s.body + "» [" + s.id + "]").join("\n")
          : sources.length
            ? "Найдены похожие записи. Ответ по ним не подтверждён."
            : "Подтверждающих записей не найдено.",
    };
  }
}
export const search = z.strictObject({
  query: z.string().trim().min(1).max(1000),
  mode: z
    .enum([
      "auto",
      "none",
      "exact",
      "lexical",
      "semantic",
      "mixed",
      "aggregate",
    ])
    .default("auto"),
  filters: z
    .strictObject({
      from: z.iso.datetime().optional(),
      to: z.iso.datetime().optional(),
      field: z.string().max(100).optional(),
      project: z.string().trim().min(1).max(80).optional(),
    })
    .default({}),
  budget: z.number().int().min(256).max(32000).default(6000),
});
