import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { Local } from "./local.js";
import { Memory, type Row, type Provider, words } from "./memory.js";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export async function backup(db: Local, key: Buffer) {
  const [messages, tombstones] = await db.batch([
    [
      "SELECT m.*,i.image,CASE WHEN d.status='sent' THEN 1 END AS reminderSent FROM messages m LEFT JOIN card_images i USING(id) LEFT JOIN reminder_delivery d ON d.schedule=json_extract(m.meta,'$.reminderKey') ORDER BY m.rowid",
    ],
    ["SELECT * FROM tombstones"],
  ]);
  return encodeBackup(messages, tombstones, key);
}
export function encodeBackup(messages: Row[], tombstones: Row[], key: Buffer) {
  const tables = [messages, tombstones];
  const data = tables
    .flatMap((rows, i) => rows.map((row) => JSON.stringify([i, row])))
    .join("\n");
  const manifest = {
    version: 1,
    counts: tables.map((t) => t.length),
    sha256: hash(data),
    created: new Date().toISOString(),
  };
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, nonce);
  const bytes = Buffer.concat([
    cipher.update(JSON.stringify(manifest) + "\n" + data),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), bytes]);
}
export async function restore(
  target: Local,
  bytes: Buffer,
  key: Buffer,
  latest: Local,
  provider: Provider = {},
) {
  const { manifest, messages, tombstones } = decodeBackup(bytes, key);
  const m = new Memory(target, provider);
  if (
    (
      await m.rows(
        "SELECT id FROM messages UNION ALL SELECT id FROM tombstones LIMIT 1",
      )
    ).length
  )
    throw Error("not empty");
  const [current, inactive, delivered] = await latest.batch([
    ["SELECT * FROM tombstones"],
    ["SELECT id FROM messages WHERE active=0"],
    ["SELECT schedule FROM reminder_delivery WHERE status='sent'"],
  ]);
  const sentSchedules = new Set(delivered.map((row) => row.schedule));
  const superseded = new Set(inactive.map((r) => r.id));
  for (const r of [...current, ...tombstones])
    await m.rows(
      "INSERT OR IGNORE INTO tombstones VALUES('local',?,?)",
      r.id,
      r.external_id,
    );
  for (const r of messages) {
    await target.batch([
      [
        "INSERT INTO messages(owner_id,id,external_id,body,created,private,revision,active,meta) SELECT 'local',?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM tombstones WHERE id=? OR external_id=?)",
        r.id,
        r.external_id,
        r.body,
        r.created,
        r.private,
        r.revision,
        superseded.has(r.id) ? 0 : r.active,
        r.meta ?? "{}",
        r.id,
        r.external_id,
      ],
      [
        "INSERT INTO jobs(owner_id,id) SELECT owner_id,id FROM messages WHERE id=? AND private=0 AND active=1",
        r.id,
      ],
    ]);
    if (r.image)
      await m.rows(
        "INSERT INTO card_images(id,image) SELECT id,? FROM messages WHERE id=? AND active=1 AND private=1 AND json_extract(meta,'$.kind')='card'",
        r.image,
        r.id,
      );
    const schedule = JSON.parse(String(r.meta ?? "{}")).reminderKey;
    if (
      typeof schedule === "string" &&
      (r.reminderSent || sentSchedules.has(schedule))
    )
      await m.rows(
        "INSERT OR IGNORE INTO reminder_delivery(schedule,status,attempts,next_at,lease) VALUES(?,'sent',1,0,NULL)",
        schedule,
      );
  }
  for (const r of await m.rows(
    "SELECT id,body FROM messages WHERE private=0 AND active=1",
  ))
    await m.rows(
      "INSERT INTO terms SELECT 'local',value,? FROM json_each(?)",
      r.id,
      JSON.stringify(words(String(r.body))),
    );
  while (await m.work()) {}
  if (
    (await m.rows("SELECT id FROM jobs WHERE state!='done'")).length ||
    (await m.rows("PRAGMA foreign_key_check")).length
  )
    throw Error("rebuild failed");
  return manifest;
}
export function decodeBackup(bytes: Buffer, key: Buffer) {
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  const [header, ...lines] = Buffer.concat([
    cipher.update(bytes.subarray(28)),
    cipher.final(),
  ])
    .toString()
    .split("\n");
  const manifest = JSON.parse(header);
  const tables: Row[][] = [[], []];
  for (const line of lines.filter(Boolean)) {
    const [index, row] = JSON.parse(line);
    tables[index].push(row);
  }
  if (
    manifest.version !== 1 ||
    manifest.sha256 !== hash(lines.join("\n")) ||
    tables.some((t, i) => t.length !== manifest.counts[i])
  )
    throw Error("bad manifest");
  return {
    manifest,
    messages: tables[0].map((row): Row => ({
      meta: "{}",
      image: null,
      reminderSent: null,
      ...row,
    })),
    tombstones: tables[1],
  };
}
