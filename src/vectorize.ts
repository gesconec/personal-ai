import { type Memory, unit } from "./memory.js";
type Entry = { id: string; values: number[] };
export interface Index {
  upsert(entries: Entry[]): Promise<unknown>;
  deleteByIds(ids: string[]): Promise<unknown>;
  query(
    vector: number[],
    opts: { topK: number },
  ): Promise<{ matches: { id: string; score: number }[] }>;
}
export async function sync(m: Memory, index: Index) {
  const queue = await m.rows(
    "SELECT q.id,q.pos,q.revision,c.vector,c.profile,coalesce(json_extract(m.meta,'$.kind'),'') AS kind FROM vector_queue q LEFT JOIN chunks c USING(id,pos) LEFT JOIN messages m ON m.id=q.id WHERE q.owner_id='local' ORDER BY q.rowid LIMIT 32",
  );
  const add: Entry[] = [],
    del: string[] = [];
  for (const item of queue) {
    const id = item.id + ":" + item.pos;
    if (
      item.kind === "finance" ||
      !item.vector ||
      item.profile !== m.ai.profile
    )
      del.push(id);
    else {
      const values = unit(JSON.parse(String(item.vector)));
      if (values.length !== 1024) throw Error("invalid dimension");
      add.push({ id, values });
    }
  }
  if (add.length) await index.upsert(add);
  if (del.length) await index.deleteByIds(del);
  if (queue.length)
    await m.store.batch(
      queue.map((r) => [
        "DELETE FROM vector_queue WHERE id=? AND pos=? AND revision=?",
        r.id,
        r.pos,
        r.revision,
      ]),
    );
  return { upserts: add.length, deletions: del.length };
}
export async function nearest(m: Memory, index: Index, q: number[]) {
  const { matches } = await index.query(q, { topK: 40 });
  const scores = new Map<string, number>();
  for (const match of matches) {
    const id = match.id.split(":")[0];
    if (match.score > 0 && Number.isFinite(match.score))
      scores.set(id, Math.max(scores.get(id) ?? 0, match.score));
  }
  if (!scores.size) return scores;
  const active = await m.rows(
    "SELECT id FROM messages WHERE owner_id='local' AND private=0 AND active=1 AND coalesce(json_extract(meta,'$.kind'),'')<>'finance' AND id IN(SELECT value FROM json_each(?))" +
      (m.web ? " AND external_id NOT LIKE 'smoke-e5-%'" : ""),
    JSON.stringify([...scores.keys()]),
  );
  const valid = new Set(active.map((r) => r.id));
  for (const id of scores.keys()) if (!valid.has(id)) scores.delete(id);
  return scores;
}
