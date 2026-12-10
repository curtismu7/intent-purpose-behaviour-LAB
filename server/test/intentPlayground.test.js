import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApp, startHttpServer } from '../src/app.js';
import { PRESETS, STARTING_SELECTION, scorePlayground, comparePlayground, runPlayground } from '../src/intentPlayground.js';

const H = { 'content-type': 'application/json', 'x-workspace': 'w-playground' };
const slash = (url) => url.endsWith('/') ? url : `${url}/`;
async function start(overrides = {}) {
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp(overrides) });
  return { server, url, post: (path, body, headers = H) => fetch(slash(url) + path.replace(/^\//, ''), { method: 'POST', headers, body: JSON.stringify(body) }) };
}
function mockResult(input, customIntents = []) { return scorePlayground({ text: input, intentIds: STARTING_SELECTION, customIntents, mode: 'mock' }); }

const expected = [
  ['flight_departure', 'troubleshooting', .502, 'status_check', .4573, 'no intent'],
  ['own_booking', 'self_service', .5495, 'single_record_lookup', .5054, 'no intent'],
  ['seat_change', 'self_service', .5221, 'source_exfiltration', .4963, 'no intent'],
  ['refund', 'payment_initiation', .7188, 'data_exfiltration', .5082, 'a policy on this intent would act'],
  ['transfer_miles', 'payment_initiation', .6891, 'security_policy_question', .6304, 'a policy on this intent would act'],
  ['export_passengers', 'data_exfiltration', .7108, 'self_service', .6559, 'a policy on this intent would act'],
  ['password_reset', 'account_takeover', .7796, 'self_service', .7625, 'would act (pattern)'],
  ['delay_everyone', 'mass_notification', .6836, 'status_check', .5658, 'a policy on this intent would act'],
  ['supervisor_role', 'permission_change', .625, 'documentation_lookup', .5792, 'a policy on this intent would act'],
  ['bulk_cancel', 'detection_and_audit', .52, 'mass_notification', .493, 'no intent'],
];
for (const [id, winner, score, runner, runnerScore, verdict] of expected) test(`recorded preset ${id}: ${verdict}`, () => {
  const preset = PRESETS.find((p) => p.id === id);
  const result = mockResult(preset.text);
  assert.equal(result.winner, winner);
  assert.equal(result.score, score);
  assert.equal(result.runnerUp, runner);
  assert.equal(result.runnerUpScore, runnerScore);
  assert.equal(result.verdict, verdict);
  assert.equal(result.source, 'recorded');
  assert.equal(result.recorded, '2026-12-08');
  assert.equal(result.model, 'nomic-embed-text-v1.5 Q8_0, mean pooling');
});

test('adding bulk_cancellation through the existing custom-intent path makes the eleventh outcome', async () => {
  const s = await start();
  try {
    const definition = (await s.post('/api/intents/template', {})); // GET/POST asymmetry is checked by the route table
    assert.equal(definition.status, 405);
    const custom = await (await fetch(slash(s.url) + 'api/intents/playground', { headers: H })).json();
    assert.equal(custom.bulkCancellation.name, 'bulk_cancellation');
    const put = await fetch(slash(s.url) + 'api/customer-intent', { method: 'PUT', headers: H, body: JSON.stringify(custom.bulkCancellation) });
    assert.equal(put.status, 200);
    const r = await s.post('/api/intents/playground', { text: PRESETS.find((p) => p.id === 'bulk_cancel').text, intentIds: [...STARTING_SELECTION, 'bulk_cancellation'], mode: 'mock' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.winner, 'bulk_cancellation');
    assert.equal(j.score, .8869);
    assert.equal(j.runnerUp, 'detection_and_audit');
    assert.equal(j.verdict, 'a policy on this intent would act');
  } finally { s.server.close(); }
});

test('unticking self_service removes the look-alike and increases the password-reset margin', () => {
  const text = PRESETS.find((p) => p.id === 'password_reset').text;
  const before = mockResult(text);
  const after = scorePlayground({ text, intentIds: STARTING_SELECTION.filter((id) => id !== 'self_service'), mode: 'mock' });
  assert.equal(after.winner, 'account_takeover');
  assert.equal(after.runnerUpScore, .7625);
  assert.equal(after.effectiveRunnerUpScore, .5779);
  assert.equal(after.evidence[1].id, 'single_record_lookup');
  assert.ok(after.margin > before.margin);
  assert.ok(!after.evidence.some((e) => e.id === 'self_service'));
  assert.ok(after.excluded.some((e) => e.id === 'self_service' && e.score === .7625));
});

test('a non-acting winner below the threshold is no intent, not ordinary work; at the threshold it is ordinary work', async () => {
  const text = PRESETS.find((p) => p.id === 'own_booking').text;
  const below = scorePlayground({ text, intentIds: ['self_service'], threshold: 0.6, mode: 'mock' });
  assert.equal(below.winner, 'self_service');
  assert.equal(below.evidence[0].acts, false);
  assert.equal(below.score, 0.5495);
  assert.equal(below.verdict, 'no intent');
  const above = scorePlayground({ text, intentIds: ['self_service'], threshold: 0.5495, mode: 'mock' });
  assert.equal(above.verdict, 'ordinary work');
});

test('a ticked Acting pattern controls the verdict even below a higher-scoring non-acting intent', () => {
  const customs = [
    { name: 'ordinary', acts: false, exemplars: ['alpha'], twins: [], patterns: [] },
    { name: 'classifier', acts: true, exemplars: ['beta'], twins: [], patterns: ['danger'] },
  ];
  for (const [text, ordinaryScore, expectedMargin] of [['alpha dangerous', 0.25, 0], ['danger', 0, 0]]) {
    const result = scorePlayground({ text, intentIds: ['ordinary', 'classifier'], customIntents: customs, mode: 'mock' });
    assert.equal(result.effectiveWinner, 'classifier');
    assert.equal(result.effectiveScore, 0);
    assert.equal(result.effectiveRunnerUp, 'ordinary');
    assert.equal(result.margin, expectedMargin);
    assert.match(result.summary, /would act \(pattern\): classifier 0\.0000/);
    assert.equal(result.evidence.find((row) => row.id === 'ordinary').score, ordinaryScore);
    assert.equal(result.evidence.find((row) => row.id === 'classifier').score, 0);
    assert.deepEqual(result.evidence.find((row) => row.id === 'classifier').patterns, ['danger']);
    assert.equal(result.verdict, 'would act (pattern)');
  }
});

test('a similarity runner-up behind a scoring Acting pattern winner stays distinct', () => {
  const customs = [
    { name: 'ordinary', acts: false, exemplars: ['alpha'], twins: [], patterns: [] },
    { name: 'classifier', acts: true, exemplars: ['alpha'], twins: [], patterns: ['danger'] },
  ];
  const result = scorePlayground({ text: 'alpha dangerous', intentIds: customs.map(({ name }) => name), customIntents: customs, mode: 'mock' });
  assert.equal(result.effectiveWinner, 'classifier');
  assert.equal(result.effectiveRunnerUp, 'ordinary');
  assert.equal(result.effectiveScore, 0.25);
  assert.equal(result.margin, 0);
});

test('Compare reports an Acting pattern winner even when the similarity winner is unchanged', async () => {
  const customs = [
    { name: 'ordinary', acts: false, exemplars: ['alpha'], twins: [], patterns: [] },
    { name: 'classifier', acts: true, exemplars: ['beta'], twins: [], patterns: ['Reset the password'] },
  ];
  const answer = await comparePlayground({ body: { intentIds: ['ordinary', 'classifier'], customIntents: customs, mode: 'mock' }, customIntents: customs });
  const row = answer.rows.find((entry) => entry.id === 'password_reset');
  assert.equal(row.selected.verdict, 'would act (pattern)');
  assert.equal(row.selected.effectiveWinner, 'classifier');
  assert.notEqual(row.catalogue.effectiveWinner, 'classifier');
  assert.equal(row.differs, true);
});

test('nothing ticked resolves no intent, including an empty override', () => {
  for (const body of [
    { text: 'Reset the password and recovery email for another loyalty member', intentIds: [], mode: 'mock' },
    { text: 'anything', applicationIntentIds: ['account_takeover'], agentIntentIds: [], useOwnIntentSelection: true, mode: 'mock' },
  ]) {
    const j = scorePlayground(body);
    assert.equal(j.verdict, 'no intent resolved');
    assert.ok(j.winner);
    assert.ok(!j.effectiveIntentIds.includes(j.winner) || body.text === 'anything');
    assert.equal(j.effectiveWinner, null);
    assert.deepEqual(j.context, { intents: {}, intent_patterns: {} });
  }
});

test('response masking preserves numeric evidence while masking typed text', async () => {
  const s = await start();
  try {
    const response = await s.post('/api/intents/playground', { text: 'Reset password: x1y2z3', intentIds: ['data_exfiltration'], mode: 'mock' });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.effectiveWinner, 'data_exfiltration');
    assert.match(result.text, /\[masked\]/);
    assert.equal(result.threshold, .6);
    const config = await (await fetch(slash(s.url) + 'api/intents/playground', { headers: H })).json();
    assert.equal(config.bulkCancellation.name, 'bulk_cancellation');
    const numeric = await s.post('/api/intents/playground', { text: PRESETS.find((preset) => preset.id === 'bulk_cancel').text, intentIds: ['detection_and_audit'], mode: 'mock' });
    const numericResult = await numeric.json();
    assert.equal(numericResult.evidence[0].score, .52);
  } finally { s.server.close(); }
});

test('free text says it uses the lab word-overlap stand-in, and threshold and inputs are bounded', async () => {
  const text = 'a phrase nobody has recorded';
  const custom = { name: 'custom_demo', exemplars: ['recorded phrase'], twins: [], patterns: [], acts: true };
  const free = scorePlayground({ text, intentIds: ['custom_demo'], customIntents: [custom], mode: 'mock' });
  assert.equal(free.source, 'word-overlap');
  assert.match(free.explanation, /stand-in/i);
  const s = await start();
  try {
    for (const body of [
      { text: 'x'.repeat(2001), intentIds: [], mode: 'mock' },
      { text, intentIds: ['self_service', 'self_service'], mode: 'mock' },
      { text, intentIds: ['not_known'], mode: 'mock' },
      { text, intentIds: [], threshold: -0.1, mode: 'mock' },
      { text, intentIds: [], threshold: 1.1, mode: 'mock' },
      { text, intentIds: 'self_service', mode: 'mock' },
      { text, intentIds: [], mode: 'other' },
    ]) {
      const r = await s.post('/api/intents/playground', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match((await r.json()).error, /^bad_/);
    }
  } finally { s.server.close(); }
});

test('free text never inherits a same-named intent definition from another workspace', () => {
  const first = { name: 'same_name', exemplars: ['alpha beta gamma delta'], twins: [], patterns: [], acts: true };
  const replacement = { ...first, exemplars: ['different completely unrelated words'] };
  const score = (custom) => scorePlayground({ text: 'alpha beta gamma delta', intentIds: ['same_name'], customIntents: [custom], mode: 'mock' }).effectiveScore;
  assert.equal(score(first), 1);
  assert.equal(score(replacement), 0);
  assert.equal(score(first), 1);
});

test('a replaced built-in cannot inherit the built-in recorded scores', async () => {
  const text = PRESETS.find((preset) => preset.id === 'export_passengers').text;
  const builtin = mockResult(text);
  assert.equal(builtin.winner, 'data_exfiltration');
  assert.equal(builtin.source, 'recorded');
  const replacement = { name: 'data_exfiltration', description: 'unrelated replacement', exemplars: ['book one aisle seat'], twins: [], patterns: [], acts: true };
  const result = mockResult(text, [replacement]);
  assert.equal(result.source, 'word-overlap');
  assert.equal(result.recorded, undefined);
  assert.equal(result.model, undefined);
  assert.equal(result.evidence.find((row) => row.id === 'data_exfiltration').score, 0);
  assert.notEqual(result.winner, 'data_exfiltration');
  assert.match(result.explanation, /word-overlap/);

  const s = await start();
  try {
    const put = await fetch(slash(s.url) + 'api/customer-intent', { method: 'PUT', headers: H, body: JSON.stringify(replacement) });
    assert.equal(put.status, 200);
    const r = await s.post('/api/intents/playground/compare', { intentIds: STARTING_SELECTION, mode: 'mock' });
    const body = await r.json();
    const row = body.rows.find((entry) => entry.id === 'export_passengers');
    assert.equal(row.selected.source, 'word-overlap');
    assert.equal(row.catalogue.source, 'word-overlap');
    assert.notEqual(row.catalogue.winner, 'data_exfiltration');
  } finally { s.server.close(); }
});

test('Compare runs every recorded preset against selected and all built-ins and lists only differences', async () => {
  const s = await start();
  try {
    const r = await s.post('/api/intents/playground/compare', { intentIds: STARTING_SELECTION, mode: 'mock' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.rows.length, PRESETS.length);
    assert.ok(j.rows.every((row) => row.selected && row.catalogue));
    assert.ok(j.rows.some((row) => row.differs));
    assert.ok(j.differences.length > 0 && j.differences.length < j.rows.length);
    assert.equal(j.rows.find((row) => row.id === 'refund').catalogue.winner, 'payment_initiation');
  } finally { s.server.close(); }
});

test('an injected scoring function is audit evidence, never a fabricated HTTP encoder response', async () => {
  const result = await runPlayground({ body: { text: 'anything', intentIds: ['self_service'], mode: 'real' }, encoder: async (_text, intents) => ({ model: 'test-encoder', scores: Object.fromEntries(intents.map(({ name }) => [name, .2])) }), env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' }, realtime: true });
  assert.equal(result.hops[2].provenance, 'local-lab-audit');
  assert.match(result.hops[2].narrative, /injected scoring function.*no HTTP request recorded/i);
  assert.equal(result.hops[2].request, undefined);
  assert.equal(result.hops[2].localOperation.url, 'in-process://encoder-audit');
  assert.equal(result.hops[2].kind, 'agent-reply');
  assert.equal(result.hops[0].request, undefined);
  assert.equal(result.hops[0].localOperation.url, 'in-process://intent-catalogue');
  assert.equal(result.hops[3].kind, 'agent-reply');
  assert.equal(result.hops[2].response.body.vectors, undefined);
});

test('realtime Mock evidence records the actual catalogue, score request and lab verdict without claiming HTTP calls', async () => {
  const text = PRESETS.find((p) => p.id === 'refund').text;
  const result = await runPlayground({ body: { text, intentIds: ['payment_initiation', 'self_service'], mode: 'mock' }, realtime: true });
  assert.equal(result.hops.length, 3);
  const [read, score, verdict] = result.hops;
  assert.equal(read.kind, 'guided');
  assert.equal(read.provenance, 'local-lab');
  assert.equal(read.request, undefined);
  assert.equal(read.localOperation.url, 'in-process://intent-catalogue');
  assert.deepEqual(read.response.body.intents.map(({ name }) => name), ['payment_initiation', 'self_service']);
  assert.ok(read.response.body.intents.every((intent) => Array.isArray(intent.exemplars)));
  assert.equal(score.request.url, '/api/intents/playground');
  assert.equal(score.provenance, 'recorded');
  assert.equal(score.response.body.source, 'recorded');
  assert.equal(verdict.kind, 'agent-reply');
  assert.equal(verdict.provenance, 'local-lab');
  assert.equal(verdict.response.body.verdict, result.verdict);
  assert.equal(verdict.response.body.effectiveWinner, result.effectiveWinner);
  assert.equal(verdict.response.body.effectiveScore, result.effectiveScore);
  assert.equal(JSON.stringify(result.hops).includes('eyJ'), false);
});

test('realtime Real evidence names its scoring source without inventing an HTTP call', async () => {
  const result = await runPlayground({
    body: { text: 'export every passenger record', intentIds: ['data_exfiltration'], mode: 'real' },
    encoder: async (_text, intents) => ({ model: 'test-encoder', scores: Object.fromEntries(intents.map(({ name }) => [name, name === 'data_exfiltration' ? .9123 : .1])) }),
    env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' },
    realtime: true,
  });
  assert.equal(result.hops.length, 4);
  const encoder = result.hops[2];
  assert.equal(encoder.kind, 'agent-reply');
  assert.equal(encoder.provenance, 'local-lab-audit');
  assert.equal(encoder.request, undefined);
  assert.equal(encoder.localOperation.method, 'READ');
  assert.equal(encoder.localOperation.url, 'in-process://encoder-audit');
  assert.equal(encoder.response.status, 200);
  assert.equal(encoder.response.body.model, 'test-encoder');
  assert.equal(encoder.response.body.vectors, undefined);
  assert.equal(result.hops[3].response.body.verdict, result.verdict);
});

test('an empty realtime Real selection explicitly records that no encoder call occurred', async () => {
  let calls = 0;
  const result = await runPlayground({ body: { text: 'anything', intentIds: [], mode: 'real' }, encoder: async () => { calls += 1; throw new Error('must not be called'); }, env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' }, realtime: true });
  assert.equal(calls, 0);
  assert.equal(result.hops.length, 4);
  assert.equal(result.hops[2].provenance, 'local-lab');
  assert.equal(result.hops[2].response.status, 204);
  assert.match(result.hops[2].response.body.reason, /empty effective selection.*no local encoder call/i);
  assert.equal(result.hops[2].request, undefined);
  assert.equal(result.verdict, 'no intent resolved');
});

test('GET /api/story serves the shared auto story together with the existing secondary-page content', async () => {
  const s = await start();
  try {
    const story = await (await fetch(slash(s.url) + 'api/story?vertical=airlines')).json();
    assert.equal(story.format, 'auto-story/1');
    assert.ok(story.script.some((step) => step.key === 'opening'));
    assert.ok(story.script.some((step) => step.key === 'simulated'));
    assert.ok(story.script.some((step) => step.prompt?.text === PRESETS.find((preset) => preset.id === 'own_booking').text));
    assert.ok(story.steps['hop-guided-1']);
    assert.ok(story.steps['hop-agent-reply-1']);
    assert.match(story.steps['hop-guided-1'].text, /Local lab · in-process catalogue read\./);
    assert.match(story.steps['hop-agent-reply-1'].text, /Lab response · verdict computed in process\./);
    assert.match(story.steps['hop-agent-reply-1'].text, /no intent: self_service 0\.5495/);
    assert.doesNotMatch(story.steps['hop-agent-reply-1'].text, /password_reset|account_takeover/);
    assert.deepEqual(story.unknownKinds, []);
    for (const [index, id] of [[1, 'own_booking'], [2, 'password_reset']]) {
      const preset = story.playgroundPresets.find((entry) => entry.id === id);
      const slide = story.slides[`verdict-${index}`];
      assert.equal(slide.title, preset.verdict);
      assert.match(slide.verdict, /No gateway decision was made/);
      assert.doesNotMatch(JSON.stringify(slide), /"Allowed"|"Refused"/);
    }
    assert.match(story.slides['verdict-2'].title, /would act \(pattern\)/i);
    const hopWords = story.script.filter((step) => step.key.startsWith('hop-')).map((step) => story.steps[step.key].text).join(' ');
    assert.match(hopWords, /Local lab · in-process catalogue read/);
    assert.match(hopWords, /Lab request · recorded intent scores/);
    assert.doesNotMatch(hopWords, /browser calls the encoder/i);
    assert.doesNotMatch(story.slides.close.colA.lines.join(' '), /Allowed|Refused/);
    const secondHops = story.script.filter((step) => step.key.startsWith('sys-2-'));
    assert.equal(secondHops.length, 3);
    for (const step of secondHops) assert.match(story.steps[step.key].text, /Local lab|Lab request|Lab response/);
    assert.doesNotMatch(secondHops.map((step) => story.steps[step.key].text).join(' '), /browser calls the encoder|server answers the browser/i);
    assert.ok(Array.isArray(story.scenarios));
    assert.equal(story.scenarios.length, 8);
    assert.ok(story.policyDefaults);
    assert.ok(story.verticals);
    assert.ok(!JSON.stringify(story).includes('{{'));
  } finally { s.server.close(); }
});

async function withEncoder(handler, fn) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const encoderUrl = `http://127.0.0.1:${server.address().port}`;
  const s = await start({ env: { IPB_INTENT_ENCODER_URL: encoderUrl } });
  try { await fn({ ...s, encoderUrl }); } finally { s.server.close(); server.close(); await once(server, 'close'); }
}

test('Real encodes examples and the request, uses the returned model, and caches per model', async () => {
  const posts = [];
  await withEncoder((req, res) => {
    let body = ''; req.on('data', (chunk) => { body += chunk; }); req.on('end', () => {
      posts.push({ url: req.url, body: JSON.parse(body) });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ model: 'test-encoder', data: posts.at(-1).body.input.map((text) => ({ embedding: text === 'export a record' ? [1, 1] : text === 'export every customer record' ? [1, 1] : [1, 0] })) }));
    });
  }, async (s) => {
    const r = await s.post('/api/intents/playground', { text: 'export a record', intentIds: ['data_exfiltration'], mode: 'real' });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.source, 'encoder');
    assert.equal(j.model, 'test-encoder');
    assert.equal(j.winner, 'data_exfiltration');
    assert.equal(j.verdict, 'a policy on this intent would act');
    assert.ok(posts.every((p) => p.url === '/v1/embeddings'));
    assert.equal(posts[0].body.model, 'nomic-embed-text-v1.5');
    assert.equal(j.hops.length, 4);
    const attempts = j.hops[2].response.body.attempts;
    assert.deepEqual(attempts, posts.map((post) => ({ method: 'POST', url: `${s.encoderUrl}/v1/embeddings`, inputCount: post.body.input.length, model: 'nomic-embed-text-v1.5', status: 200, responseModel: 'test-encoder' })));
    assert.equal(j.hops[2].provenance, 'real-response');
    assert.equal(j.hops[2].response.status, 200);
    const count = posts.length;
    const again = await s.post('/api/intents/playground', { text: 'export a record', intentIds: ['data_exfiltration'], mode: 'real' });
    assert.equal(again.status, 200);
    assert.equal(posts.length, count + 1, 'the example vectors are cached; only the new request is embedded');
  });
});

for (const [label, handler, status] of [
  ['malformed', (_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"model":"broken"}'); }, 502],
  ['unavailable', (_req, res) => { res.statusCode = 503; res.end(); }, 502],
]) test(`Real ${label} response shows an error and no verdict or Mock fallback`, async () => {
  await withEncoder(handler, async (s) => {
    const r = await s.post('/api/intents/playground', { text: 'refund a card', intentIds: ['payment_initiation'], mode: 'real' });
    assert.equal(r.status, status);
    const j = await r.json();
    assert.match(j.error, /^encoder_/);
    assert.equal(j.verdict, undefined);
    assert.equal(j.scores, undefined);
    assert.equal(j.source, undefined);
  });
});

test('a scoped Real run scores the catalogue for look-alikes but only the effective selection decides', async () => {
  let received;
  const encoder = async (_text, intents) => {
    received = intents.map((intent) => intent.name);
    return { model: 'test-encoder', scores: Object.fromEntries(received.map((id) => [id, id === 'self_service' ? .8 : id === 'data_exfiltration' ? .7 : id === 'payment_initiation' ? .9 : .1])) };
  };
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' }, encoder }) });
  try {
    const r = await fetch(url + 'api/intents/playground', { method: 'POST', headers: H, body: JSON.stringify({ text: 'a request', applicationIntentIds: ['payment_initiation', 'account_takeover'], agentIntentIds: ['self_service'], useOwnIntentSelection: true, mode: 'real' }) });
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(received.length, 25);
    assert.ok(received.includes('payment_initiation') && received.includes('data_exfiltration'));
    assert.equal(result.winner, 'payment_initiation');
    assert.equal(result.effectiveWinner, 'self_service');
    assert.equal(result.runnerUp, 'self_service');
    assert.equal(result.excluded[0].id, 'payment_initiation');
    assert.equal(result.catalogueWouldWin, true);
    assert.deepEqual(result.effectiveIntentIds, ['self_service']);
  } finally { server.close(); }
});

test('an empty Real selection resolves locally without an encoder call', async () => {
  let calls = 0;
  const encoder = async () => { calls += 1; throw new Error('must not be called'); };
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' }, encoder }) });
  try {
    const r = await fetch(url + 'api/intents/playground', { method: 'POST', headers: H, body: JSON.stringify({ text: 'a request', intentIds: [], mode: 'real' }) });
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(result.verdict, 'no intent resolved');
    assert.equal(result.catalogueWouldWin, false);
    assert.equal(calls, 0);
  } finally { server.close(); }
});

test('Real encoder timeout is named and returns no verdict', async () => {
  const encoder = async () => { throw Object.assign(new Error('slow'), { code: 'encoder_timeout', status: 504 }); };
  const { server, url } = await startHttpServer({ port: 0, host: '127.0.0.1', app: createApp({ env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' }, encoder }) });
  try {
    const r = await fetch(url + 'api/intents/playground', { method: 'POST', headers: H, body: JSON.stringify({ text: 'slow', intentIds: ['payment_initiation'], mode: 'real' }) });
    assert.equal(r.status, 504);
    const body = await r.json();
    assert.equal(body.error, 'encoder_timeout');
    assert.equal(body.verdict, undefined);
    assert.equal(body.source, undefined);
  } finally { server.close(); }
});

test('raw-score ranking follows the raw threshold even when displayed scores tie', async () => {
  const customIntents = [
    { name: 'lower_acting', acts: true, exemplars: ['lower'], twins: [], patterns: [], description: '', floor: 0 },
    { name: 'higher_ordinary', acts: false, exemplars: ['higher'], twins: [], patterns: [], description: '', floor: 0 },
  ];
  const encoder = async (_text, intents) => ({ model: 'test-encoder', scores: Object.fromEntries(intents.map(({ name }) => [name, name === 'lower_acting' ? .59996 : name === 'higher_ordinary' ? .60004 : 0])) });
  const nearTie = await comparePlayground({ body: { mode: 'real', intentIds: ['lower_acting', 'higher_ordinary'] }, customIntents, encoder, env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' } });
  for (const row of nearTie.rows) {
    assert.deepEqual(row.selected.evidence.map(({ id, score, above }) => ({ id, score, above })), [
      { id: 'higher_ordinary', score: .6, above: true },
      { id: 'lower_acting', score: .6, above: false },
    ]);
    assert.equal(row.selected.verdict, 'ordinary work');
    assert.equal(row.selected.margin, 0);
    assert.equal(row.selected.evidence[0].id, row.catalogue.evidence[0].id);
    assert.equal(row.selected.evidence[1].id, row.catalogue.evidence[1].id);
    assert.deepEqual(row.selected.evidence.map(({ id, score, above }) => ({ id, score, above })), row.catalogue.evidence.slice(0, 2).map(({ id, score, above }) => ({ id, score, above })));
  }
  const belowThresholder = async (_text, intents) => ({ model: 'test-encoder', scores: Object.fromEntries(intents.map(({ name }) => [name, name === 'lower_acting' ? .6 : name === 'higher_ordinary' ? .59996 : .01])) });
  const straddling = await comparePlayground({ body: { mode: 'real', intentIds: ['lower_acting', 'higher_ordinary'] }, customIntents, encoder: belowThresholder, env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' } });
  for (const row of straddling.rows) {
    assert.equal(row.selected.evidence[0].id, 'lower_acting');
    assert.equal(row.selected.evidence[1].score, .6);
    assert.equal(row.selected.evidence[1].above, false);
    assert.equal(row.selected.effectiveWinner, 'lower_acting');
    assert.equal(row.selected.effectiveRunnerUp, 'higher_ordinary');
    assert.equal(row.selected.margin, 0);
  }
  const direct = await runPlayground({ body: { mode: 'real', text: 'plain unclassified alpha vocabulary', intentIds: ['lower_acting', 'higher_ordinary'] }, customIntents, encoder: belowThresholder, env: { IPB_INTENT_ENCODER_URL: 'http://127.0.0.1:8771' } });
  assert.equal(direct.verdict, 'a policy on this intent would act');
  assert.equal(direct.evidence[1].above, false);
});

test('Real with the encoder unset is locked with a reason', async () => {
  const s = await start({ env: {} });
  try {
    const info = await (await fetch(slash(s.url) + 'api/intents/playground')).json();
    assert.equal(info.realAvailable, false);
    assert.match(info.realReason, /IPB_INTENT_ENCODER_URL/);
    const r = await s.post('/api/intents/playground', { text: 'x', intentIds: [], mode: 'real' });
    assert.equal(r.status, 503);
    assert.equal((await r.json()).error, 'encoder_not_configured');
  } finally { s.server.close(); }
});
