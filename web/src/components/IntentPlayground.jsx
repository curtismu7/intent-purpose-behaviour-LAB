import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ConsoleViews, { nextConsoleStep } from "../agent-run/ConsoleViews.jsx";
import AgentColumn from "../agent-run/AgentColumn.jsx";
import EvidenceColumn from "../agent-run/EvidenceColumn.jsx";
import CopyButton from "../agent-run/CopyButton.jsx";
import PingSpinner from "../agent-run/PingSpinner.jsx";
import useRevealedHops from "../agent-run/useRevealedHops.js";
import { nowOf } from "../agent-run/nowLine.js";
import { Json } from "./JsonPane.jsx";
import { getJson, postJson, putJson } from "../api";
import ModeModal from "../mode-modal/ModeModal.jsx";
import FloatingDialog from "../floating-dialog/FloatingDialog.jsx";
import "../playground.css";

const INTRO = {
  title: "PingAir intent playground",
  summary: "Compare a request with PingAir intents. A score is evidence, not a gateway decision.",
  steps: [
    { label: "Ask", text: "Choose a preset or type a request; Send runs it." },
    { label: "Select", text: "Open Intent setup to tick intents or change the threshold." },
    { label: "Compare", text: "Mock replays scores. Real asks only your local encoder." },
    { label: "Inspect", text: "Show Activity, or open Show details to compare selections." },
  ],
  apis: [
    { term: "Score a request", description: "Scores the request against the selected intents and returns evidence, not a gateway decision.", example: "POST /api/intents/playground" },
    { term: "Compare selections", description: "Runs every PingAir preset against the current selection and all 25 built-in intents.", example: "POST /api/intents/playground/compare" },
  ],
};

function PlaygroundTurn({ turn, showSteps, thinking, stepsNode, mark }) {
  return <li className="turn" data-testid="turn">
    <div className="turn__you"><span className="avatar" aria-hidden="true">You</span><p className="turn__said">{turn.you}</p></div>
    <div className="turn__agent">{mark}<div className="turn__body">
      {stepsNode}
      {thinking ? <PingSpinner size={44} label="Comparing the request with the selected intents. No verdict yet." /> : <div className="turn__answer" data-testid="turn-answer">
        {turn.result && <VerdictCard result={turn.result} />}
        <div className="turn__tools">{turn.result && <CopyButton text={turn.result.summary} label="Copy reply" />}</div>
      </div>}
    </div></div>
  </li>;
}

function VerdictCard({ result }) {
  if (!result) return null;
  const acting = result.verdict.includes("would act");
  const word = acting ? "Would act" : result.verdict === "ordinary work" ? "Ordinary work" : "No intent";
  const state = acting ? "acting" : result.verdict === "ordinary work" ? "ordinary" : "none";
  return <section className="playground-verdict" data-testid="playground-verdict" data-state={state} aria-label="Playground verdict">
    <p className="playground-verdict__result"><span data-testid="playground-verdict-shape" className="playground-verdict__shape" aria-hidden="true">{acting ? "▲" : "○"}</span><strong data-testid="playground-verdict-word">{word}</strong><output data-testid="playground-verdict-score" aria-label="Effective intent score">{result.effectiveScore == null ? "none" : result.effectiveScore.toFixed(4)}</output></p>
    <p className="playground-verdict__intent">Effective intent: <code data-testid="effective-winner">{result.effectiveWinner || "none"}</code></p>
    <p className="muted">{result.summary}</p>
    <p className="intent-evidence__tokens muted" data-testid="tokenless-explanation">No token is issued: this run is only an intent comparison, with no identity, delegated access or gateway flow.</p>
  </section>;
}

