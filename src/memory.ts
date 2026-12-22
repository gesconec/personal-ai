import { z } from "zod";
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
export const uuid = z.uuid();
export const secret = (s: string) =>
  /парол[ья]|password|bearer\s|sk-[\w-]{10}|api[_ -]?key|токен|private key/i.test(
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
export function words(s: string) {
  return [
    ...new Set(
      (
        s
          .normalize("NFKC")
          .toLowerCase()
          .replaceAll("ё", "е")
          .match(/[\p{L}\p{N}]+/gu) ?? []
      )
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
            ].includes(w),
        )
        .map((w) =>
          w.replace(/[а-я]/g, (c) => translit[c.charCodeAt(0) - 1072]),
        )
        .map((w) => w.slice(0, 80)),
    ),
  ];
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
  profile?: string;
  embed?: (s: string) => Promise<number[]>;
  extract?: (s: string) => Promise<z.infer<typeof candidates>>;
  choose?: (q: string, rows: Row[]) => Promise<string[]>;
}
export function unit(v: number[]) {
  const n = Math.hypot(...v);
  if (!v.length || !v.every(Number.isFinite) || !Number.isFinite(n) || !n)
    throw Error("invalid embedding");
  return v.map((x) => x / n);
}
export class Memory {
  constructor(
    public store: Store,
    public ai: Provider = {},
    public now = Date.now,
  ) {}
  async rows(sql: string, ...args: (string | number | null)[]) {
    return (await this.store.batch([[sql, ...args]]))[0];
  }
  async save(input: unknown, revision: string | null = null) {
    const { key, body, created, private: hidden } = message.parse(input);
    const id = crypto.randomUUID(),
      priv = Number(hidden || secret(body));
    const batch: Statement[] = [
      [
        "INSERT INTO messages(owner_id,id,external_id,body,created,private,revision) SELECT 'local',?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM tombstones WHERE external_id=? OR id=?) AND (? IS NULL OR EXISTS(SELECT 1 FROM messages WHERE id=? AND active=1 AND private<=?)) ON CONFLICT(owner_id,external_id) DO NOTHING",
        id,
        key,
        body,
        new Date(created ?? this.now()).toISOString(),
        priv,
        revision,
        key,
        id,
        revision,
        revision,
        priv,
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
        "SELECT id,private FROM messages WHERE owner_id='local' AND external_id=? AND body=? AND revision IS ? AND private=?",
        key,
        body,
        revision,
        priv,
      ],
    ];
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
  async work() {
    const lease = crypto.randomUUID(),
      now = this.now();
    const [job] = await this.rows(
      "UPDATE jobs SET state='running',attempt=attempt+1,due=?,lease=? WHERE id=(SELECT id FROM jobs WHERE state IN ('pending','running') AND due<=? ORDER BY due LIMIT 1) RETURNING id,attempt",
      now + 120000,
      lease,
      now,
    );
    if (!job) return false;
    const id = String(job.id);
    try {
      const [m] = await this.rows(
        "SELECT body FROM messages WHERE id=? AND private=0",
        id,
      );
      if (!m) return true;
      const body = String(m.body);
      const batch: Statement[] = [];
      const guard = " FROM jobs WHERE id=? AND lease=?";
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
      if (exact)
        batch.push([
          "INSERT OR REPLACE INTO facts SELECT owner_id,id,?,?,?,'confirmed'" +
            guard,
          exact[1].toLowerCase(),
          exact[2],
          body,
          id,
          lease,
        ]);
      if (this.ai.extract && !exact) {
        const data = candidates.parse(await this.ai.extract(body));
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
    } catch {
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
    total?: number;
  }> {
    const { query, mode, budget, filters } = search.parse(input);
    const route =
      mode === "auto"
        ? /^(объясни|переведи|напиши|сколько будет|what is)(?:\s|$)/iu.test(
            query,
          ) && !/мо[яйие]|меня/i.test(query)
          ? "none"
          : "mixed"
        : mode;
    const partial: string[] = [];
    if (route === "none" || secret(query))
      return { route: "none", sources: [], partial };
    const scope = "m.active=1 AND m.private=0 AND m.created>=? AND m.created<?";
    const range = [
      filters.from ? new Date(filters.from).toISOString() : "",
      filters.to ? new Date(filters.to).toISOString() : "Z",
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
    const keys = words(query).slice(0, 32);
    const channels: Row[][] = [];
    if (route !== "semantic") {
      channels.push(
        await this.rows(
          "SELECT m.id FROM facts f JOIN messages m USING(id) WHERE f.status='confirmed' AND f.field=? AND " +
            scope +
            " LIMIT 40",
          field,
          ...range,
        ),
      );
      if (route !== "exact")
        channels.push(
          await this.rows(
            "SELECT m.id,count(*) hits FROM terms t JOIN messages m USING(id) WHERE t.owner_id='local' AND term IN(SELECT value FROM json_each(?)) AND " +
              scope +
              " GROUP BY m.id ORDER BY hits DESC,m.created DESC LIMIT 40",
            JSON.stringify(keys),
            ...range,
          ),
        );
    }
    if (["semantic", "mixed"].includes(route)) {
      try {
        if (!this.ai.embed || secret(query)) throw Error();
        const q = unit(await this.ai.embed(query));
        const scores = new Map<string, number>();
        for (const c of await this.rows(
          "SELECT c.id,c.vector FROM chunks c JOIN messages m USING(id) WHERE c.profile=? AND c.vector IS NOT NULL AND " +
            scope,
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
        channels.push(
          [...scores]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 40)
            .map(([id]) => ({ id })),
        );
      } catch {
        partial.push("vector");
        if (route === "semantic")
          return {
            ...(await this.search({ ...search.parse(input), mode: "lexical" })),
            partial,
          };
      }
    }
    const rank = new Map<string, number>();
    for (const channel of channels)
      channel.forEach(({ id }, i) =>
        rank.set(String(id), (rank.get(String(id)) ?? 0) + 1 / (61 + i)),
      );
    const pool = [...rank]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([id]) => id);
    const rows = await this.rows(
      "SELECT m.id,m.body,m.created FROM messages m WHERE m.id IN(SELECT value FROM json_each(?)) AND " +
        scope,
      JSON.stringify(pool),
      ...range,
    );
    const sources: Row[] = [];
    let left = budget;
    const seen = new Set<string>();
    for (const id of pool) {
      const row = rows.find((r) => r.id === id);
      if (!row || seen.has(String(row.body))) continue;
      seen.add(String(row.body));
      const source = { ...row, url: "/v1/memory/sources/" + id };
      const size = new TextEncoder().encode(JSON.stringify(source)).length + 1;
      if (size > left) {
        partial.push("budget");
        continue;
      }
      sources.push(source);
      left -= size;
      if (sources.length === 12) break;
    }
    return {
      route,
      sources,
      ranked: pool.filter((id) => rows.some((r) => r.id === id)).slice(0, 20),
      partial: [...new Set(partial)],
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
        sources = sources.filter((s) => ids.includes(String(s.id)));
      } catch {
        result.partial.push("llm");
      }
    } else result.partial.push("llm");
    return {
      ...result,
      sources,
      answer: sources.length
        ? sources.map((s) => "«" + s.body + "» [" + s.id + "]").join("\n")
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
    })
    .default({}),
  budget: z.number().int().min(256).max(32000).default(6000),
});
