import { Memory, Failure } from "./memory.js";
import { z } from "zod";
const cookie = "__Host-life";
const sessionTtl = 7 * 86400;
function random(size: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(size)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
async function hash(value: string) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
function checkOrigin(req: Request) {
  if (
    req.headers.get("origin") !== new URL(req.url).origin ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    throw new Failure(403);
}
function reply(value: unknown, token = "", ttl = 0) {
  return Response.json(value, {
    headers: {
      "Cache-Control": "no-store",
      "Set-Cookie":
        cookie +
        "=" +
        token +
        "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" +
        ttl,
    },
  });
}
async function startSession(m: Memory) {
  const token = random(32);
  const now = m.now();
  await m.store.batch([
    ["DELETE FROM web_auth WHERE expires<=?", now],
    [
      "INSERT INTO web_auth VALUES('local',?,'session',?)",
      await hash(token),
      now + sessionTtl * 1000,
    ],
  ]);
  return reply({ ok: true }, token, sessionTtl);
}
export async function issueCode(m: Memory) {
  const code = random(10);
  await m.store.batch([
    ["DELETE FROM web_auth WHERE expires<=? OR kind='code'", m.now()],
    [
      "INSERT INTO web_auth VALUES('local',?,'code',?)",
      await hash(code),
      m.now() + 300000,
    ],
  ]);
  return Response.json({ code }, { headers: { "Cache-Control": "no-store" } });
}
export async function login(m: Memory, req: Request, input: unknown) {
  checkOrigin(req);
  const { code } = z
    .strictObject({
      code: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-f0-9]{20}$/),
    })
    .parse(input);
  const session = random(32);
  const [row] = await m.rows(
    "UPDATE web_auth SET digest=?,kind='session',expires=? WHERE digest=? AND kind='code' AND expires>? RETURNING owner_id",
    await hash(session),
    m.now() + sessionTtl * 1000,
    await hash(code),
    m.now(),
  );
  if (!row) throw new Failure(401);
  return reply({ ok: true }, session, sessionTtl);
}

export async function passwordLogin(
  m: Memory,
  req: Request,
  input: unknown,
  verifier?: string,
) {
  checkOrigin(req);
  const { password } = z
    .strictObject({
      password: z.string().min(1).max(128),
    })
    .parse(input);
  const stored = /^v1:([a-f0-9]{32}):([a-f0-9]{64})$/u.exec(verifier ?? "");
  if (!stored) throw new Failure(503);
  const now = m.now();
  const [slot] = await m.rows(
    "INSERT INTO password_login_window VALUES(1,?,1) " +
      "ON CONFLICT(id) DO UPDATE SET " +
      "started=CASE WHEN started<=? THEN excluded.started ELSE started END," +
      "attempts=CASE WHEN started<=? THEN 1 ELSE attempts+1 END " +
      "WHERE started<=? OR attempts<8 RETURNING id",
    now,
    now - 60000,
    now - 60000,
    now - 60000,
  );
  if (!slot) throw new Failure(429);
  const bytes = (hex: string) =>
    Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const computed = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        iterations: 100000,
        salt: bytes(stored[1]),
      },
      key,
      256,
    ),
  );
  const expected = bytes(stored[2]);
  let difference = 0;
  for (let i = 0; i < expected.length; i++)
    difference |= computed[i] ^ expected[i];
  if (difference) throw new Failure(401);
  return startSession(m);
}
export async function session(m: Memory, req: Request, logout: boolean) {
  const token = req.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)__Host-life=([0-9a-f]{64})(?:;|$)/)?.[1];
  if (!token) throw new Failure(401);
  if (req.method !== "GET") checkOrigin(req);
  const digest = await hash(token);
  if (logout) {
    await m.rows("DELETE FROM web_auth WHERE digest=?", digest);
    return reply({ ok: true });
  }
  const [valid] = await m.rows(
    "SELECT owner_id FROM web_auth WHERE digest=? AND kind='session' AND expires>?",
    digest,
    m.now(),
  );
  if (!valid) throw new Failure(401);
}

// Telegram Mini App auto-login: validate initData signature, then issue a session.
export async function telegramLogin(
  m: Memory,
  input: unknown,
  botToken?: string,
  ownerId?: string,
) {
  if (!botToken || !ownerId) throw new Failure(401);
  const { initData } = z
    .strictObject({ initData: z.string().trim().min(1).max(4096) })
    .parse(input);
  const params = new URLSearchParams(initData);
  const providedHash = params.get("hash");
  if (!providedHash || !/^[0-9a-f]{64}$/.test(providedHash))
    throw new Failure(401);
  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => k + "=" + v)
    .join("\n");
  const enc = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    enc.encode("WebAppData"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const secret = await crypto.subtle.sign(
    "HMAC",
    hmacKey,
    enc.encode(botToken),
  );
  const signKey = await crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    signKey,
    enc.encode(dataCheckString),
  );
  const computed = Array.from(new Uint8Array(sig), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (computed !== providedHash) throw new Failure(401);
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Math.abs(Date.now() / 1000 - authDate) > 86400)
    throw new Failure(401);
  let user: { id?: unknown };
  try {
    user = JSON.parse(params.get("user") ?? "{}");
  } catch {
    throw new Failure(401);
  }
  if (String(user.id) !== ownerId) throw new Failure(401);
  return startSession(m);
}
