import { z } from "zod";
import { life } from "./life.js";
import { Failure, type Memory } from "./memory.js";

export interface TelegramConfig {
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_OWNER_ID?: string;
}

const telegramId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const telegramUpdate = z.object({
  update_id: z.number().int().nonnegative(),
  message: z.object({
    message_id: telegramId,
    from: z.object({ id: telegramId, is_bot: z.literal(false) }),
    chat: z.object({ id: telegramId, type: z.literal("private") }),
    text: z.string().trim(),
  }),
});
const headers = { "Cache-Control": "no-store" };

async function matchesSecret(expected: string, actual: string) {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all(
    [expected, actual].map((value) =>
      crypto.subtle
        .digest("SHA-256", encoder.encode(value))
        .then((buffer) => new Uint8Array(buffer)),
    ),
  );
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function stableId(value: string) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
  );
  digest[6] = (digest[6] & 15) | 128;
  digest[8] = (digest[8] & 63) | 128;
  const hex = Array.from(digest.slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export async function telegram(
  req: Request,
  config: TelegramConfig,
  memory: Memory,
  read: (req: Request) => Promise<unknown>,
) {
  const { TELEGRAM_WEBHOOK_SECRET: secret, TELEGRAM_OWNER_ID: owner } = config;
  if (
    req.method !== "POST" ||
    !secret ||
    secret.length < 32 ||
    !owner?.match(/^\d+$/)
  )
    return new Response(null, { status: 404, headers });
  const signature = req.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (
    !signature ||
    signature.length > 256 ||
    !(await matchesSecret(secret, signature))
  )
    return new Response(null, { status: 401, headers });

  const update = telegramUpdate.safeParse(await read(req));
  const ack = () => Response.json({ ok: true }, { headers });
  if (!update.success) return ack();
  const { message } = update.data;
  const { chat, from, text, message_id } = message;
  if (String(from.id) !== owner || String(chat.id) !== owner || !text)
    return ack();

  const send = (answer: string) =>
    Response.json(
      {
        method: "sendMessage",
        chat_id: chat.id,
        text: answer,
        link_preview_options: { is_disabled: true },
        reply_parameters: { message_id, allow_sending_without_reply: true },
      },
      { headers },
    );
  if (/^\/(?:start|help)(?:@\w+)?(?:\s|$)/i.test(text))
    return send(
      "Привет! Это ассистент Life OS. Напиши вопрос или то, что нужно запомнить. Наш диалог появится в разделе «Диалоги» на сайте.",
    );
  if (text.length > 1000)
    return send("Отправь сообщение длиной до 1000 символов.");

  const [thread, key] = await Promise.all([
    stableId("life.telegram.thread." + owner),
    stableId("life.telegram.message." + owner + "." + message_id),
  ]);
  memory.web = true;
  try {
    const reply = (await life(
      memory,
      "talk",
      { thread, key, query: text },
      memory.ai.respond,
    )) as { id: string };
    const [saved] = await memory.rows(
      "UPDATE messages SET meta=json_set(meta,'$.telegramDelivered',1) WHERE id=? AND active=1 AND json_extract(meta,'$.kind')='assistant' AND json_extract(meta,'$.telegramDelivered') IS NULL RETURNING body",
      reply.id,
    );
    return saved ? send(String(saved.body)) : ack();
  } catch (error) {
    if (error instanceof Failure && error.code === 422)
      return send(
        "Похоже, в сообщении есть секрет. Убери его и отправь текст снова.",
      );
    throw error;
  }
}
