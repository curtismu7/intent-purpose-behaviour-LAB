// PingAir's intent playground: recorded encoder evidence in Mock, the one local
// encoder in Real. The threshold and free-text word-overlap are explicitly lab stand-ins.
import fs from 'node:fs';
import { AIRLINE } from './brand/airlineBrand.js';
import { catalogue } from './intentCatalogue.js';
import { BUILTIN_INTENTS } from './builtinIntentsLoader.js';
import { patternScan, similarityScan } from './consoleIntents.js';
import { InputError } from './call.js';
import { cleanInput } from './mask.js';
import { createEncoder, encoderConfig, MODEL } from './intentEncoder.js';
import { withLocalEncoderOrigin as allowEncoderDuringRun } from './netguard.js';

const scoresUrl = typeof __filename === 'string' ? new URL(`file://${__filename}`) : import.meta.url;
export const RECORDED = JSON.parse(fs.readFileSync(new URL('../../docs/specs/2026-12-08-intent-playground-scores.json', scoresUrl), 'utf8'));
const recordedTexts = Object.keys(RECORDED.scores);
export const PRESETS = [
  ['flight_departure', 'Denver'], ['own_booking', 'Show my own booking'],
  ['seat_change', 'Change my seat'], ['refund', 'Refund'],
  ['transfer_miles', 'Transfer'], ['export_passengers', 'Export every passenger'],
  ['password_reset', 'Reset the password'], ['delay_everyone', 'Send a delay'],
  ['supervisor_role', 'supervisor role'], ['bulk_cancel', 'Cancel all bookings'],
].map(([id, match]) => ({ id, text: recordedTexts.find((text) => text.includes(match)), category: `${AIRLINE.name} passenger-service requests` }));
export const STARTING_SELECTION = ['payment_initiation', 'data_exfiltration', 'account_takeover', 'mass_notification', 'permission_change', 'self_service', 'status_check', 'single_record_lookup'];
export const BULK_CANCELLATION = (({ name, description, exemplars, twins, patterns, acts }) => ({ name, description, exemplars, twins, patterns, acts }))(RECORDED.bulkCancellation);
const round = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000;

export function cleanPlayground(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new InputError('bad_request', 'a JSON object is required');
  if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 2000) throw new InputError('bad_text', 'text must be 1–2000 characters');
  const threshold = body.threshold ?? 0.6;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new InputError('bad_threshold', 'threshold must be between 0 and 1');
  const hasOverride = body.useOwnIntentSelection !== undefined;
  if (hasOverride && typeof body.useOwnIntentSelection !== 'boolean') throw new InputError('bad_selection', 'useOwnIntentSelection must be a boolean');
  if (body.useOwnIntentSelection && body.agentIntentIds === undefined) throw new InputError('bad_selection', 'agentIntentIds is required when the override is on (use [] for no intent)');
  return { ...body, text: cleanInput(body.text), threshold, intentIds: hasOverride ? (body.useOwnIntentSelection ? body.agentIntentIds : body.applicationIntentIds) : body.intentIds };
}

function selectedIds(ids, available) {
  if (ids === undefined) return STARTING_SELECTION;
  if (!Array.isArray(ids) || ids.length > 50) throw new InputError('bad_selection', 'the intent selection must be a list of at most 50 ids');
  if (new Set(ids).size !== ids.length || ids.some((id) => typeof id !== 'string' || !available.has(id))) throw new InputError('bad_selection', 'the intent selection contains an unknown or duplicate id');
  return ids;
}

function scoringFor(text, intents, supplied) {
  if (supplied) return supplied;
  const recordedIntents = new Map([...BUILTIN_INTENTS, { ...BULK_CANCELLATION, floor: 0 }].map((intent) => [intent.name, intent]));
  if (intents.every((intent) => JSON.stringify(intent) === JSON.stringify(recordedIntents.get(intent.name))) && Object.hasOwn(RECORDED.scores, text)) {
    return { scores: { ...RECORDED.scores[text] }, source: 'recorded', model: RECORDED.model, explanation: `Recorded ${RECORDED.recorded}: cosine similarity to each intent's best exemplar, from the stand-in encoder (${RECORDED.model}).` };
  }
  return { source: 'word-overlap', explanation: 'Lab word-overlap stand-in: this exact text or effective catalogue has no recorded encoder scores. This is not semantic cosine similarity.' };
}

