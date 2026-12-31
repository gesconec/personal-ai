// Operational logs contain only fixed labels, durations, and numerical status.
export class DependencyError extends Error {
  constructor(public status: number) {
    super("dependency");
  }
}

export const publicFreshness =
  /(?:^|[^\p{L}])(?:последние новости|свежие новости|новости|погода|курс валют|курс\s+\p{L}+|текущая цена|кто сейчас (?:президент|премьер)|найди в (?:сети|интернете)|поищи в (?:сети|интернете)|проверь в интернете)(?!\p{L})|\b(?:latest news|weather forecast|exchange rate|current price|search the web|look up online)\b|(?:სიახლე|ამინდი|ვალუტის კურსი|ინტერნეტში მოძებნე)/iu;
export function personalWebText(query: string) {
  return /(?:^|[^\p{L}])(?:мо[йяёеихю]|моего|моей|моих|моим|моими|моему|моём|моем|меня|у нас|наш[аеиу]?|my|mine|our|ჩემი|ჩემს|ჩვენი)(?!\p{L})|\b[^\s@]+@[^\s@]+\.[^\s@]+\b|\+?\d[\d ()-]{7,}\d/iu.test(
    query,
  );
}

export function briefSocial(query: string) {
  return /^(?:привет|здравствуй(?:те)?|доброе утро|добрый день|добрый вечер|спасибо(?: большое)?|пока|hi|hey|hello|good morning|good afternoon|good evening|thank you|thanks|bye|გამარჯობა|მადლობა|ნახვამდის)[.!\s]*$/iu.test(
    query,
  );
}

export function diagnostic(
  stage: string,
  fields: Record<string, number | string | boolean>,
) {
  console.info(JSON.stringify({ component: "assistant", stage, ...fields }));
}

export function errorCode(error: unknown) {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
  )
    return error.status;
  return error instanceof DependencyError
    ? error.status
    : error instanceof Error && error.name === "TimeoutError"
      ? "timeout"
      : "unavailable";
}
export async function within<T>(operation: Promise<T>, ms: number) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new DOMException("deadline", "TimeoutError")),
          ms,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export async function dependency<T>(
  stage: string,
  operation: (signal: AbortSignal) => Promise<T>,
  timeout: number,
  retry = true,
) {
  const started = performance.now();
  for (let attempt = 1; ; attempt++) {
    try {
      const value = await operation(AbortSignal.timeout(timeout));
      diagnostic(stage, {
        ms: Math.round(performance.now() - started),
        attempt,
        ok: true,
      });
      return value;
    } catch (error) {
      const status = errorCode(error);
      const temporary =
        error instanceof TypeError ||
        status === "timeout" ||
        (typeof status === "number" &&
          (status === 408 || status === 429 || status >= 500));
      if (!retry || attempt >= 2 || !temporary) {
        diagnostic(stage, {
          ms: Math.round(performance.now() - started),
          attempt,
          ok: false,
          status,
        });
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
  }
}

export async function actionKey(key: string, kind: string, index: number) {
  const hash = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(key + ":" + kind + ":" + index),
    ),
  );
  hash[6] = (hash[6] & 15) | 128;
  hash[8] = (hash[8] & 63) | 128;
  const hex = Array.from(hash.slice(0, 16), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
