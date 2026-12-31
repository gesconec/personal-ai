import { z } from "zod";
import { answerText, chatHtml, googleSuggestions } from "./chat-format.js";
import { life } from "./life.js";
import { Failure, type Memory } from "./memory.js";

export interface TelegramConfig {
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_OWNER_ID?: string;
  TELEGRAM_BOT_TOKEN?: string;
  AI?: {
    run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
  };
}

const telegramId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const telegramUpdate = z.object({
  update_id: z.number().int().nonnegative(),
  message: z.object({
    message_id: telegramId,
    from: z.object({ id: telegramId, is_bot: z.literal(false) }),
    chat: z.object({ id: telegramId, type: z.literal("private") }),
    text: z.string().trim().optional(),
    voice: z
      .object({
        file_id: z.string(),
        duration: z.number().nonnegative(),
        file_size: z.number().nonnegative().optional(),
      })
      .optional(),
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

const VOICE_MAX_SECONDS = 300;
const VOICE_MAX_BYTES = 4 * 1024 * 1024;

async function transcribeVoice(
  config: TelegramConfig,
  voice: { file_id: string },
): Promise<string | null> {
  const token = config.TELEGRAM_BOT_TOKEN;
  const ai = config.AI;
  if (!token || !ai) return null;
  try {
    const info = await fetch(
      "https://api.telegram.org/bot" +
        token +
        "/getFile?file_id=" +
        encodeURIComponent(voice.file_id),
      { redirect: "manual", signal: AbortSignal.timeout(10000) },
    );
    const meta = z
      .object({
        ok: z.literal(true),
        result: z.object({ file_path: z.string() }),
      })
      .safeParse(await info.json());
    if (!meta.success) return null;
    const file = await fetch(
      "https://api.telegram.org/file/bot" +
        token +
        "/" +
        meta.data.result.file_path,
      { redirect: "manual", signal: AbortSignal.timeout(20000) },
    );
    if (!file.ok) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length || bytes.length > VOICE_MAX_BYTES) return null;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192)
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    const result = z.object({ text: z.string() }).safeParse(
      await ai.run("@cf/openai/whisper-large-v3-turbo", {
        audio: btoa(chunks.join("")),
        condition_on_previous_text: false,
        vad_filter: true,
      }),
    );
    return result.success ? result.data.text.trim() || null : null;
  } catch {
    return null;
  }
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
  const { chat, from, message_id } = message;
  if (String(from.id) !== owner || String(chat.id) !== owner) return ack();
  const [thread, originalKey] = await Promise.all([
    stableId("life.telegram.thread." + owner),
    stableId("life.telegram.message." + owner + "." + message_id),
  ]);
  let key = originalKey;
  let retry = false;

  const send = (answer: string, markdown = false, suggestions?: unknown) => {
    const buttons = googleSuggestions(suggestions).map(({ title, url }) => [
      { text: "🔎 " + title, url },
    ]);
    const bounded = answer.slice(0, 4095).replace(/[\uD800-\uDBFF]$/u, "");
    let formatted: string | undefined;
    if (markdown) {
      try {
        const html = chatHtml(answer);
        const visible = html
          .replace(/<[^>]*>/gu, "")
          .replace(/&(?:amp|lt|gt|quot|#39);/gu, "x");
        formatted = visible.length <= 4096 ? html : chatHtml(bounded);
      } catch {
        // Never fall back to raw Markdown or long redirect URLs.
        formatted = undefined;
      }
    }
    return Response.json(
      {
        method: "sendMessage",
        chat_id: chat.id,
        text:
          formatted ||
          (markdown ? answerText(bounded).replace(/\*\*|__/gu, "") : bounded),
        ...(formatted ? { parse_mode: "HTML" } : {}),
        ...(buttons.length
          ? { reply_markup: { inline_keyboard: buttons } }
          : {}),
        link_preview_options: { is_disabled: true },
        reply_parameters: { message_id, allow_sending_without_reply: true },
      },
      { headers },
    );
  };

  let text = message.text ?? "";
  let voice = false;
  if (!text && message.voice) {
    if (!config.TELEGRAM_BOT_TOKEN || !config.AI)
      return send("⚠️ Голосовые пока не настроены. Напиши текстом.");
    if (message.voice.duration > VOICE_MAX_SECONDS)
      return send("⚠️ Голосовое слишком длинное — до 5 минут.");
    if ((message.voice.file_size ?? 0) > VOICE_MAX_BYTES)
      return send("⚠️ Голосовое слишком большое.");
    const [prior] = await memory.rows(
      "SELECT body FROM messages WHERE external_id=?",
      "chat." + key,
    );
    const transcribed = prior
      ? String(prior.body)
      : await transcribeVoice(config, message.voice);
    if (!transcribed)
      return send(
        "🎤 Не удалось распознать голосовое. Попробуй ещё раз или напиши текстом.",
      );
    text = transcribed;
    voice = true;
  }
  if (!text) return ack();

  if (/^\/app(?:@\w+)?(?:\s|$)/i.test(text)) {
    const url = new URL(req.url).origin + "/";
    return Response.json(
      {
        method: "sendMessage",
        chat_id: chat.id,
        text: "📱 Открой Life OS как мини-приложение:",
        reply_markup: {
          inline_keyboard: [[{ text: "📱 Открыть Life OS", web_app: { url } }]],
        },
        reply_parameters: { message_id, allow_sending_without_reply: true },
      },
      { headers },
    );
  }
  if (/^\/(?:start|help)(?:@\w+)?(?:\s|$)/i.test(text))
    return send(
      "👋 Привет! Это ассистент Life OS. Диалог появится в разделе «Диалоги» на сайте.\n📱 /app открывает приложение. /retry повторяет последний ответ после сбоя.",
    );
  if (/^\/retry(?:@\w+)?(?:\s|$)/i.test(text)) {
    const [failed] = await memory.rows(
      "SELECT p.body,json_extract(m.meta,'$.requestKey') AS key FROM messages m JOIN messages p ON p.id=json_extract(m.meta,'$.parent') WHERE m.active=1 AND p.active=1 AND json_extract(m.meta,'$.thread')=? AND json_extract(m.meta,'$.kind')='assistant' AND json_extract(m.meta,'$.retryable')=1 ORDER BY m.rowid DESC LIMIT 1",
      thread,
    );
    if (!failed) return send("Нет ответа, ожидающего повторной попытки.");
    text = String(failed.body);
    key = String(failed.key);
    retry = true;
  }
  if (text.length > 1000)
    return send("⚠️ Отправь сообщение длиной до 1000 символов.");

  memory.web = true;
  try {
    const reply = (await life(
      memory,
      "talk",
      { thread, key, query: text, ...(retry ? { retry } : {}) },
      memory.ai.respond,
    )) as { id: string };
    const [saved] = await memory.rows(
      "UPDATE messages SET meta=json_set(meta,'$.telegramDelivered',1) WHERE id=? AND active=1 AND json_extract(meta,'$.kind')='assistant' AND json_extract(meta,'$.telegramDelivered') IS NULL RETURNING body,meta",
      reply.id,
    );
    if (!saved) return ack();
    const meta = JSON.parse(String(saved.meta));
    const answer = meta.showLinks
      ? String(saved.body)
      : answerText(String(saved.body)) || "⚠️ Не удалось составить ответ.";
    const prefix = Array.from(text).slice(0, 260).join("");
    return send(
      voice
        ? "🎤 Распознал: «" +
            prefix +
            (prefix.length < text.length ? "…" : "") +
            "»\n\n" +
            answer
        : answer,
      true,
      meta.suggestions,
    );
  } catch (error) {
    if (error instanceof Failure && error.code === 422)
      return send(
        "⚠️ Похоже, в сообщении есть секрет. Убери его и отправь текст снова.",
      );
    throw error;
  }
}