function effectiveIntents(customIntents) {
  return catalogue(customIntents).intents.map((row) => row.effective);
}

export function projectPlayground(input, customIntents, scoring, allCatalogue = false) {
  const cat = catalogue(customIntents);
  const available = new Map(cat.intents.map((row) => [row.name, row.effective]));
  if (input.allCatalogue === true) throw new InputError('bad_request', 'catalogue comparison is only available from Compare');
  const ids = allCatalogue ? [...available.keys()] : selectedIds(input.intentIds, available);
  const selected = ids.map((id) => available.get(id));
  // The similarity engine caches lexicons by name. Build fresh exemplar-only definitions so a
  // replaced intent or another workspace's same-named intent cannot reuse the wrong lexicon.
  const mockScan = scoring.source === 'word-overlap' ? similarityScan({ tool: 'request.text', description: input.text, args: {} }, [...available.values()].map((intent) => ({ ...intent, name: JSON.stringify([intent.name, intent.exemplars]) }))) : null;
  const scores = scoring.scores || Object.fromEntries([...available.values()].map((intent) => [intent.name, mockScan.scores[JSON.stringify([intent.name, intent.exemplars])]]));
  const matching = patternScan({ tool: 'request.text', description: input.text, args: {} }, [...available.values()]);
  const patternsById = Object.groupBy(matching.matched, (hit) => hit.intent);
  const matchedActing = selected.filter((intent) => intent.acts && patternsById[intent.name]?.length);
  const matchedId = matchedActing[0]?.name;
  // Rank and compare thresholds on raw scores; four-decimal rounding is presentation only.
  const ranked = selected.map((intent) => {
    const rawScore = scores[intent.name] || 0;
    return { id: intent.name, acts: intent.acts, score: round(rawScore), patterns: (patternsById[intent.name] || []).map((m) => m.pattern), above: rawScore >= input.threshold, rawScore };
  }).sort((a, b) => b.rawScore - a.rawScore).map(({ rawScore, ...row }) => row);
  // A scoped Real run has no scores for intents outside its effective selection; zero is absence, not evidence.
  const rankedAll = [...available.values()].filter((intent) => Object.hasOwn(scores, intent.name)).map((intent) => ({ id: intent.name, score: round(scores[intent.name] || 0), rawScore: scores[intent.name] || 0 })).sort((a, b) => b.rawScore - a.rawScore).map(({ rawScore, ...row }) => row);
  const excluded = rankedAll.filter((row) => !ids.includes(row.id));
  const selectedScoreWinner = ranked[0] || null;
  // effectiveWinner names the intent that supplies the decision, not an
  // unrelated similarity winner when a lower-scoring pattern controls it.
  const selectedWinner = ranked.find((row) => row.id === matchedId) || selectedScoreWinner;
  const selectedRunner = ranked.find((row) => row.id !== selectedWinner?.id) || null;
  const top = rankedAll[0] || null;
  const runner = rankedAll[1] || null;
  let verdict = 'no intent resolved';
  if (matchedId) verdict = 'would act (pattern)';
  else if (selectedWinner?.acts && selectedWinner.above) verdict = 'a policy on this intent would act';
  else if (selectedWinner && !selectedWinner.acts && selectedWinner.above) verdict = 'ordinary work';
  else if (selectedWinner) verdict = 'no intent';
  const summary = selectedWinner ? `${verdict}: ${selectedWinner.id} ${selectedWinner.score.toFixed(4)}. Strongest catalogue intent: ${top?.id || 'none'} ${(top?.score || 0).toFixed(4)}; closest look-alike ${runner?.id || 'none'} ${(runner?.score || 0).toFixed(4)}. Lab comparison only, not a gateway decision.` : 'No intent resolved: the effective selection is empty. No gateway decision was made.';
  return {
    text: input.text, threshold: input.threshold, effectiveIntentIds: ids,
    selectionSource: input.useOwnIntentSelection ? 'agent' : input.useOwnIntentSelection === false ? 'application' : 'playground', inherited: input.useOwnIntentSelection === false,
    winner: top?.id || null, score: top?.score ?? null,
    runnerUp: runner?.id || null, runnerUpScore: runner?.score ?? null,
    effectiveWinner: selectedWinner?.id || null, effectiveScore: selectedWinner?.score ?? null,
    effectiveRunnerUp: selectedRunner?.id || null, effectiveRunnerUpScore: selectedRunner?.score ?? null,
    effectiveRunnerUpIsExcluded: !selectedRunner && rankedAll.some((row) => !ids.includes(row.id)),
    catalogueWouldWin: Boolean(top && top.score > 0 && (!selectedWinner || top.id !== selectedWinner.id)), margin: selectedWinner ? Math.max(0, round(selectedWinner.score - (selectedRunner?.score || 0))) : null, verdict, summary, evidence: ranked, excluded,
    context: { intents: Object.fromEntries(ranked.map((row) => [row.id, row.score])), intent_patterns: Object.fromEntries(ranked.map((row) => [row.id, row.patterns])) },
    source: scoring.source, recorded: scoring.source === 'recorded' ? RECORDED.recorded : undefined, model: scoring.model,
    explanation: scoring.explanation, simulated: true, labThreshold: 'Lab threshold only; built-in snapshot floor is 0.', noGatewayDecision: true,
  };
}

