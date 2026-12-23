import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Provider } from "./memory.js";
const root = resolve("data/models");
const model = "Xenova/multilingual-e5-small";
export function localModel(): Provider {
  if (!existsSync(resolve(root, model, "onnx/model_quantized.onnx"))) return {};
  async function load() {
    const { env, pipeline } = await import("@huggingface/transformers");
    env.allowRemoteModels = false;
    env.localModelPath = root + "/";
    return pipeline("feature-extraction", model, {
      dtype: "q8",
      local_files_only: true,
      session_options: { intraOpNumThreads: 3 },
    });
  }
  let pending: ReturnType<typeof load> | undefined;
  async function classifier() {
    const { env, AutoTokenizer, AutoModelForSequenceClassification } =
      await import("@huggingface/transformers");
    env.allowRemoteModels = false;
    env.localModelPath = root + "/";
    const tokenizer = await AutoTokenizer.from_pretrained("rerank", {
      local_files_only: true,
    });
    const model = await AutoModelForSequenceClassification.from_pretrained(
      "rerank",
      {
        local_files_only: true,
        dtype: "q8",
        session_options: { intraOpNumThreads: 3 },
      },
    );
    return { tokenizer, model };
  }
  let loaded: ReturnType<typeof classifier> | undefined;
  return {
    rerank: existsSync(resolve(root, "rerank/onnx/model_quantized.onnx"))
      ? async (query, items) => {
          const { tokenizer, model } = await (loaded ??= classifier());
          const input = tokenizer(
            items.map(() => query),
            {
              text_pair: items,
              truncation: true,
              padding: true,
              max_length: 512,
            },
          );
          const { logits } = await model(input);
          return Array.from(logits.data as Float32Array);
        }
      : undefined,
    profile: "e5-small-761b726-q8-v1",
    embed: async (text, kind = "passage") => {
      const encoder = await (pending ??= load());
      const result = await encoder(kind + ": " + text, {
        pooling: "mean",
        normalize: true,
      });
      if (result.data.length !== 384) throw Error("invalid dimensions");
      return Array.from(result.data as Float32Array);
    },
  };
}
