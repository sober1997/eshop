import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';

// Turns text into vectors whose cosine similarity reflects meaning. The
// search code depends only on this interface; the provider is chosen by
// configuration (EMBEDDINGS_PROVIDER).
export type EmbeddingProvider = {
  // Recorded with each product embedding: vectors from different models
  // cannot be compared.
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
};

// Runs all-MiniLM-L6-v2 in-process with transformers.js (ONNX): free, no
// API key, no network after the model is downloaded once (~23 MB, cached
// in EMBEDDINGS_CACHE_DIR). Loaded on first use.
export const localEmbeddings = ({
  model = 'Xenova/all-MiniLM-L6-v2',
  cacheDir,
}: { model?: string; cacheDir?: string } = {}): EmbeddingProvider => {
  type Extractor = (
    texts: string[],
    options: { pooling: 'mean'; normalize: boolean }
  ) => Promise<{ tolist(): number[][] }>;
  let extractor: Promise<Extractor> | undefined;
  const load = async () => {
    const transformers = await import('@huggingface/transformers');
    if (cacheDir) transformers.env.cacheDir = cacheDir;
    return (await transformers.pipeline('feature-extraction', model, {
      dtype: 'q8',
    })) as unknown as Extractor;
  };
  return {
    model,
    dimensions: 384,
    async embed(texts) {
      extractor ??= load().catch((error) => {
        extractor = undefined; // retry the download next time
        throw error;
      });
      const output = await (await extractor)(texts, {
        pooling: 'mean',
        normalize: true,
      });
      return output.tolist();
    },
  };
};

// Any OpenAI-compatible embeddings API: OpenAI itself, or a local server
// such as Ollama. `dimensions` must match the vector index (384); OpenAI's
// text-embedding-3 models can shorten their output to it.
export const openAiCompatibleEmbeddings = ({
  baseUrl,
  apiKey,
  model,
  dimensions = 384,
  timeoutMs = 5_000,
}: {
  baseUrl: string;
  apiKey?: string;
  model: string;
  dimensions?: number;
  timeoutMs?: number;
}): EmbeddingProvider => ({
  model,
  dimensions,
  async embed(texts) {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
      },
      body: JSON.stringify({ model, input: texts, dimensions }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`embeddings API answered ${res.status}`);
    }
    const body = (await res.json()) as { data: { embedding: number[] }[] };
    return body.data.map((d) => d.embedding);
  },
});

// Deterministic stand-in for tests: a hashed bag of words, normalized. Texts
// sharing words are similar, which is enough to test ranking and filtering
// without a model.
export const hashEmbeddings = (dimensions = 384): EmbeddingProvider => ({
  model: `hash-${dimensions}`,
  dimensions,
  async embed(texts) {
    return texts.map((text) => {
      const v = new Array<number>(dimensions).fill(0);
      for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        const h = createHash('sha256').update(word).digest();
        v[h.readUInt32BE(0) % dimensions] += 1;
      }
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => x / norm);
    });
  },
});

// Caches query embeddings in Redis: the same search typed again (or by
// someone else) skips the model. Keyed by model and text hash; a Redis
// failure only means a cache miss.
export const cachedEmbeddings = (
  provider: EmbeddingProvider,
  redis: Pick<Redis, 'getBuffer' | 'set'>,
  ttlSeconds = 7 * 24 * 60 * 60
): EmbeddingProvider => {
  const keyOf = (text: string) =>
    `emb:${provider.model}:${createHash('sha256').update(text).digest('hex')}`;
  const read = async (text: string) => {
    const raw = await redis.getBuffer(keyOf(text)).catch(() => null);
    return raw ? Array.from(new Float32Array(new Uint8Array(raw).buffer)) : null;
  };
  return {
    model: provider.model,
    dimensions: provider.dimensions,
    async embed(texts) {
      const cached = await Promise.all(texts.map(read));
      const missing = texts.filter((_, i) => !cached[i]);
      const fresh = missing.length ? await provider.embed(missing) : [];
      let next = 0;
      return Promise.all(
        texts.map(async (text, i) => {
          if (cached[i]) return cached[i] as number[];
          const vector = fresh[next++];
          await redis
            .set(
              keyOf(text),
              Buffer.from(new Float32Array(vector).buffer),
              'EX',
              ttlSeconds
            )
            .catch(() => undefined);
          return vector;
        })
      );
    },
  };
};
