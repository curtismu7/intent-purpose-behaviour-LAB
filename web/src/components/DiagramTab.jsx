import { useEffect, useMemo, useState } from "react";
import PatternDiagram from "./PatternDiagram";
import { getJson } from "../api";

/** The run's hops as the kit's call data, one entry per arrow. The hop actor `app` is the gateway's
 * evaluation engine and `rule` its rules engine — both internal to the diagram's gw box, so only the
 * agent's call arriving (agent→app) maps to an arrow (agent→gw); the internal hops draw nothing
 * rather than being smeared across the diagram. Verdict: the hop's own. */
const HOP_NODE = { app: "gw" };

export function hopCalls(run) {
  if (!run || !Array.isArray(run.hops)) return [];
  return run.hops
    .map((h) => ({ from: HOP_NODE[h.from] ?? h.from, to: HOP_NODE[h.to] ?? h.to, hop: { title: h.label, fact: h.label, verdict: h.verdict ?? "ok", request: h.request, response: h.response } }))
    .filter((c) => c.from !== c.to);
}

const NAMES = [["three-signals", "Three signals"], ["obo", "On-behalf-of"], ["id-jag", "ID-JAG"]];

// Diagrams are diagram-studio/1 data loaded by name from the server (rule 17); nothing is drawn from hand-built nodes here.
export default function DiagramTab({ vertical, resetSignal, run = null }) {
  const [pattern, setPattern] = useState(null);
  const [error, setError] = useState(null);
  const [name, setName] = useState("three-signals");
  useEffect(() => { setPattern(null); getJson(`/api/diagram?vertical=${encodeURIComponent(vertical)}&name=${name}`).then(setPattern, (e) => setError(e.message)); }, [vertical, name]);
  // The signals tab's last run's hops ride on the matching arrows: the expanded box shows what went over the wire.
  const withHops = useMemo(() => {
    if (!pattern) return null;
    const calls = hopCalls(run);
    if (!calls.length) return pattern;
    const steps = pattern.steps.map((st) => ({ ...st }));
    let ci = 0;
    for (const st of steps) if (st.from === calls[ci]?.from && st.to === calls[ci]?.to) st.hop = calls[ci++].hop;
    return { ...pattern, steps };
  }, [pattern, run]);
  if (error) return <p className="field-error" role="alert">Could not load the diagram ({error}).</p>;
  return (
    <>
      <div className="seg" role="group" aria-label="Diagram">
        {NAMES.map(([id, label]) => <button key={id} type="button" aria-pressed={name === id} onClick={() => setName(id)} data-testid={`dg-${id}`}>{label}</button>)}
      </div>
      {withHops ? <PatternDiagram key={name} pattern={withHops} resetSignal={resetSignal} /> : <p className="muted">Loading...</p>}
    </>
  );
}
