import { z } from "zod";
import { DependencyError, dependency } from "./assistant-runtime.js";
import { Failure, type Memory } from "./memory.js";
import {
  defaultModels,
  InvalidModelReply,
  modelJSON,
  modelProvider,
  type ModelConnection,
  type ModelProvider,
} from "./model-provider.js";

export interface ModelEnvironment {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  MODEL_SETTINGS_SECRET?: string;
}

const modelName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\w.-]+$/u);
const profilesSchema = z.partialRecord(
  modelProvider,
  z.object({ model: modelName, sealed: z.string().min(1).max(1024) }),
);
const credential = z
  .string()
  .trim()
  .min(8)
  .max(512)
  .regex(/^[!-~]+$/u);
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({
    action: z.literal("connect"),
    provider: modelProvider,
    model: modelName.optional(),
    key: credential.optional(),
  }),
  z.strictObject({ action: z.literal("default") }),
  z.strictObject({ action: z.literal("forget"), provider: modelProvider }),
]);

function serverModel(env: ModelEnvironment): ModelConnection | undefined {
  if (env.DEEPSEEK_API_KEY && env.DEEPSEEK_MODEL)
    return {
      provider: "deepseek",
      model: env.DEEPSEEK_MODEL,
      key: env.DEEPSEEK_API_KEY,
      server: true,
    };
}

async function readSettings(m: Memory) {
  const [row] = await m.rows(
    "SELECT active,profiles,version FROM assistant_model_settings WHERE id=1",
  );
  if (!row) throw new Failure(503);
  return {
    active: modelProvider.nullable().parse(row.active),
    profiles: profilesSchema.parse(JSON.parse(String(row.profiles))),
    version: String(row.version),
  };
}

type State = Awaited<ReturnType<typeof readSettings>>;

const canSeal = (env: ModelEnvironment) =>
  /^[a-f\d]{64}$/iu.test(env.MODEL_SETTINGS_SECRET ?? "");
const encoder = new TextEncoder();
const context = (provider: ModelProvider, model: string) =>
  encoder.encode("life-os-model-key:v1:" + provider + ":" + model);

async function wrappingKey(env: ModelEnvironment) {
  if (!canSeal(env)) throw new Failure(503);
  const bytes = Uint8Array.from(
    env.MODEL_SETTINGS_SECRET!.match(/../g)!,
    (hex) => parseInt(hex, 16),
  );
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

async function seal(
  env: ModelEnvironment,
  provider: ModelProvider,
  model: string,
  key: string,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: context(provider, model) },
    await wrappingKey(env),
    encoder.encode(key),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(cipher)));
}

async function unseal(
  env: ModelEnvironment,
  provider: ModelProvider,
  profile: { model: string; sealed: string },
) {
  const bytes = Uint8Array.from(atob(profile.sealed), (letter) =>
    letter.charCodeAt(0),
  );
  const key = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.subarray(0, 12),
      additionalData: context(provider, profile.model),
    },
    await wrappingKey(env),
    bytes.subarray(12),
  );
  return credential.parse(new TextDecoder().decode(key));
}

export async function activeModel(
  m: Memory,
  env: ModelEnvironment,
): Promise<ModelConnection | undefined> {
  const { active, profiles } = await readSettings(m);
  if (!active) return serverModel(env);
  const profile = profiles[active];
  if (!profile) throw new Failure(503);
  return {
    provider: active,
    model: profile.model,
    key: await unseal(env, active, profile),
  };
}

function modelStatus(state: State, env: ModelEnvironment) {
  const server = serverModel(env);
  const profile = state.active ? state.profiles[state.active] : undefined;
  return {
    available: canSeal(env),
    server: server ? { provider: server.provider, model: server.model } : null,
    active:
      state.active && profile
        ? { provider: state.active, model: profile.model, source: "saved" }
        : server && !state.active
          ? { provider: server.provider, model: server.model, source: "server" }
          : null,
    providers: modelProvider.options.map((provider) => ({
      provider,
      preferredModel:
        provider === "deepseek"
          ? (server?.model ?? defaultModels.deepseek)
          : defaultModels[provider],
      savedModel: state.profiles[provider]?.model ?? null,
    })),
  };
}

function probeError(error: unknown) {
  if (error instanceof InvalidModelReply) return "reply";
  if (error instanceof DependencyError) {
    if (error.status === 401 || error.status === 403) return "access";
    if (error.status === 400 || error.status === 404) return "model";
    if (error.status === 402 || error.status === 429) return "quota";
  }
  return "unavailable";
}

export async function manageModel(
  m: Memory,
  env: ModelEnvironment,
  input: unknown,
) {
  const request = command.parse(input);
  const current = await readSettings(m);
  const status = modelStatus(current, env);
  if (request.action === "status") return status;
  if (!status.available && request.action !== "default")
    return { ...status, error: "storage" };

  if (request.action === "default") {
    if (!status.server) return { ...status, error: "server" };
    current.active = null;
  } else if (request.action === "forget") {
    if (current.active === request.provider)
      return { ...status, error: "active" };
    delete current.profiles[request.provider];
  } else {
    const { provider } = request;
    const saved = current.profiles[provider];
    const model =
      request.model ??
      saved?.model ??
      status.providers.find((item) => item.provider === provider)!
        .preferredModel;
    let key = request.key;
    if (!key && saved) {
      try {
        key = await unseal(env, provider, saved);
      } catch {
        return { ...status, error: "storage" };
      }
    }
    if (!key) return { ...status, error: "key" };
    try {
      const result = await dependency(
        "model_connection",
        (signal) =>
          modelJSON(
            { provider, model, key },
            'Return exactly the JSON object {"ok":true}.',
            { check: true },
            signal,
            512,
          ),
        8500,
        false,
      );
      if (!z.object({ ok: z.literal(true) }).safeParse(result).success)
        return { ...status, error: "reply" };
    } catch (error) {
      return { ...status, error: probeError(error) };
    }
    current.profiles[provider] = {
      model,
      sealed: await seal(env, provider, model, key),
    };
    current.active = provider;
  }
  const changed = await m.rows(
    "UPDATE assistant_model_settings SET active=?, profiles=?, version=? WHERE id=1 AND version=? RETURNING id",
    current.active,
    JSON.stringify(current.profiles),
    crypto.randomUUID(),
    current.version,
  );
  if (!changed.length)
    return { ...modelStatus(await readSettings(m), env), error: "changed" };
  return modelStatus(current, env);
}
