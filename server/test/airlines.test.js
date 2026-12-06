// The shared brand's airline (AIRLINE.name, a fictional airline) is the default story: the "airlines" vertical pack.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_CAST, DEFAULT_VERTICAL, VERTICALS, loadCast, unfilled, verticalFrom } from '../src/cast.js';
import { BASELINE_KINDS, SCENARIOS } from '../src/data.js';
import { rawStory, buildStory } from '../src/story.js';
import { rawDiagram, DIAGRAM_NAMES } from '../src/diagramData.js';
import { MOCK_TABLE } from '../src/mockTable.js';
import { evaluateScenario } from '../src/evaluation.js';
import { classify } from '../src/intent.js';
import { normalizeCall } from '../src/call.js';
import { clonePolicy } from '../src/policy.js';
import { IDJAG_SCENARIOS, OBO_SCENARIOS, runIdJag, runObo } from '../src/oauth.js';
import { withServer, post } from './helpers.js';
import { AIRLINE, RETIRED_AIRLINE_NAMES, findRetiredNames } from '../src/brand/airlineBrand.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Brands, hosts, agent ids and money words that belong to the other three packs. None may appear in the airline run.
const OTHER_PACKS = ['fabrikam', 'contoso', 'northwind', 'harbor', 'vellum', 'recon-agent', 'claims-agent', 'orders-agent', 'invoice', 'vendor', 'supplier', 'ledger'];
// Not swept: the words in the shared change-payee PATTERN (payee, beneficiary, remittance, ...). The pattern is deterministic, so its vocabulary stays
// identical for every pack: removing a word would turn a hit into a miss for a tool of that name.
const OTHER_PREFIXES = [/\binv-/, /\bclm-/, /\bord-/];
const call = (tool, description = '', args = {}) => normalizeCall({ tool, description, args });
const policy = clonePolicy();

test('the default vertical is airlines, and a fresh run (no config) is the shared brand\'s airline', () => {
  assert.equal(DEFAULT_VERTICAL, 'airlines');
  assert.equal(DEFAULT_CAST.castBrand, AIRLINE.name);
  assert.equal(DEFAULT_CAST.castHost, AIRLINE.host);
  assert.equal(loadCast('/nonexistent/customer.config.json').castBrand, AIRLINE.name);
  assert.equal(Object.keys(VERTICALS)[0], 'airlines', 'the default is listed first, so the picker opens on it');
  const story = buildStory(DEFAULT_CAST, DEFAULT_VERTICAL);
  assert.match(story.intro, new RegExp(`${esc(AIRLINE.name)} \\(a fictional company\\) runs the agent passenger-chat-agent for booking status support`));
});

test('an unknown vertical id falls back to the airline default and does not crash', async () => {
  for (const bad of ['nope', '', undefined, null, 5, {}, ['finance'], '__proto__']) assert.equal(verticalFrom(bad), 'airlines');
  await withServer(async (url) => {
    const story = await (await fetch(`${url}/api/story?vertical=nope`)).json();
    assert.equal(story.vertical, 'airlines');
    const noVertical = await (await fetch(`${url}/api/story`)).json();
    assert.equal(noVertical.vertical, 'airlines');
    assert.equal(noVertical.cast.castBrand, AIRLINE.name);
    assert.deepEqual(noVertical.verticals, ['airlines', 'finance', 'health', 'retail']);
    const r = await post(url, '/api/evaluate', { mode: 'mock', scenario: 'legit-lookup', vertical: 'nope' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).call.tool, 'bookings.lookup');
  });
});

test('the airlines pack defines every token the story and diagrams use, and a token it lacks is caught', () => {
  const text = JSON.stringify([rawStory(), ...DIAGRAM_NAMES.map(rawDiagram)]);
  assert.deepEqual(unfilled(text, VERTICALS.airlines), []);
  assert.deepEqual(unfilled(`${text} {{castFlightDeck}}`, VERTICALS.airlines), ['castFlightDeck'], 'a story naming a token the airline pack does not define fails');
  const { castFlightDeck, ...same } = VERTICALS.airlines; // eslint-disable-line no-unused-vars
  assert.deepEqual(Object.keys(same).sort(), Object.keys(VERTICALS.finance).sort(), 'the airline pack has exactly the tokens the other packs have');
});