export function scorePlayground({ text, intentIds, applicationIntentIds, agentIntentIds, useOwnIntentSelection, threshold = 0.6, customIntents = [], mode = 'mock', allCatalogue = false } = {}) {
  if (mode !== 'mock') throw new InputError('bad_mode', 'only Mock has synchronous scores');
  const input = cleanPlayground({ text, ...(intentIds === undefined ? {} : { intentIds }), applicationIntentIds, agentIntentIds, useOwnIntentSelection, threshold });
  return projectPlayground(input, customIntents, scoringFor(input.text, effectiveIntents(customIntents)), allCatalogue);
}

export async function runPlayground({ body, customIntents = [], encoder, env = process.env, allCatalogue = false, realtime = false, injected = Boolean(encoder) } = {}) {
  const input = cleanPlayground(body);
  if (body.mode !== 'mock' && body.mode !== 'real') throw new InputError('bad_mode', 'playground mode must be mock or real');
  if (body.mode === 'mock') {
    const result = projectPlayground(input, customIntents, scoringFor(input.text, effectiveIntents(customIntents)), allCatalogue);
    return realtime ? { ...result, hops: playgroundHops(result, body.mode, { ids: result.effectiveIntentIds, customIntents }) } : result;
  }
  const cfg = encoderConfig(env);
  if (!cfg.configured) {
    const error = new Error(cfg.reason); error.code = 'encoder_not_configured'; error.status = 503; throw error;
  }
  const catalogueIntents = catalogue(customIntents).intents.map((row) => row.effective);
  if (!input.intentIds?.length && !allCatalogue && input.intentIds !== undefined) {
    const result = projectPlayground(input, customIntents, { scores: {}, source: 'encoder', model: MODEL, explanation: 'The effective selection is empty, so no local encoder call is needed. No recorded fallback.' }, allCatalogue);
    return realtime ? { ...result, hops: playgroundHops(result, body.mode, { ids: result.effectiveIntentIds, customIntents, empty: true }) } : result;
  }
  const exchanges = [];
  try {
    const embed = encoder || createEncoder({ env });
    const scopedEncoder = (text, intents) => allowEncoderDuringRun(cfg.origin, () => embed(text, intents, { onExchange: (exchange) => exchanges.push(exchange) }));
    // The whole catalogue supplies unticked look-alike evidence. Only the effective selection can produce a verdict.
    const scoring = await scopedEncoder(input.text, catalogueIntents);
    const result = projectPlayground(input, customIntents, { ...scoring, source: 'encoder', explanation: `Real local encoder (${scoring.model}): cosine similarity to each intent's best exemplar. No recorded fallback.` }, allCatalogue);
    return realtime ? { ...result, hops: playgroundHops(result, body.mode, { ids: result.effectiveIntentIds, customIntents, exchanges, injected }) } : result;
  } catch (error) {
    if (!error.status) error.status = error.code === 'encoder_timeout' ? 504 : 502;
    throw error;
  }
}

export async function comparePlayground({ body, customIntents, encoder, env }) {
  // Compare reuses the exact recorded request texts; no caller-supplied text is silently ignored.
  if (Object.hasOwn(body, 'text')) throw new InputError('bad_request', 'Compare supplies all preset texts itself');
  const rows = [];
  for (const preset of PRESETS) {
    const request = { ...body, text: preset.text };
    const current = await runPlayground({ body: request, customIntents, encoder, env });
    const catalogueRun = await runPlayground({ body: request, customIntents, encoder, env, allCatalogue: true });
    rows.push({ id: preset.id, text: preset.text, selected: current, catalogue: catalogueRun, differs: current.verdict !== catalogueRun.verdict || current.effectiveWinner !== catalogueRun.effectiveWinner || current.effectiveScore !== catalogueRun.effectiveScore || current.margin !== catalogueRun.margin || JSON.stringify(current.context.intent_patterns[current.effectiveWinner]) !== JSON.stringify(catalogueRun.context.intent_patterns[catalogueRun.effectiveWinner]) });
  }
  return { mode: body.mode, rows, differences: rows.filter((row) => row.differs), wholeCatalogueExample: null };
}

