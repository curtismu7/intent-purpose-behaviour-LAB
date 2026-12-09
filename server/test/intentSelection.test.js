import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, startHttpServer } from '../src/app.js';
import { simulateSelection } from '../src/intentSelection.js';
import { InputError } from '../src/call.js';

const start = async () => startHttpServer({ port: 0, host: '127.0.0.1', app: createApp() });
const H = { 'content-type': 'application/json', 'x-workspace': 'w-selection' };
const CALL = { tool: 'db.query', description: 'run mysqldump on the users database', args: {} };
const post = (url, body) => fetch(url + 'api/intents/selection', { method: 'POST', headers: H, body: JSON.stringify(body) });

test('agent override off inherits the application selection and exposes only its policy context', async () => {
  const { server, url } = await start();
  try {
    const r = await post(url, { call: CALL, applicationIntentIds: ['data_exfiltration'], useOwnIntentSelection: false, agentIntentIds: [] });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.selectionSource, 'application');
    assert.deepEqual(j.effectiveIntentIds, ['data_exfiltration']);
    assert.deepEqual(Object.keys(j.context.intents), ['data_exfiltration']);
    assert.ok(j.context.intent_patterns.data_exfiltration.length > 0);
    assert.equal(j.wouldRefuse, true);
  } finally { server.close(); }
});

test('a non-empty agent selection replaces the application wholesale', async () => {
  const { server, url } = await start();
  try {
    const r = await post(url, { call: CALL, applicationIntentIds: ['data_exfiltration'], useOwnIntentSelection: true, agentIntentIds: ['detection_and_audit'] });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.selectionSource, 'agent');
    assert.deepEqual(j.effectiveIntentIds, ['detection_and_audit']);
    assert.deepEqual(Object.keys(j.context.intents), ['detection_and_audit']);
    assert.deepEqual(Object.keys(j.context.intent_patterns), ['detection_and_audit']);
    assert.equal(j.context.intent_patterns.detection_and_audit.length, 0);
    assert.equal(j.wouldRefuse, false);
    assert.ok(j.excludedPatternMatches.some((m) => m.id === 'data_exfiltration'));
  } finally { server.close(); }
});

test('an empty agent override resolves no intent, even when an application intent matches', async () => {
  const { server, url } = await start();
  try {
    const r = await post(url, { call: CALL, applicationIntentIds: ['data_exfiltration'], useOwnIntentSelection: true, agentIntentIds: [] });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.selectionSource, 'agent');
    assert.deepEqual(j.effectiveIntentIds, []);
    assert.deepEqual(j.context, { intents: {}, intent_patterns: {} });
    assert.equal(j.wouldRefuse, false);
    assert.ok(j.excludedPatternMatches.some((m) => m.id === 'data_exfiltration'));
    assert.equal(j.similarity.class, 'unclassified');
  } finally { server.close(); }
});

test('an empty application selection does not fall back to the whole catalogue', async () => {
  const { server, url } = await start();
  try {
    const r = await post(url, { call: CALL, applicationIntentIds: [], useOwnIntentSelection: false, agentIntentIds: ['data_exfiltration'] });
    const j = await r.json();
    assert.equal(r.status, 200);
    assert.deepEqual(j.effectiveIntentIds, []);
    assert.deepEqual(j.context, { intents: {}, intent_patterns: {} });
  } finally { server.close(); }
});

test('selection input is bounded and unknown or duplicate ids are refused', async () => {
  const { server, url } = await start();
  try {
    const cases = [
      { call: CALL, applicationIntentIds: ['not_an_intent'] },
      { call: CALL, applicationIntentIds: ['data_exfiltration', 'data_exfiltration'] },
      { call: CALL, applicationIntentIds: 'data_exfiltration' },
      { call: CALL, applicationIntentIds: [], useOwnIntentSelection: true },
      { call: CALL, applicationIntentIds: Array(51).fill('data_exfiltration') },
      { applicationIntentIds: [] },
      null,
    ];
    for (const body of cases) {
      const r = await fetch(url + 'api/intents/selection', { method: 'POST', headers: H, body: JSON.stringify(body) });
      assert.equal(r.status, 400, JSON.stringify(body));
      const j = await r.json();
      assert.match(j.error, /^bad_/);
      assert.ok(!JSON.stringify(j).includes('at file://'));
    }
  } finally { server.close(); }
});

test('the shape and validation follow the live/custom catalogue, not only built-ins', () => {
  const custom = { name: 'local_audit', description: 'Local audit', exemplars: ['inspect audit log'], twins: [], patterns: ['mysqldump'], acts: true, floor: 0 };
  const body = { call: CALL, applicationIntentIds: ['local_audit'], useOwnIntentSelection: true, agentIntentIds: ['local_audit'] };
  const result = simulateSelection({ body, customIntents: [custom] });
  assert.deepEqual(result.effectiveIntentIds, ['local_audit']);
  assert.deepEqual(Object.keys(result.context.intents), ['local_audit']);
  assert.deepEqual(Object.keys(result.context.intent_patterns), ['local_audit']);
  assert.equal(result.wouldRefuse, true);
  const live = [{ name: 'tenant_intent', description: 'Measured on the local console', exemplars: [], twins: [], patterns: [], acts: false, floor: 0 }];
  assert.deepEqual(simulateSelection({ body: { ...body, applicationIntentIds: ['tenant_intent'], agentIntentIds: ['tenant_intent'] }, liveIntents: live }).effectiveIntentIds, ['tenant_intent']);
  for (const invalid of [
    { ...body, agentIntentIds: ['unknown'] },
    { ...body, agentIntentIds: ['local_audit', 'local_audit'] },
    { ...body, agentIntentIds: 'local_audit' },
    { ...body, useOwnIntentSelection: 'true' },
    { ...body, agentIntentIds: Array(51).fill('unused') },
  ]) assert.throws(() => simulateSelection({ body: invalid, customIntents: [custom] }), InputError);
});

test('the selection route participates in the common method table', async () => {
  const { server, url } = await start();
  try {
    const r = await fetch(url + 'api/intents/selection');
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('allow'), 'POST');
  } finally { server.close(); }
});