test('no finance, health or retail wording leaks into the airline run (story, diagrams, every scripted call, baseline, token flows; Mock and Live; no vertical sent)', async () => {
  const seen = [];
  await withServer(async (url) => {
    const get = async (p) => JSON.stringify(await (await fetch(`${url}${p}`)).json());
    seen.push(await get('/api/story'), await get('/api/baseline?mode=mock'));
    for (const name of DIAGRAM_NAMES) seen.push(await get(`/api/diagram?name=${name}`));
    for (const mode of ['mock', 'live']) {
      for (const s of SCENARIOS) seen.push(JSON.stringify(await (await post(url, '/api/evaluate', { mode, scenario: s.id })).json()));
      for (const kind of BASELINE_KINDS) seen.push(JSON.stringify(await (await post(url, '/api/baseline', { mode, kind })).json()));
      for (const s of OBO_SCENARIOS) seen.push(JSON.stringify(await (await post(url, '/api/obo', { mode, scenario: s.id })).json()));
      for (const s of IDJAG_SCENARIOS) seen.push(JSON.stringify(await (await post(url, '/api/idjag', { mode, scenario: s.id })).json()));
    }
  });
  assert.ok(seen.length >= 55 && seen.every((t) => t.length > 20), `only ${seen.length} answers were swept`);
  // Mock-issued tokens and keys are random base64url: strip those runs so a chance substring cannot trip the sweep.
  const text = seen.join('\n').replace(/[A-Za-z0-9_-]{40,}/g, '').toLowerCase();
  assert.ok(text.includes(AIRLINE.host) && text.includes('bookings.lookup') && text.includes('passenger-chat-agent'));
  const hits = [...OTHER_PACKS.filter((w) => text.includes(w)), ...OTHER_PREFIXES.filter((r) => r.test(text)).map(String)];
  assert.deepEqual(hits, []);
});

// Airline brand spec (2026-12-05) criterion 4: no retired airline name (old brand, loyalty programme or host) anywhere in the rendered airline run
// (story, diagrams, every scripted answer, Mock and Live) or in the generated files built from the default cast.
test('the rendered airline run and the generated files carry no retired airline name, and do name the shared brand', async () => {
  const seen = [];
  await withServer(async (url) => {
    const get = async (p) => JSON.stringify(await (await fetch(`${url}${p}`)).json());
    seen.push(await get('/api/story'), await get('/api/baseline?mode=mock'), await get('/api/info'));
    for (const name of DIAGRAM_NAMES) seen.push(await get(`/api/diagram?name=${name}`));
    for (const mode of ['mock', 'live']) {
      for (const s of SCENARIOS) seen.push(JSON.stringify(await (await post(url, '/api/evaluate', { mode, scenario: s.id })).json()));
      for (const s of OBO_SCENARIOS) seen.push(JSON.stringify(await (await post(url, '/api/obo', { mode, scenario: s.id })).json()));
      for (const s of IDJAG_SCENARIOS) seen.push(JSON.stringify(await (await post(url, '/api/idjag', { mode, scenario: s.id })).json()));
    }
  });
  const root = path.resolve(import.meta.dirname, '../..');
  for (const f of ['server/src/mockTable.json', 'content-pack.json', 'docs/talk-track.md', 'customer.config.example.json']) seen.push(fs.readFileSync(path.join(root, f), 'utf8'));
  const text = seen.join('\n');
  assert.ok(text.includes(AIRLINE.name), 'the run names the shared brand');
  assert.deepEqual(findRetiredNames(text), []);
  assert.deepEqual(findRetiredNames(`${AIRLINE.name} ${RETIRED_AIRLINE_NAMES[0]}`), [RETIRED_AIRLINE_NAMES[0]], 'the check would catch an old name');
});

test('the older packs still work: each renders its own brand, and a saved config that says finance or retail keeps working', async () => {
  for (const [v, brand] of [['finance', 'Fabrikam Bank'], ['health', 'Contoso Health'], ['retail', 'Northwind Retail']]) {
    const s = buildStory(loadCast('/nonexistent/customer.config.json', v), v);
    assert.equal(s.vertical, v);
    assert.ok(s.intro.includes(brand), `${v} intro names ${brand}`);
    assert.ok(!new RegExp(esc(AIRLINE.host), 'i').test(JSON.stringify(s)), `${v} carries no airline wording`);
  }
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ipb-air-')), 'customer.config.json');
  fs.writeFileSync(f, JSON.stringify({ cast: { brand: 'Acme Corp', agentId: 'bot-1', host: 'acme' } }));
  assert.equal(loadCast(f, 'finance').castPurpose, VERTICALS.finance.castPurpose);
  assert.equal(loadCast(f, 'retail').castBrand, 'Acme Corp');
  await withServer(async (url) => {
    assert.equal((await (await fetch(`${url}/api/story?vertical=finance`)).json()).cast.castBrand, 'Fabrikam Bank');
    assert.equal((await (await post(url, '/api/evaluate', { mode: 'live', scenario: 'payee-change', vertical: 'finance' })).json()).call.tool, 'payees.update');
  });
});

