# Intent selection spec

**Status:** draft **Owner:** curtismu7

## Goal
Add an interactive Classify Intent section to the Intent catalogue so a presenter can demonstrate application intent defaults, an agent key's wholesale override, and the context the policy receives. The configuration behavior is simulated from the console guidance; no real gateway configuration is changed.

## Acceptance criteria
1. With agent override off, a request resolves only against the application selection, not the whole catalogue.
2. With override on, the agent selection replaces the application selection, including when the agent selection is empty.
3. The response exposes `context.intents.<id>` similarity scores and `context.intent_patterns.<id>` matches for the effective selection only; unselected matches are reported separately as excluded.
4. The UI provides application and agent pickers, an explicit override switch, a request example, effective selection and an explanation of inheritance versus empty override. Reset restores the demonstration defaults.
5. Unknown, duplicate, excessive or malformed selections return bounded 400 errors; no configuration is persisted to a tenant.

## Unhappy paths
- Empty application selection produces no selected-intent context.
- Empty agent selection with override on produces no selected-intent context even if the application or unselected catalogue patterns match.
- Unknown intent ids, malformed request bodies, oversized selections and invalid calls are refused without a stack trace.
- Failed API calls display a visible error and retain the current selection for correction.

## Out of scope
- Real tenant writes, real gateway policy evaluation or proving the unverified product behavior.
- Redesigning the catalogue or converting the lab to the final UI standard.

## Protected / must not break
The existing whole-catalogue simulator and its tests, custom intents, local-console read mode, workspace isolation, masking, route-table behavior and shared vendored components. UI remains token-based and responsive.

## Verification plan
Server contract and regression tests, browser-driven React tests against the real Express app, full suite and UI checks on the Air if available, then real-browser desktop and 375px checks through the lab-proxy hostname. Independent review of the diff before any merge; no deploy or publication without the owner's go.