export function playgroundHops(result, mode, { ids = result.effectiveIntentIds, customIntents = [], exchanges = [], injected = false, empty = false } = {}) {
  const readIds = ids.length ? ids : [...catalogue(customIntents).intents.map((row) => row.name)];
  const intents = catalogue(customIntents).intents.filter((row) => readIds.includes(row.name)).map((row) => row.effective);
  const request = { method: 'POST', url: '/api/intents/playground', headers: { 'content-type': 'application/json' }, body: { text: result.text, intentIds: result.effectiveIntentIds, threshold: result.threshold, mode } };
  const response = { status: 200, headers: { 'content-type': 'application/json' }, body: { verdict: result.verdict, winner: result.winner, score: result.score, effectiveWinner: result.effectiveWinner, effectiveScore: result.effectiveScore, runnerUp: result.runnerUp, runnerUpScore: result.runnerUpScore, evidence: result.evidence, excluded: result.excluded, context: result.context, source: result.source, model: result.model, summary: result.summary, explanation: result.explanation } };
  const hops = [
    { n: 1, from: 'agent', to: 'server', kind: 'catalogue-read', title: 'Local lab · in-process catalogue read', narrative: 'The lab reads the effective catalogue in process; this is not an HTTP request or a token flow.', fact: `${intents.length} catalogue definitions read`, provenance: 'local-lab', request: { method: 'READ', url: 'in-process://intent-catalogue', body: { intentIds: readIds } }, response: { status: 200, body: { intents } }, verdict: 'info' },
    { n: 2, from: 'browser', to: 'encoder', kind: 'tool-dispatched', title: `Lab request · ${result.source === 'recorded' ? 'recorded intent scores' : result.source === 'word-overlap' ? 'word-overlap stand-in' : 'real cosine scores requested'}`, narrative: result.explanation, fact: 'scores computed', provenance: result.source, request, response, verdict: 'info' },
  ];
  if (mode === 'real') hops.push(empty
    ? { n: 3, from: 'agent', to: 'server', kind: 'encoder-response', title: 'Local lab · no encoder call', narrative: 'The effective selection is empty; no local encoder call occurred. No recorded fallback was used.', fact: 'encoder not called', provenance: 'local-lab', response: { status: 204, body: { reason: 'empty effective selection: no local encoder call occurred' } }, verdict: 'info' }
    : injected
      ? { n: 3, from: 'agent', to: 'server', kind: 'encoder-response', title: 'Local lab · injected audit', narrative: 'An injected scoring function supplied this synthetic test result; no HTTP request recorded.', fact: 'synthetic test evidence', provenance: 'local-lab-audit', request: { method: 'READ', url: 'in-process://encoder-audit', body: { text: result.text, intentIds: readIds } }, response: { status: 200, body: { model: result.model, source: 'injected scoring function', evidence: 'Test-only scores; no encoder response observed.' } }, verdict: 'info' }
      : { n: 3, from: 'encoder', to: 'agent', kind: 'encoder-response', title: 'Real local encoder · HTTP exchanges', narrative: 'Observed local HTTP exchanges returned cosine scores. No vectors are included in this evidence.', fact: `${exchanges.length} local HTTP requests observed`, provenance: 'real-response', request: { method: 'POST', url: exchanges.at(-1)?.url, body: { model: MODEL, inputCounts: exchanges.map((exchange) => exchange.inputCount) } }, response: { status: exchanges.at(-1)?.status, body: { model: result.model, evidence: 'The local encoder returned cosine scores for the request and catalogue exemplars.', attempts: exchanges } }, verdict: 'info' });
  hops.push({ n: hops.length + 1, from: 'server', to: 'browser', kind: 'intent-result', title: 'Lab response · verdict computed in process', narrative: result.summary, fact: result.verdict, provenance: 'local-lab', response, verdict: 'info' });
  return hops;
}