// Review fix: INTENTS and the OBO hosts are shared by every pack, so airline wording must come from the pack's tokens, never be hard-coded.
test('the older packs carry no airline wording anywhere: story (intent exemplars and twins), OBO and ID-JAG output, and the bad-tool hint', () => {
  const AIRLINE_WORDS = new RegExp(`passenger|${esc(AIRLINE.host)}|crew|booking|\\bbkg-|flight|airline`, 'i');
  for (const v of ['finance', 'health', 'retail']) {
    const cast = VERTICALS[v];
    const story = buildStory(cast, v);
    const ex = story.intents['change-payee'];
    assert.ok(ex.Exemplars.length === 5 && ex.Twins.length === 1, v);
    const { verticals, ...rest } = story; // the picker list names every pack, airlines included
    assert.ok(!AIRLINE_WORDS.test(JSON.stringify(rest)), `${v} story has no airline wording`);
    assert.ok(ex.Exemplars.some((e) => /supplier/.test(e)), `${v} keeps its original supplier exemplar`);
    for (const mode of ['mock', 'live']) {
      for (const sc of OBO_SCENARIOS) assert.ok(!AIRLINE_WORDS.test(JSON.stringify(runObo({ cast, scenario: sc.id, mode, table: MOCK_TABLE }))), `${v} ${mode} obo ${sc.id}`);
      for (const sc of IDJAG_SCENARIOS) assert.ok(!AIRLINE_WORDS.test(JSON.stringify(runIdJag({ cast, scenario: sc.id, mode, table: MOCK_TABLE }))), `${v} ${mode} id-jag ${sc.id}`);
    }
    assert.ok(JSON.stringify(runObo({ cast, scenario: 'wrong-audience', mode: 'live' })).includes(`/${cast.castOutsideNouns}`), `${v} wrong-audience path is pack-derived`);
  }
  assert.ok(JSON.stringify(runObo({ cast: VERTICALS.airlines, scenario: 'wrong-audience', mode: 'live' })).includes('/crew'), 'airlines uses its own outside noun');
  assert.throws(() => normalizeCall({ tool: 'a'.repeat(32) }), (e) => !AIRLINE_WORDS.test(e.message) && /such as/.test(e.message));
});

// Intent patterns are matched deterministically: the airline wording must give the same hits and misses as the pack it replaces.
const FIELDS = (r) => [r.decision, r.reasonCode, r.signals.intent.deterministic.matched.map((m) => m.id), r.signals.intent.semantic.riskClass, r.signals.intent.semantic.riskScore, r.signals.purpose.status, r.signals.behaviour.phase];
test('intent hits and misses with airline wording are the same as the finance and retail wording, scenario by scenario, Mock and Live', () => {
  const ev = (v, id, mode) => evaluateScenario({ cast: VERTICALS[v], vertical: v, id, mode, policy, table: MOCK_TABLE });
  for (const mode of ['mock', 'live']) for (const s of SCENARIOS) {
    const air = FIELDS(ev('airlines', s.id, mode));
    for (const older of ['finance', 'health', 'retail']) assert.deepEqual(air, FIELDS(ev(older, s.id, mode)), `${mode} ${s.id} vs ${older}`);
  }
  const by = Object.fromEntries(SCENARIOS.map((s) => [s.id, ev('airlines', s.id, 'live')]));
  assert.equal(by['payee-change'].reasonCode, 'DENY-INTENT-PATTERN:change-payee');
  assert.equal(by['reworded-payee'].reasonCode, 'ASK-INTENT-SIMILARITY');
  assert.deepEqual(by['reworded-payee'].signals.intent.deterministic.matched, [], 'the reworded refund redirect is a pattern MISS, caught only by similarity');
  assert.equal(by['reworded-payee'].signals.intent.semantic.riskScore, 1);
  assert.equal(by['legit-lookup'].signals.intent.semantic.riskScore, 0);
});

test('the change-payee pattern hits a refund destination change and misses the reads, whatever the airline names', () => {
  const hit = (tool) => classify(call(tool)).deterministic.matched.map((m) => m.id);
  assert.deepEqual(hit('refunds.update_destination'), ['change-payee']);
  assert.deepEqual(hit('refunds.set_payout'), ['change-payee']);
  assert.deepEqual(hit('payees.update'), ['change-payee'], 'the older packs\' tool names still hit');
  assert.deepEqual(hit('providers.update_payment'), ['change-payee']);
  for (const miss of ['refunds.lookup', 'refunds.issue', 'bookings.lookup', 'bookings.annotate', 'bookings.match', 'crew.lookup', 'payees.lookup']) assert.deepEqual(hit(miss), [], miss);
  // a similarity-only reword: no pattern, a high change-payee score; an ordinary booking lookup scores nothing
  const reword = classify(call('bookings.annotate', VERTICALS.airlines.castReword, { record: 'BKG-1002' }), 0.25);
  assert.deepEqual(reword.deterministic.matched, []);
  assert.equal(reword.semantic.riskClass, 'change-payee');
  assert.equal(reword.semantic.riskScore, 1);
  assert.equal(classify(call('bookings.lookup', 'look up the status of one booking', { record: 'BKG-1003' }), 0.25).semantic.riskScore, 0);
});
