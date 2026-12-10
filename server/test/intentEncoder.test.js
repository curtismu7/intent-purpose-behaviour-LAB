import test from 'node:test';
import assert from 'node:assert/strict';
import { encoderConfig, cosine, createEncoder } from '../src/intentEncoder.js';

for (const url of [
  'http://encoder', 'http://encoder:8081', 'http://encoder:8080/path', 'http://encoder:8080?other=query',
  'http://user@encoder:8080', 'https://encoder:8080', 'http://foo.encoder:8080', 'http://encoder.invalid:8080',
]) test(`only the exact bundled encoder origin is accepted: ${url}`, () => {
  assert.equal(encoderConfig({ IPB_INTENT_ENCODER_URL: url }).configured, false);
});

for (const input of [
  {},
  { IPB_INTENT_ENCODER_URL: 'http://example.com' },
  { IPB_INTENT_ENCODER_URL: 'https://192.0.2.1/v1/embeddings' },
  { IPB_INTENT_ENCODER_URL: 'http://localhost:8771:bad' },
  { IPB_INTENT_ENCODER_URL: 'ftp://localhost:8771' },
  { IPB_INTENT_ENCODER_URL: 'http://localhost:8771/v1/embeddings?other=path' },
]) test('only a configured loopback encoder base URL is accepted', () => {
  const cfg = encoderConfig(input);
  assert.equal(cfg.configured, false);
  if (input.IPB_INTENT_ENCODER_URL) assert.match(cfg.reason, /IPB_INTENT_ENCODER_URL/);
});

for (const host of ['localhost', '127.0.0.1', '[::1]', 'host.docker.internal', 'encoder']) test(`encoder accepts ${host} only as a fixed local base`, () => {
  const cfg = encoderConfig({ IPB_INTENT_ENCODER_URL: `http://${host}:${host === 'encoder' ? '8080' : '8771'}` });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.endpoint, `http://${host}:${host === 'encoder' ? '8080' : '8771'}/v1/embeddings`);
});

test('cosine similarity is stable and does not invent a comparison for invalid vectors', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([], [1]), 0);
  assert.equal(cosine([0], [1]), 0);
});

test('encoder submission has a 5 second deadline and the model is nomic-embed-text-v1.5', async () => {
  let submitted;
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    submitted = init;
    assert.equal(init.signal.aborted, false);
    assert.equal(init.signal.reason, undefined);
    assert.equal(init.signal.constructor.name, 'AbortSignal');
    throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
  } });
  await assert.rejects(() => encoder.embed(['one']), (e) => e.code === 'encoder_timeout');
  assert.equal(submitted.body, JSON.stringify({ input: ['one'], model: 'nomic-embed-text-v1.5' }));
  assert.equal(submitted.signal.timeout, undefined);
  assert.equal(submitted.redirect, 'error');
});

const response = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

test('a large warmup is bounded into 32-exemplar requests and never accepts a model change', async () => {
  const batches = [];
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input;
    batches.push(input);
    return response({ model: 'same-model', data: input.map(() => ({ embedding: [1, 0] })) });
  } });
  await encoder.embed(Array.from({ length: 65 }, (_, index) => `exemplar-${index}`));
  assert.deepEqual(batches.map((batch) => batch.length), [32, 32, 1]);
  const changed = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input;
    return response({ model: input.length === 32 ? 'same-model' : 'different-model', data: input.map(() => ({ embedding: [1, 0] })) });
  } });
  await assert.rejects(() => changed.embed(Array.from({ length: 33 }, () => 'example')), (error) => error.code === 'encoder_malformed');
});

test('embedding dimensions may not change between batches or between cached exemplars and a request', async () => {
  const changingBatches = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input;
    return response({ model: 'same-model', data: input.map(() => ({ embedding: input.length === 32 ? [1, 0] : [1, 0, 0] })) });
  } });
  await assert.rejects(() => changingBatches.embed(Array.from({ length: 33 }, () => 'example')), (error) => error.code === 'encoder_malformed' && /dimension/.test(error.message));

  const definition = [{ name: 'one', exemplars: ['example'] }];
  const requestChanged = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input;
    return response({ model: 'same-model', data: input.map(() => ({ embedding: input[0] === 'example' ? [1, 0] : [1, 0, 0] })) });
  } });
  await assert.rejects(() => requestChanged('request', definition), (error) => error.code === 'encoder_malformed' && /dimension/.test(error.message));

  const changedWarmup = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input;
    return response({ model: 'same-model', data: input.map(() => ({ embedding: input[0] === 'replacement' ? [1, 0, 0] : [1, 0] })) });
  } });
  await changedWarmup('request', definition);
  await assert.rejects(() => changedWarmup('request', [{ name: 'one', exemplars: ['replacement'] }]), (error) => error.code === 'encoder_malformed' && /dimension/.test(error.message));
});