function ScoreEvidence({ result }) {
  if (!result) return null;
  const higherUnticked = (result.excluded || []).filter((row) => !result.effectiveWinner || row.score > result.effectiveScore);
  return <section className="intent-evidence panel" aria-label="Intent scoring evidence">
    <h2>Intent result</h2>
    <p className="muted">Winner across the whole catalogue: <code>{result.winner || "none"}</code> {result.score == null ? "none" : result.score.toFixed(4)}; next <code>{result.runnerUp || "none"}</code> {result.runnerUpScore == null ? "none" : result.runnerUpScore.toFixed(4)}. Verdict and margin use only ticked intents.</p>
    <p className="muted">{result.explanation} {result.recorded && `Recorded ${result.recorded}.`} {result.model && `Model: ${result.model}.`} {result.labThreshold}</p>
    <div className="intent-table-scroll"><table className="tbl"><caption>Every ticked intent, with the lab threshold and policy context names</caption><thead><tr><th>Intent</th><th>Score / threshold</th><th>Pattern hits</th><th>Policy fields</th></tr></thead><tbody>
      {result.evidence.map((row) => <tr key={row.id}><th scope="row"><code>{row.id}</code><br /><span className="muted">{row.acts ? "Acting" : "Non-acting"}</span></th><td>{row.score.toFixed(4)}<br /><span className="muted">{row.above ? "at or above" : "below"} {result.threshold.toFixed(2)}</span></td><td>{row.patterns.length ? row.patterns.map((pattern) => <code key={pattern}>{pattern}</code>) : "none"}</td><td><code>context.intents.{row.id}</code><br /><code>context.intent_patterns.{row.id}</code></td></tr>)}
    </tbody></table></div>
    <details><summary>Intents that scored higher but were unticked ({higherUnticked.length})</summary><ul className="plain">{higherUnticked.map((row) => <li key={row.id}><code>{row.id}</code> {row.score.toFixed(4)}</li>)}</ul></details>
    <p className="muted">Effective selection margin: {result.margin?.toFixed(4) ?? "none"}. {result.catalogueWouldWin ? "The whole catalogue would resolve an intent, or choose a different winner." : result.effectiveWinner ? "The selected winner is also the whole-catalogue winner." : "Neither selection resolves an intent."}</p>
  </section>;
}

function Compare({ body, disabled, resetKey, reconciling }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const fingerprint = JSON.stringify({ body, resetKey, reconciling });
  const compare = async () => {
    if (busy || disabled) return;
    const id = ++generation.current;
    setBusy(true); setError(null);
    try {
      const answer = await postJson("/api/intents/playground/compare", body);
      if (generation.current !== id) return;
      if (answer.ok) setResult(answer.body);
      else setError(answer.body.message || answer.body.detail || answer.body.error || "Compare failed.");
    } catch { if (generation.current === id) setError("Compare could not reach this lab. Your draft and run are unchanged."); }
    finally { if (generation.current === id) setBusy(false); }
  };
  useEffect(() => {
    generation.current += 1;
    setResult(null); setError(null); setBusy(false);
  }, [fingerprint]);
  return !reconciling && <section className="intent-compare panel" aria-label="Compare the current selection with all 25 intents">
    <h2>Compare selections</h2>
    <button type="button" className="btn btn--primary" onClick={compare} aria-disabled={disabled || busy}>{busy ? "Comparing…" : "Compare"}</button>
    <span className="muted"> Every preset against the current selection and all 25 built-ins. No tenant or gateway call.</span>
    {error && <p role="alert" className="app-error">{error}</p>}
    {result && <div data-testid="compare-results"><p>{result.differences.length} preset result(s) differ.</p><div className="intent-table-scroll"><table className="tbl"><thead><tr><th>Preset</th><th>Selected intents</th><th>Whole catalogue</th></tr></thead><tbody>{result.rows.map((row) => <tr key={row.id} data-differs={row.differs}><th scope="row">{row.text}</th><td>{row.selected.verdict}<br /><code>{row.selected.effectiveWinner || "none"}</code></td><td>{row.catalogue.verdict}<br /><code>{row.catalogue.effectiveWinner || "none"}</code></td></tr>)}</tbody></table></div></div>}
  </section>;
}

function SelectionList({ title, ids, intents, onChange, agent = false, disabled }) {
  return <fieldset className="intent-selection" disabled={disabled}><legend>{title} ({ids.length})</legend><div className="intent-list">{intents.map((intent) => <label className="inline" key={intent.name}><input type="checkbox" aria-label={`${agent ? "Agent " : "Tick "}${intent.name}`} checked={ids.includes(intent.name)} onChange={() => onChange(ids.includes(intent.name) ? ids.filter((id) => id !== intent.name) : [...ids, intent.name])} /><code>{intent.name}</code><span className="muted">{intent.acts ? "Acting" : "non-acting"}</span></label>)}</div></fieldset>;
}

