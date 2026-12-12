// Real playground embeddings: one owner-configured, local OpenAI-style encoder.
// Never a silent Mock fallback, a tenant credential, or a URL derived from visitor input.
import { createHash } from 'node:crypto';
export const MODEL = 'nomic-embed-text-v1.5';
const HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'host.docker.internal', 'encoder']);
export class EncoderError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function encoderConfig(env = process.env) {
  const raw = env.IPB_INTENT_ENCODER_URL || '';
  if (!raw) return { configured: false, reason: 'Real scoring needs IPB_INTENT_ENCODER_URL: the bundled encoder, loopback, or host.docker.internal base URL.' };
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (u.protocol !== 'http:' || !HOSTS.has(host) || (host === 'encoder' && u.port !== '8080') || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
      return { configured: false, reason: 'IPB_INTENT_ENCODER_URL must be http://encoder:8080, a loopback base URL, or host.docker.internal.' };
    }
    return { configured: true, host, origin: u.origin, endpoint: `${u.origin}/v1/embeddings`, reason: null };
  } catch {
    return { configured: false, reason: 'IPB_INTENT_ENCODER_URL must be a valid bundled or local encoder base URL.' };
  }
}
export function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length || a.some((n) => !Number.isFinite(n)) || b.some((n) => !Number.isFinite(n))) return 0;
  let dot = 0; let aa = 0; let bb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
  return aa && bb ? dot / (Math.sqrt(aa) * Math.sqrt(bb)) : 0;
}
export function createEncoder({ env = process.env, fetchFn = fetch } = {}) {
  const cfg = encoderConfig(env);
  let cached = { model: null, vectors: new Map() };
  const updateInFlights = new Map();
  const definitionKey = (intent) => createHash('sha256').update(JSON.stringify([intent.name, intent.exemplars])).digest('hex');
  vectorScores.embed = embed;
  return vectorScores;

  async function embed(input, { onExchange = null } = {}) {
    if (!cfg.configured) throw new EncoderError('encoder_not_configured', cfg.reason);
    // Keeping each request small bounds llama.cpp's batch work. The complete
    // result is returned only after every batch has passed the same validation.
    const vectors = [];
    let model;
    let dimension;
    for (let start = 0; start < input.length; start += 32) {
      const batch = input.slice(start, start + 32);
      const signal = AbortSignal.timeout(5000);
      let response;
      let body;
      try {
        response = await fetchFn(cfg.endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: batch, model: MODEL }), redirect: 'error', signal });
        if (onExchange) {
          let payload = null;
          try { payload = await response.clone().json(); } catch { /* the original stream reports malformed JSON itself */ }
          await onExchange({ method: 'POST', url: cfg.endpoint, inputCount: batch.length, model: MODEL, status: response.status, responseModel: payload?.model || null });
        }
        if (!response.ok) throw new EncoderError('encoder_unavailable', 'The local encoder returned an error. No Mock scores were substituted.');
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 50 * 1024 * 1024) {
            await reader.cancel();
            throw new EncoderError('encoder_malformed', 'The local encoder response exceeds the 50 MB limit. No Mock scores were substituted.');
          }
          chunks.push(value);
        }
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (e) {
        if (e instanceof EncoderError) throw e;
        if (signal.timedOut || e.name === 'TimeoutError') throw new EncoderError('encoder_timeout', 'The local encoder did not answer within 5 seconds. No Mock scores were substituted.');
        if (response) throw new EncoderError('encoder_malformed', 'The local encoder returned malformed JSON. No Mock scores were substituted.');
        throw new EncoderError('encoder_unreachable', 'The local encoder is unreachable. No Mock scores were substituted.');
      }
      if (!body || typeof body.model !== 'string' || !Array.isArray(body.data) || body.data.length !== batch.length || body.data.some((row) => !Array.isArray(row?.embedding) || !row.embedding.length || row.embedding.some((v) => typeof v !== 'number' || !Number.isFinite(v)))) {
        throw new EncoderError('encoder_malformed', 'The local encoder response has no usable embedding for every input. No Mock scores were substituted.');
      }
      if (model && body.model !== model) throw new EncoderError('encoder_malformed', 'The encoder changed its model between requests. No Mock scores were substituted.');
      dimension ??= body.data[0].embedding.length;
      if (body.data.some((row) => row.embedding.length !== dimension)) throw new EncoderError('encoder_malformed', 'The encoder changed its embedding dimension between requests. No Mock scores were substituted.');
      model = body.model;
      vectors.push(...body.data.map((row) => row.embedding));
    }
    return { model, vectors };
  }
  async function prepare(intents, observer, retry = false) {
    if (intents.length > 1000) throw new EncoderError('too_many_definitions', 'Real scoring accepts at most 1000 effective definitions. No Mock scores were substituted.');
    // A warm-up publishes an entirely new snapshot. Each catalogue cohort owns
    // its request, so its HTTP audit is the run that actually performed that call.
    const cohort = JSON.stringify(intents.map((intent) => [intent.name, intent.exemplars]));
    const pending = updateInFlights.get(cohort);
    if (pending) {
      try { await pending; } catch { /* the new run can retry its own missing vectors */ }
    }
    const active = cached;
    const keys = intents.map(definitionKey);
    const missing = intents.filter((_intent, index) => !active.vectors.has(keys[index]));
    let prepared = active;
    if (missing.length) {
      const inputs = missing.flatMap((intent) => intent.exemplars);
      if (!inputs.length) throw new EncoderError('encoder_malformed', 'An intent has no exemplars to embed. No Mock scores were substituted.');
      const update = embed(inputs, { onExchange: observer }).then((out) => {
        if (active.model && out.model !== active.model) throw new EncoderError('encoder_malformed', 'The encoder changed its model between requests. No Mock scores were substituted.');
        const vectors = new Map(active.vectors);
        let at = 0;
        for (const intent of missing) {
          while (vectors.size >= 1000) vectors.delete(vectors.keys().next().value);
          vectors.set(definitionKey(intent), out.vectors.slice(at, at + intent.exemplars.length));
          at += intent.exemplars.length;
        }
        // Commit only one complete, subsequently immutable snapshot.
        cached = { model: out.model, vectors };
        return cached;
      }).finally(() => { updateInFlights.delete(cohort); });
      updateInFlights.set(cohort, update);
      prepared = await update;
    }
    // Another run may evict needed vectors, even from this run's full-size snapshot.
    // Re-fetch once; two maximal disjoint runs cannot both persist simultaneously.
    if (keys.some((key) => !prepared.vectors.has(key))) {
      if (retry) throw new EncoderError('encoder_malformed', 'The encoder did not retain every definition required by this run. No Mock scores were substituted.');
      return prepare(intents, observer, true);
    }
    return prepared;
  }
  async function vectorScores(text, intents, { onExchange: observer = null } = {}) {
      const prepared = await prepare(intents, observer);
      const keys = intents.map(definitionKey);
      const current = await embed([text], { onExchange: observer });
      if (current.model !== prepared.model) throw new EncoderError('encoder_malformed', 'The encoder changed its model between requests. No Mock scores were substituted.');
      const cachedVectors = keys.flatMap((key) => prepared.vectors.get(key));
      if (cachedVectors.some((vector) => vector.length !== current.vectors[0].length)) throw new EncoderError('encoder_malformed', 'The encoder changed its embedding dimension between cached exemplars and the request. No Mock scores were substituted.');
      return { model: current.model, scores: Object.fromEntries(intents.map((intent, index) => [intent.name, Math.max(0, ...prepared.vectors.get(keys[index]).map((v) => cosine(current.vectors[0], v)))])) };
  }
}