test('concurrent warm-ups are deduplicated and score against one published snapshot', async () => {
  const warmups = [];
  const requests = [];
  const intended = [
    { name: 'one', exemplars: ['one-example'] },
    { name: 'two', exemplars: ['two-example'] },
  ];
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input;
    if (input.length !== 1) return new Promise((resolve) => {
      warmups.push(() => resolve(response({ model: 'test-encoder', data: input.map(() => ({ embedding: [1, 0] })) })));
    });
    requests.push(input[0]);
    return response({ model: 'test-encoder', data: [{ embedding: [0, 1] }] });
  } });
  const runs = [encoder('query', intended), encoder('query', intended)];
  assert.equal(warmups.length, 1);
  warmups.shift()();
  for (const row of await Promise.all(runs)) assert.deepEqual(row.scores, { one: 0, two: 0 });
  await Promise.all([encoder('query', intended), encoder('query', intended)]);
  assert.equal(warmups.length, 0);
  assert.deepEqual(requests, ['query', 'query', 'query', 'query']);
});

const definitions = (start, count) => Array.from({ length: count }, (_, i) => ({ name: `intent-${start + i}`, exemplars: [`example-${start + i}`] }));
const vector = (text) => text === 'request' ? [1, 1] : [1, Number(text.split('-').at(-1)) % 2 === 0 ? 1 : -1];

test('Real scoring refuses an over-capacity request without embedding', async () => {
  let calls = 0;
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    calls += 1;
    const input = JSON.parse(init.body).input;
    return response({ model: 'same-model', data: input.map((text) => ({ embedding: vector(text) })) });
  } });
  await assert.rejects(() => encoder('request', definitions(0, 1001)), (error) => error.code === 'too_many_definitions');
  assert.equal(calls, 0);
});

test('evicted and concurrently evicted required vectors are re-fetched before scoring', async () => {
  let calls = 0;
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    calls += 1;
    const input = JSON.parse(init.body).input;
    return response({ model: 'same-model', data: input.map((text) => ({ embedding: vector(text) })) });
  } });
  await encoder('request', definitions(0, 1000));
  await encoder('request', definitions(1000, 999));
  const before = calls;
  const complete = await encoder('request', definitions(0, 1000));
  assert.equal(calls, before + 34); // 999 evicted definitions, in 32-item batches, plus the request
  for (const [id, score] of Object.entries(complete.scores)) assert.ok(Math.abs(score - (Number(id.split('-').at(-1)) % 2 === 0 ? 1 : 0)) < 1e-12, `missing vector for ${id}: ${score}`);

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let requests = 0;
  const racing = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    requests += 1;
    if (requests === 1) await gate;
    const input = JSON.parse(init.body).input;
    return response({ model: 'same-model', data: input.map((text) => ({ embedding: vector(text) })) });
  } });
  const first = racing('request', definitions(0, 1000));
  await new Promise((resolve) => setImmediate(resolve));
  const second = racing('request', definitions(1000, 1000));
  release();
  const [left, right] = await Promise.all([first, second]);
  for (const result of [left, right]) {
    assert.equal(Object.keys(result.scores).length, 1000);
    for (const [id, score] of Object.entries(result.scores)) assert.ok(Math.abs(score - (Number(id.split('-').at(-1)) % 2 === 0 ? 1 : 0)) < 1e-12, `missing vector for ${id}: ${score}`);
  }
  assert.equal(requests >= 3, true);
});

test('a stalled response body is covered by the same request deadline', async () => {
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => ({
    ok: true,
    body: { getReader: () => ({ read: () => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })) }) },
  }) });
  await assert.rejects(() => encoder.embed(['one']), (error) => error.code === 'encoder_timeout' && /5 seconds/.test(error.message));
});
test('equivalent definitions reuse vectors, but a changed exemplar cannot inherit a cached result', async () => {
  const inputs = [];
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async (_url, init) => {
    const input = JSON.parse(init.body).input; inputs.push(input);
    return response({ model: 'test-encoder', data: input.map((text) => ({ embedding: text === 'changed' ? [0, 1] : [1, 0] })) });
  } });
  const original = [{ name: 'one', exemplars: ['original'] }];
  const first = await encoder('request', original);
  assert.equal(first.scores.one, 1);
  await encoder('request', [{ name: 'one', exemplars: ['original'] }]);
  assert.equal(inputs.length, 3);
  const changed = await encoder('request', [{ name: 'one', exemplars: ['changed'] }]);
  assert.equal(changed.scores.one, 0);
  assert.equal(inputs.length, 5);
});

test('an oversized encoder response is refused before JSON parsing', async () => {
  let cancelled = false;
  const encoder = createEncoder({ env: { IPB_INTENT_ENCODER_URL: 'http://localhost:8771' }, fetchFn: async () => ({ ok: true, body: { getReader: () => ({ read: async () => ({ done: false, value: new Uint8Array(51 * 1024 * 1024) }), cancel: async () => { cancelled = true; } }) } }) });
  await assert.rejects(() => encoder.embed(['one']), (error) => error.code === 'encoder_malformed' && /50 MB/.test(error.message));
  assert.equal(cancelled, true);
});