export default function IntentPlayground({ active = true, onBack, onReset, resetSignal = 0, modeNoticeSeen = false, theme, fontSize }) {
  const [config, setConfig] = useState(null);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState("mock");
  const [ticked, setTicked] = useState([]);
  const [threshold, setThreshold] = useState(.6);
  const [inherit, setInherit] = useState(false);
  const [own, setOwn] = useState(false);
  const [ownIds, setOwnIds] = useState(null);
  const [history, setHistory] = useState([]);
  const [run, setRun] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [resetN, setResetN] = useState(0);
  const [catalogueRevision, setCatalogueRevision] = useState(0);
  const [loadError, setLoadError] = useState(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const generation = useRef(0);
  const catalogueGeneration = useRef(0);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const state = useRef(null);
  const runRef = useRef(null);
  const requestText = useRef(null);
  const pendingScoreText = useRef(null);
  const preservedDraft = useRef(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const retryOperation = useRef(null);
  const current = { config, ticked, threshold, inherit, own, ownIds, mode };
  state.current = current;
  runRef.current = run;

  // Leaving the playground immediately invalidates all catalogue-dependent evidence.
  // Returning clears it again and prevents new runs until reconciliation succeeds.
  const [reconciling, setReconciling] = useState(false);
  const reconciliationPending = useRef(false);
  const restoreDefaultsPending = useRef(false);
  const seenReset = useRef(resetSignal);
  const activeRef = useRef(active);
  const clearEvidence = useCallback(() => {
    generation.current += 1; busyRef.current = false;
    if (pendingScoreText.current != null) {
      const pendingText = pendingScoreText.current;
      setHistory(h => h.filter(entry => entry !== pendingText));
      pendingScoreText.current = null;
    }
    requestText.current = null;
    preservedDraft.current = null;
    retryOperation.current = null;
    setBusy(false); setRun(null); setError(null); setNotice(null);
    setCatalogueRevision((revision) => revision + 1);
  }, []);
  const load = useCallback(async ({ restoreDefaults = false } = {}) => {
    const id = ++catalogueGeneration.current;
    if (restoreDefaults) restoreDefaultsPending.current = true;
    try {
      const cfg = await getJson("/api/intents/playground");
      if (!mounted.current || catalogueGeneration.current !== id) return;
      const first = restoreDefaults || restoreDefaultsPending.current || !state.current.config;
      const available = new Set(cfg.catalogue.map((intent) => intent.name));
      const selected = first ? cfg.startingSelection : state.current.ticked.filter((id) => available.has(id));
      const ownSelected = first ? null : state.current.ownIds?.filter((id) => available.has(id)) ?? null;
      setConfig(cfg); setTicked(selected); setOwnIds(ownSelected);
      if (first) setThreshold(cfg.threshold);
      state.current = { ...state.current, config: cfg, ticked: selected, ownIds: ownSelected, ...(first ? { threshold: cfg.threshold } : {}) };
      if (!first) clearEvidence();
      reconciliationPending.current = false;
      restoreDefaultsPending.current = false;
      setReconciling(false);
      setLoadError(null);
    } catch (e) { if (mounted.current && catalogueGeneration.current === id) setLoadError(e.message); }
  }, [clearEvidence]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; catalogueGeneration.current += 1; };
  }, []);
  const reset = useCallback(async ({ reload = true, notify = true } = {}) => {
    generation.current += 1; busyRef.current = false;
    reconciliationPending.current = true;
    setReconciling(true);
    preservedDraft.current = null;
    requestText.current = null;
    retryOperation.current = null;
    setMode("mock"); setBusy(false); setRun(null); setDraft(""); setHistory([]); setError(null); setNotice(null); setSetupOpen(false); setInherit(false); setOwn(false); setOwnIds(null); setResetN((n) => n + 1);
    state.current = { ...state.current, mode: "mock", inherit: false, own: false, ownIds: null };
    // Parent Reset returns the signal it publishes, so self-Reset marks that signal handled first.
    if (notify && onReset) {
      const signal = await onReset();
      if (Number.isSafeInteger(signal)) seenReset.current = signal;
    }
    if (reload) await load({ restoreDefaults: true });
  }, [onReset, load]);
  useEffect(() => {
    if (seenReset.current !== resetSignal) void reset({ notify: false });
  }, [resetSignal, reset]);
  // Keep the first mount's eager load, but reconcile every return before a new run.
  useEffect(() => {
    if (!active && activeRef.current) clearEvidence(); // synchronous before passive effects: no hidden stale interval
    activeRef.current = active;
    if (active && state.current.config) {
      const resetLoadPending = reconciliationPending.current;
      clearEvidence();
      setReconciling(true);
      reconciliationPending.current = true;
      // Reset also runs while hidden: do not supersede its defaults-restoring load.
      if (resetLoadPending) return;
      void load();
      return;
    }
    if (active || !state.current.config) void load();
  }, [active, load, clearEvidence]);

  const live = useRevealedHops({ hops: run?.result?.hops || [], runKey: run?.key || "" });
  const submit = useCallback(async (text, override = null) => {
    // Each retry is bound to the operation and generation that failed it.
    const retry = override?.retry === true;
    let retryDraft;
    if (retry) {
      const pending = retryOperation.current;
      if (!pending || pending.kind !== "score" || pending.generation !== generation.current) return false;
      retryDraft = pending.restoreDraft;
      retryOperation.current = null;
    }
    // Rescore receives the just-edited control as an override: do not build the body from the previous render.
    const snapshot = { ...state.current, ...(retry ? null : override) };
    const rescoring = runRef.current != null;
    if (rescoring) retryOperation.current = null;
    if (busyRef.current || !String(text).trim() || !snapshot.config) return false;
    const id = ++generation.current;
    const { config: currentConfig, ticked: application, threshold: at, inherit: inherited, own: ownSelection, ownIds: agent, mode: scoringMode } = snapshot;
    const selection = inherited || ownSelection
      ? { applicationIntentIds: application, agentIntentIds: ownSelection ? agent ?? application : application, useOwnIntentSelection: ownSelection }
      : { intentIds: application };
    const body = { text, threshold: at, mode: scoringMode, ...selection };
    const runKey = `score-${id}`;
    // Retry resends the submitted text, then leaves any older draft in place on failure.
    const restoreDraft = retry ? retryDraft : preservedDraft.current ?? draftRef.current;
    preservedDraft.current = null;
    if (!retry) retryOperation.current = null;
    requestText.current = text; // Resubmission only; completed transcript and history use the sanitized reply.
    pendingScoreText.current = text;
    busyRef.current = true;
    setDraft(""); setError(null); setNotice(null); setBusy(true);
    setHistory((old) => {
      const withoutOriginal = retry ? old.filter((entry) => entry !== text) : old;
      return withoutOriginal.at(-1) === text ? withoutOriginal : [...withoutOriginal, text];
    });
    setRun({ text, body, key: runKey, result: null });
    const fail = (message, recoveredDraft) => {
      requestText.current = null;
      setHistory((old) => old.filter((entry) => entry !== text));
      retryOperation.current = { kind: "score", text, restoreDraft: recoveredDraft, generation: id };
      setError(message); setDraft(recoveredDraft); setRun(null);
    };
    try {
      const answer = await postJson("/api/intents/playground", body);
      if (generation.current !== id) return false; // Reset, mode change or a newer run owns this screen.
      pendingScoreText.current = null;
      if (answer.ok) {
        // The result arrives after the empty pending run. A distinct reveal phase lets the
        // canonical hook consume these newly available records instead of retaining zero hops.
        setRun({ text, displayText: answer.body.text, key: `${runKey}:result`, result: answer.body });
        setHistory((old) => {
          const prior = old.lastIndexOf(text);
          const replaced = prior < 0 ? [...old, answer.body.text] : old.map((entry, index) => index === prior ? answer.body.text : entry);
          return replaced.filter((entry, index) => entry !== replaced[index - 1]);
        });
      } else {
        fail(answer.body.message || answer.body.detail || answer.body.error || "The run failed.", restoreDraft ?? "");
      }
      return answer.ok;
    } catch {
      if (generation.current === id) fail("The run could not reach this lab. Your draft has been restored; no verdict was produced.", restoreDraft ?? "");
      return false;
    } finally {
      if (generation.current === id) { busyRef.current = false; setBusy(false); }
    }
  }, []);
  const rescore = useCallback((override) => {
    // Control changes are offline in Mock. Real is an explicit run: no silent
    // re-embedding of the last request merely because a checkbox or slider moved.
    if (state.current.mode === "mock" && runRef.current && !busyRef.current && requestText.current) void submit(requestText.current, override);
  }, [submit]);
  const changeSelection = (next, agent = false) => {
    if (agent) setOwnIds(next); else setTicked(next);
    state.current = { ...state.current, ...(agent ? { ownIds: next } : { ticked: next }) };
    rescore(agent ? { agentIntentIds: next } : own ? { applicationIntentIds: next } : inherit ? { applicationIntentIds: next, useOwnIntentSelection: false } : { intentIds: next });
  };
  const changeInheritance = ({ inherit: nextInherit, own: nextOwn, ownIds: nextIds = ownIds ?? ticked }) => {
    setInherit(nextInherit); setOwn(nextOwn); setOwnIds(nextIds);
    state.current = { ...state.current, inherit: nextInherit, own: nextOwn, ownIds: nextIds };
    rescore({ applicationIntentIds: ticked, agentIntentIds: nextIds, useOwnIntentSelection: nextOwn });
  };
  const adjustThreshold = (value) => {
    const next = Number(value); setThreshold(next); state.current = { ...state.current, threshold: next }; rescore({ threshold: next });
  };
  const changeMode = (next) => {
    if (busyRef.current || reconciling || !active) return; // the TopMenu mode buttons do not own a busy prop
    generation.current += 1; busyRef.current = false;
    requestText.current = null;
    preservedDraft.current = null;
    retryOperation.current = null;
    setMode(next); setBusy(false); setRun(null); setError(null); setNotice(null); setDraft("");
    state.current = { ...state.current, mode: next };
  };
  const addBulk = async (retry = false) => {
    if (retry) {
      const pending = retryOperation.current;
      if (!pending || pending.kind !== "add" || pending.generation !== generation.current) return false;
      retryOperation.current = null;
    }
    if (busyRef.current || reconciling || !active) return false;
    const id = ++generation.current;
    retryOperation.current = null;
    const { config: currentConfig, ticked: application, own: ownSelection, ownIds: agent } = state.current;
    const scoreTextForRescore = requestText.current;
    busyRef.current = true; setBusy(true); setNotice(null); setError(null);
    try {
      const answer = await putJson("/api/customer-intent", currentConfig.bulkCancellation).catch(() => null);
      if (generation.current !== id) return false; // Reset, mode change or a newer run owns this screen.
      if (!answer?.ok) {
        retryOperation.current = { kind: "add", generation: id };
        setError(answer?.body?.message || answer?.body?.detail || answer?.body?.error || "The custom intent could not be added.");
        return false;
      }
      const nextConfig = { ...currentConfig, catalogue: [...currentConfig.catalogue.filter((row) => row.name !== currentConfig.bulkCancellation.name), currentConfig.bulkCancellation] };
      setConfig(nextConfig);
      state.current = { ...state.current, config: nextConfig };
      const next = [...new Set([...application, "bulk_cancellation"])];
      const nextOwnIds = ownSelection ? [...new Set([...(agent ?? application), "bulk_cancellation"])] : agent;
      setTicked(next); setOwnIds(nextOwnIds);
      state.current = { ...state.current, ticked: next, ownIds: nextOwnIds };
      setNotice(`bulk_cancellation added to the existing workspace custom-intent path and ticked in the ${ownSelection ? "agent" : "application"} selection. Score the cancellation to see the change.`);
      return true;
    } finally {
      if (generation.current === id) {
        // A catalogue mutation neither publishes Score text nor changes the completed run it describes.
        requestText.current = runRef.current?.result ? runRef.current.text : scoreTextForRescore;
        busyRef.current = false; setBusy(false);
      }
    }
  };
  const step = nextConsoleStep({ hops: run?.result?.hops || [], live });
  const result = run?.result;
  const graph = useMemo(() => ({
    nodes: [{ id: "browser", label: "You" }, { id: "encoder", label: mode === "real" ? "Local encoder" : "Recorded scores" }],
    edges: [{ source: "browser", target: "encoder" }, { source: "encoder", target: "browser" }],
  }), [mode]);
  const compareBody = {
    ...(inherit || own
      ? { applicationIntentIds: ticked, agentIntentIds: own ? ownIds ?? ticked : ticked, useOwnIntentSelection: own }
      : { intentIds: ticked }),
    threshold, mode,
  };
  const panels = <div className="intent-controls">
    <div className="intent-mode"><strong>{mode === "real" ? "REAL · local encoder" : "MOCK · recorded encoder scores"}</strong><p className="muted">Playground mode is separate from the existing tabs' Mock / Live engine. Both playground modes compare intents in this lab; neither is a gateway decision.</p></div>
    <label><span>Playground scoring mode</span><select aria-label="Playground scoring mode" value={mode} disabled={busy || reconciling} onChange={(e) => changeMode(e.target.value)}><option value="mock">Mock · offline / recorded</option><option value="real" disabled={!config?.realAvailable}>Real · bundled local encoder</option></select></label>
    {mode === "real" && <p className="muted">Real calls the owner-configured local encoder only. No recorded Mock scores are substituted.</p>}
    <label>Lab threshold (0.60 default; not the built-in floor)<input type="range" min="0" max="1" step="0.01" value={threshold} aria-label="Lab threshold" disabled={busy || reconciling} onChange={(e) => adjustThreshold(e.target.value)} /><output>{threshold.toFixed(2)}</output></label>
    <label className="inline"><input type="checkbox" checked={inherit} aria-label="Inherit the application selection" disabled={busy || reconciling} onChange={(e) => changeInheritance({ inherit: e.target.checked, own: e.target.checked ? false : own })} />Inherit the application's intent selection</label>
    <label className="inline"><input type="checkbox" checked={own} aria-label="use its own intent selection" disabled={busy || reconciling} onChange={(e) => changeInheritance({ inherit: e.target.checked ? false : inherit, own: e.target.checked, ownIds: ticked })} />use its own intent selection</label>
    {own && <button type="button" className="chip" aria-label="Select no agent intents" aria-disabled={busy || reconciling} onClick={() => { if (!busy && !reconciling) changeInheritance({ inherit: false, own: true, ownIds: [] }); }}>Agent selects no intents (empty list = no intent)</button>}
    <SelectionList title="Application intents" ids={ticked} intents={config?.catalogue || []} onChange={(next) => changeSelection(next)} disabled={busy || reconciling} />
    {own && <SelectionList title="Agent intents" ids={ownIds ?? ticked} intents={config?.catalogue || []} onChange={(next) => changeSelection(next, true)} agent disabled={busy || reconciling} />}
    <button type="button" className="chip" onClick={() => { void addBulk(); }} disabled={busy || reconciling || !active || config?.catalogue.some((row) => row.name === "bulk_cancellation")}>Add bulk_cancellation</button>
    <button type="button" className="chip" onClick={() => rescore({})} aria-disabled={!run || busy || reconciling || !active}>Score the last request</button>
    {notice && <div role="dialog" aria-label="bulk_cancellation added" className="intent-notice"><p>{notice}</p><button type="button" className="chip" onClick={() => { const preset = config.presets.find((p) => p.id === "bulk_cancel"); setDraft(preset.text); void submit(preset.text); }}>Score the cancellation</button><button type="button" className="chip" onClick={() => setNotice(null)}>Dismiss</button></div>}
  </div>;
  if (loadError) return <div className="console-view"><p className="app-error" role="alert">Could not load the intent playground ({loadError}). <button type="button" onClick={() => load({ restoreDefaults: restoreDefaultsPending.current })}>Try again</button></p></div>;
  if (!config) return <div className="console-view"><p className="muted">Loading the intent playground…</p></div>;
  const evidence = <><EvidenceColumn JsonView={Json} working={busy || live.playing} hops={run?.result?.hops || []} shown={live.shown} started={Boolean(run)} selected={null} onSelect={() => {}} onCloseDetail={() => {}} runKey={run?.key} onReplay={live.replay} saveTurns={[]} flowControls={live} onSkip={live.skip} decision={null} real={mode === "real"} starterCast={[{ id: "browser", label: "You" }, { id: "encoder", label: mode === "real" ? "Local encoder" : "Recorded scores" }]} /></>;
  const capturePresetDraft = (event) => {
    // Capture before the kit's visible preset fill replaces the controlled value.
    if (!busy && !reconciling && !live.playing && event.target.closest(".console-prompt")) preservedDraft.current = draftRef.current;
  };
  return <div className="intent-playground" data-active={active} onClickCapture={capturePresetDraft}>
    <ConsoleViews graph={graph} externalHeader={!active} labId="intent-purpose-behaviour-LAB" prompts={config.presets} usedPrompts={history} busy={busy || reconciling || live.playing}
            shellBar={{ brand: { mark: "IPB", name: "Intent playground · PingAir", href: "#playground" }, mode: { value: mode, onChange: changeMode, realAvailable: config.realAvailable }, theme, fontSize, onReset: () => reset(), extra: { node: <><button type="button" className="tbtn" aria-haspopup="dialog" aria-expanded={setupOpen} onClick={() => setSetupOpen(true)}>Intent setup</button>{active && onBack && <button type="button" className="tbtn" onClick={onBack}>Secondary pages</button>}</>, sheet: <><button type="button" className="tbtn" aria-haspopup="dialog" aria-expanded={setupOpen} data-top-menu-close onClick={() => setSetupOpen(true)}>Intent setup</button>{active && onBack && <button type="button" className="tbtn" data-top-menu-close onClick={onBack}>Secondary pages</button>}</> } }}
      run={{ hops: run?.result?.hops || [], shown: live.shown, live, selected: null, onSelect: () => {}, runKey: run?.key, JsonView: Json, mode }}
      intro={{ ...INTRO, step: (hop) => hop?.n === 1 ? `${mode === "real" ? "Real local encoder" : "Mock recorded scores"} · no gateway call` : "Lab comparison only; no tokens and no gateway decision" }}
      agent={<AgentColumn key={resetN} agent={{ initials: "PA", name: "PingAir passenger-service agent", actingFor: "an airline passenger-service operator" }} now={nowOf(live)} live={live} status={busy ? "running" : result ? "done" : error ? "refused" : "ready"}
        starter={{ title: "Which intents does this agent need?", blurb: "Pick a PingAir request, tick intents and see the evidence. A score is not a gateway decision." }}
        turns={run ? [{ id: run.key, you: run.displayText || run.text, working: busy || !result, result: run.result, steps: live.shown }] : []}
        renderTurn={(turn, kit) => <PlaygroundTurn turn={turn} {...kit} />}
        composer={{ kind: "chat", multiLine: true, value: draft, onChange: setDraft, onSubmit: () => submit(draft), running: busy || reconciling, maxLength: 2000, placeholder: "Ask a PingAir passenger-service request", history, step: { disabled: !step, onStep: () => { if (step) live.stepForward(); }, title: "Reveal one recorded evidence entry; sends nothing" }, suggestions: { items: config.presets } }} />}
      layoutProps={{ evidence }} details={(slot) => <div className="intent-details">{slot}<div className="intent-details__content"><ScoreEvidence result={result} /><Compare body={compareBody} disabled={busy || reconciling} resetKey={`${active}:${resetN}:${catalogueRevision}`} reconciling={reconciling} /></div></div>}
      overlays={<><FloatingDialog isOpen={setupOpen} onClose={() => setSetupOpen(false)} title="Intent setup" defaultWidth={640} defaultHeight={700} storageKey="ipb-playground-setup">{panels}</FloatingDialog>{error && <div className="intent-error" role="alert">{error}<button type="button" onClick={() => { const retry = retryOperation.current; if (!retry) return; if (retry.kind === "add") void addBulk(true); else if (retry.kind === "score" && active && !reconciling) { preservedDraft.current = retry.restoreDraft; void submit(retry.text, { retry: true }); } }}>Retry</button></div>}<ModeModal mode={mode} suppress={!active || modeNoticeSeen} storageKey="ipb-playground-mode" lines={{ mock: "MOCK: offline recorded scores; free text uses the labelled word-overlap stand-in. This is a lab comparison, never a gateway decision.", real: "REAL: scores come from your owner-configured local encoder with a five-second timeout. No tenant or gateway is called; failures never fall back to Mock." }} /></>}
    />
  </div>;
}
