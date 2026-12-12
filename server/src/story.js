import { DEFAULT_VERTICAL, fillDeep, VERTICALS } from './cast.js';
import { BANNER, BASELINE_KINDS, BASELINE_KIND_TITLES, BASELINE_SCRIPT, CLAIMS, CLAIM_LABEL, FIELD_SOURCE, FIELD_SOURCE_LAB, INTENTS, INTENT_CONFIG, PURPOSE_PROFILE, INTRO, RELEASE, SCENARIOS, TALK_TRACK, TITLE } from './data.js';
import { IDJAG_SCENARIOS, OBO_SCENARIOS } from './oauth.js';
import { DEFAULT_POLICY, SWAGGER_FIELDS } from './policy.js';
import { buildAutoStory, toApi } from './story/autoScript.js';
import { PRESETS, STARTING_SELECTION, runPlayground } from './intentPlayground.js';

export const PLAYGROUND_PRESETS = [
  { ...PRESETS.find((preset) => preset.id === 'own_booking'), outcome: 'allowed' },
  // This tag only makes the shared chooser retain a distinct second example. The verdict
  // slide is replaced with the actual local result below, never called Narrowed or Refused.
  { ...PRESETS.find((preset) => preset.id === 'password_reset'), outcome: 'narrowed' },
];

// Auto Story is made from real playground runs, not generic words about a gateway or token flow.
export async function buildPlaygroundStory(legacy) {
  const chosen = PLAYGROUND_PRESETS;
  const runs = await Promise.all(chosen.map(async (preset) => (await runPlayground({ body: { text: preset.text, intentIds: STARTING_SELECTION, mode: 'mock' }, realtime: true })).hops));
  const built = buildAutoStory({ site: { story: { header: 'Choose the intents a passenger-service agent needs', lead: 'Compare ordinary requests and dangerous requests with the same local catalogue. Scores are evidence, not a gateway decision or a token flow.' } }, prompts: chosen, runs, mode: 'mock' });
  // The gateway-shaped generic verdict cannot describe a tokenless local comparison. Show the
  // playground's own effective verdict, score and no-gateway boundary without changing shared code.
  chosen.forEach((preset, index) => {
    const response = runs[index]?.at(-1)?.response?.body;
    if (!response) return;
    preset.verdict = response.verdict;
    // Only the first run has hop-kind keys. Later runs use system-chapter keys, so
    // overwriting hop-agent-reply-1 here would attach the wrong reply to prompt one.
    if (index === 0) for (const kind of ['guided', 'tool-dispatched', 'agent-reply']) {
      const hops = runs[index].filter((hop) => hop.kind === kind);
      hops.forEach((hop, hopIndex) => {
        const step = built.doc.steps[`hop-${kind}-${hopIndex + 1}`];
        if (step) step.text = `${hop.title}. ${hop.narrative}`;
      });
    }
    const laterSteps = built.steps.filter((step) => step.key.startsWith(`sys-${index + 1}-`));
    laterSteps.forEach((step, stepIndex) => {
      const hop = runs[index][stepIndex];
      if (hop) built.doc.steps[step.key].text = `${hop.title}. ${hop.narrative}`;
    });
    built.doc.slides[`verdict-${index + 1}`] = {
      title: response.verdict,
      lead: `${response.effectiveWinner || 'no effective intent'} ${response.effectiveScore == null ? '' : response.effectiveScore.toFixed(4)}. ${response.explanation}`,
      colA: { heading: 'The local comparison', lines: response.evidence.map((row) => `${row.id} ${row.score.toFixed(4)}${row.above ? ' · at or above the lab threshold' : ''}`) },
      colB: { heading: 'Decision boundary', lines: ['Scores are evidence only', 'No token is issued', 'No gateway decision was made'] },
      verdict: `${response.summary} No gateway decision was made.`, header: null, image: null, wide: false, style: null,
    };
  });
  if (built.doc.slides.simulated) {
    built.doc.slides.simulated.colA.lines = ['Recorded intent scores are shown as evidence', 'No token or gateway decision is made'];
    built.doc.slides.simulated.colB.lines = ['Only the local encoder is called', 'Empty selections make no encoder request'];
  }
  built.doc.opening.colA.lines = chosen.map((preset) => `${preset.id === 'password_reset' ? 'A password-reset request' : 'An own-booking request'}: local intent comparison`);
  const closeEvidence = chosen.map((preset, index) => `${runs[index]?.at(-1)?.response?.body?.verdict || 'no recorded result'}: ${preset.id}`);
  if (built.doc.slides.close) {
    built.doc.slides.close.title = 'What the comparisons found';
    built.doc.slides.close.lead = 'Local intent scores, not gateway decisions.';
    built.doc.slides.close.colA = { heading: 'Local comparisons', lines: closeEvidence };
    built.doc.slides.close.verdict = 'Every step is in Show details, for any comparison you make.';
  }
  return { ...legacy, ...toApi(built), unknownKinds: built.unknownKinds, playgroundPresets: chosen };
}

export const rawStory = () => ({ title: TITLE, intro: INTRO, banner: BANNER, claims: CLAIMS, purposeProfile: PURPOSE_PROFILE, intents: INTENTS, intentConfig: INTENT_CONFIG, scenarios: SCENARIOS, talkTrack: TALK_TRACK, baselineTitles: BASELINE_KIND_TITLES });

// The story with the cast filled in. Tokens shown in the UI are mock-issued teaching values (rule 4).
export function buildStory(cast, vertical) {
  const s = fillDeep(rawStory(), cast);
  return {
    title: s.title, intro: s.intro, release: RELEASE, claimLabel: CLAIM_LABEL, banner: s.banner,
    claims: s.claims, purposeProfile: s.purposeProfile, intents: s.intents, intentConfig: s.intentConfig, fieldSource: FIELD_SOURCE, fieldSourceLab: FIELD_SOURCE_LAB, swaggerFields: SWAGGER_FIELDS, policyDefaults: structuredClone(DEFAULT_POLICY),
    scenarios: s.scenarios.map(({ id, title, lesson, agent, declares, call, expected }) => ({ id, title, lesson, agent, declares, call, expected })),
    baseline: { kinds: BASELINE_KINDS, titles: s.baselineTitles, script: BASELINE_SCRIPT },
    obo: OBO_SCENARIOS, idjag: IDJAG_SCENARIOS,
    talkTrack: s.talkTrack, cast, vertical, verticals: Object.keys(VERTICALS),
  };
}

// docs/talk-track.md is generated from the same data the UI reads (`npm run talk-track`); a test fails if they drift.
export function renderTalkTrackMarkdown(cast) {
  const s = buildStory(cast, DEFAULT_VERTICAL);
  const parts = ['# Talk track', '', '<!-- Generated from server/src/data.js by `npm run talk-track`. Do not edit by hand. -->', '', `> ${s.claimLabel}: every product claim here comes from the Ping ID4AI Workforce H2 2026 deck (release ${s.release}).`, ''];
  for (const t of s.talkTrack) parts.push(`## ${t.title}`, '', t.say, '');
  parts.push('## The eight calls on the Three signals tab', '');
  s.scenarios.forEach((sc, i) => parts.push(`${i + 1}. **${sc.title}** (${sc.expected} with the default policy). ${sc.lesson}`));
  return `${parts.join('\n')}\n`;
}
