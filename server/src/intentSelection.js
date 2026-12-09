// Demonstrate the console's intent-selection contract against the measured catalogue.
// The selection behavior and policy context are an explicitly labelled simulation, not a tenant call.
import { InputError, normalizeCall } from './call.js';
import { catalogue } from './intentCatalogue.js';
import { classifyConsole } from './consoleIntents.js';

const MAX_SELECTION = 50;

function cleanSelection(value, field, available) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_SELECTION) throw new InputError('bad_selection', `${field} must be a list of at most ${MAX_SELECTION} intent ids`);
  const unique = [...new Set(value)];
  if (unique.length !== value.length || unique.some((id) => typeof id !== 'string' || !available.has(id))) {
    throw new InputError('bad_selection', `${field} contains an unknown or duplicate intent id`);
  }
  return unique;
}

export function simulateSelection({ body, customIntents = [], liveIntents = null }) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new InputError('bad_request', 'a JSON object is required');
  const call = normalizeCall(body.call);
  const cat = catalogue(customIntents, liveIntents);
  const available = new Map(cat.intents.map((row) => [row.name, row.effective]));
  const applicationIntentIds = cleanSelection(body.applicationIntentIds, 'applicationIntentIds', available);
  const useOwnIntentSelection = body.useOwnIntentSelection === true;
  if (body.useOwnIntentSelection !== undefined && typeof body.useOwnIntentSelection !== 'boolean') throw new InputError('bad_selection', 'useOwnIntentSelection must be a boolean');
  if (useOwnIntentSelection && body.agentIntentIds === undefined) throw new InputError('bad_selection', 'agentIntentIds is required when the override is on (use [] to resolve no intent)');
  const agentIntentIds = cleanSelection(body.agentIntentIds, 'agentIntentIds', available);
  const effectiveIntentIds = useOwnIntentSelection ? agentIntentIds : applicationIntentIds;
  const selected = effectiveIntentIds.map((id) => available.get(id));
  const result = classifyConsole(call, selected);
  const all = classifyConsole(call, [...available.values()]);
  const intents = Object.fromEntries(selected.map((intent) => [intent.name, result.semantic.scores[intent.name]]));
  const intentPatterns = Object.fromEntries(selected.map((intent) => [intent.name, result.deterministic.matched.filter((m) => m.id === intent.name).map((m) => m.label)]));
  return {
    selectionSource: useOwnIntentSelection ? 'agent' : 'application',
    inherited: !useOwnIntentSelection,
    applicationIntentIds,
    agentIntentIds,
    effectiveIntentIds,
    context: { intents, intent_patterns: intentPatterns },
    patternMatches: result.deterministic.matched,
    excludedPatternMatches: all.deterministic.matched.filter((match) => !effectiveIntentIds.includes(match.id)),
    similarity: { class: result.semantic.class, score: result.semantic.score, riskClass: result.semantic.riskClass, riskScore: result.semantic.riskScore },
    wouldRefuse: result.deterministic.matched.some((match) => selected.find((intent) => intent.name === match.id)?.acts),
    simulated: true,
    source: cat.source,
  };
}
