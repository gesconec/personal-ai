import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { decodeBackup, encodeBackup, restore } from "./backup.js";
import { localModel } from "./e5.js";
import { Local } from "./local.js";
import { Memory } from "./memory.js";

const base = z.object({
  owner_id: z.literal("local"),
  id: z.uuid(),
  external_id: z.string(),
});
const record = base.extend({
  kind: z.literal(0),
  meta: z.string(),
  image: z.string().nullable(),
  reminderSent: z.literal(1).nullable(),
  body: z.string(),
  created: z.iso.datetime(),
  private: z.union([z.literal(0), z.literal(1)]),
  revision: z.uuid().nullable(),
  active: z.union([z.literal(0), z.literal(1)]),
});
const deletion = base.extend({ kind: z.literal(1) });
const envelope = z.tuple([
  z.object({
    success: z.literal(true),
    results: z.array(z.union([record, deletion])),
  }),
]);
const snapshotSql = `
  SELECT 0 AS kind, owner_id,id,external_id,body,created,private,revision,active,meta,image,CASE WHEN d.status='sent' THEN 1 END AS reminderSent,m.rowid AS sequence FROM messages m LEFT JOIN card_images USING(id) LEFT JOIN reminder_delivery d ON d.schedule=json_extract(m.meta,'$.reminderKey')
  UNION ALL
  SELECT 1 AS kind, owner_id,id,external_id,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,rowid FROM tombstones
  ORDER BY kind,sequence LIMIT 20001
`;
const [command, path, destination] = process.argv.slice(2);
const hex = process.env.PERSONAL_AI_BACKUP_KEY ?? "";
const key = Buffer.from(hex, "hex");
async function run() {
  if (!path || !/^[0-9a-f]{64}$/i.test(hex)) throw Error("invalid path or key");
  if (command === "export") {
    const output = execFileSync(
      process.execPath,
      [
        "node_modules/wrangler/bin/wrangler.js",
        "d1",
        "execute",
        "DB",
        "--config",
        "wrangler.staging.jsonc",
        "--remote",
        "--json",
        "--command",
        snapshotSql,
      ],
      {
        env: {
          ...process.env,
          CLOUDFLARE_API_TOKEN: undefined,
          PERSONAL_AI_BACKUP_KEY: undefined,
          WRANGLER_HIDE_BANNER: "true",
          WRANGLER_SEND_METRICS: "false",
        },
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const [{ results }] = envelope.parse(JSON.parse(output));
    if (results.length > 20000)
      throw Error("snapshot exceeds the backup limit");
    const records = results
      .filter((row) => row.kind === 0)
      .map(({ kind, ...row }) => row);
    const tombstones = results
      .filter((row) => row.kind === 1)
      .map(({ kind, ...row }) => row);
    const archive = encodeBackup(records, tombstones, key);
    writeFileSync(path, archive, { flag: "wx" });
    console.log(
      JSON.stringify({
        records: records.length,
        tombstones: tombstones.length,
        encryptedBytes: archive.length,
      }),
    );
    return;
  }
  if (command !== "verify" && command !== "restore")
    throw Error("invalid command");
  if (command === "restore" && !destination) throw Error("missing destination");
  const clock = performance.now();
  const archive = readFileSync(path);
  const { manifest, messages, tombstones } = decodeBackup(archive, key);
  const local = localModel();
  if (!local.embed) throw Error("local embedding model is required");
  if (destination) writeFileSync(destination, "", { flag: "wx" });
  const target = new Local(destination);
  const ledger = new Local();
  try {
    // The drill restores the snapshot as of its creation time.
    await restore(target, archive, key, ledger, local);
    const memory = new Memory(target, local);
    const recovered = await memory.rows(
      "SELECT m.*,i.image,CASE WHEN d.status='sent' THEN 1 END AS reminderSent FROM messages m LEFT JOIN card_images i USING(id) LEFT JOIN reminder_delivery d ON d.schedule=json_extract(m.meta,'$.reminderKey') ORDER BY id",
    );
    const removed = await memory.rows("SELECT * FROM tombstones ORDER BY id");
    const order = (a: { id?: unknown }, b: { id?: unknown }) =>
      String(a.id).localeCompare(String(b.id), "en");
    assert.deepEqual(
      recovered.map((r) => ({ ...r })).sort(order),
      messages.sort(order),
    );
    assert.deepEqual(
      removed.map((r) => ({ ...r })).sort(order),
      tombstones.sort(order),
    );
    assert.equal(
      (await memory.rows("PRAGMA integrity_check"))[0].integrity_check,
      "ok",
    );
    const examples = [
      ["smoke-e5-0001", "Where is my spare apartment key?"],
      ["smoke-e5-0002", "¿Cuándo tengo cita con el dentista?"],
      ["smoke-e5-0003", "Wer hat meinen Autoschlüssel?"],
    ];
    let matches = 0;
    for (const [external, query] of examples) {
      const expected = messages.find(
        (r) => r.external_id === external && r.active === 1 && r.private === 0,
      );
      if (!expected) continue;
      const result = await memory.search({ query, mode: "mixed" });
      if (result.sources[0]?.id === expected.id) matches++;
    }
    const expected = examples.filter(([external]) =>
      messages.some(
        (r) => r.external_id === external && r.active === 1 && r.private === 0,
      ),
    ).length;
    assert.equal(matches, expected);
    console.log(
      JSON.stringify({
        created: manifest.created,
        records: recovered.length,
        tombstones: removed.length,
        retrievalMatches: matches,
        retrievalCases: expected,
        restoreMs: Math.round(performance.now() - clock),
        destination: destination ?? null,
      }),
    );
  } finally {
    target.db.close();
    ledger.db.close();
  }
}
run()
  .catch(() => {
    console.error(
      "Staging backup step failed. Check command, authorization, archive key and limits.",
    );
    process.exitCode = 1;
  })
  .finally(() => key.fill(0));
