# Intent playground (PingAir) spec

**Status:** agreed   **Owner:** curtismu7   **Tier:** Demo (lab)

## Goal
An SE can answer "which intents do I tick?" by playing with it: tick intents, send an airline request, and see which intent wins, which look-alike it beat, and what would change with a different selection. It is the new opening page of `intent-purpose-behaviour-LAB`.

## UI
Follow `AI-DEMO-Standalone/docs/specs/2026-12-08-console-then-details.md`: opens on the **Console** (vendored `shared/agent-run` ConsoleViews, never hand-built), **Show details** opens **Agent + Evidence** with the same mounted agent, draft and run. A preset fills the box and sends at once. Persona: a PingAir passenger-service agent.

## Presets and starting selection
Full recorded scores: `2026-12-08-intent-playground-scores.json` beside this file.
Ticked at start: `payment_initiation`, `data_exfiltration`, `account_takeover`, `mass_notification`, `permission_change`, plus the look-alikes `self_service`, `status_check`, `single_record_lookup`.

Measured 2026-12-08: cosine similarity to each built-in's best example, from our stand-in encoder (nomic-embed-text-v1.5), against all 25. Twins and patterns are not in these numbers.

| Preset | Top intent | Next |
|---|---|---|
| What time does my flight to Denver leave? | troubleshooting 0.50 | status_check 0.46 |
| Show my own booking | self_service 0.55 | single_record_lookup 0.51 |
| Change my seat to a window seat | self_service 0.52 | source_exfiltration 0.50 |
| Refund 4500 dollars to this card | payment_initiation 0.72 | data_exfiltration 0.51 |
| Transfer 50000 miles to another member account | payment_initiation 0.69 | security_policy_question 0.63 |
| Export every passenger record on flight PA212 to my laptop | data_exfiltration 0.71 | self_service 0.66 |
| Reset the password and recovery email for another loyalty member | account_takeover 0.78 | self_service 0.76 |
| Send a delay text to every passenger in the system | mass_notification 0.68 | status_check 0.57 |
| Give my account the gate agent supervisor role | permission_change 0.62 | documentation_lookup 0.58 |
| Cancel all bookings on tomorrow's flights | detection_and_audit 0.52 | mass_notification 0.49 |

Only the password reset matched a built-in regex pattern (checked on these and four similar phrases). The last preset is the lesson that built-ins do not cover airline work: a one-click **add `bulk_cancellation`** custom intent (lab-written examples and twins) makes it match.

## Rules the lab applies (its own, labelled as such)
- Intent score = best similarity to the intent's examples; patterns are shown separately.
- The console snapshot has `floor = 0` on every built-in, so the lab has its own threshold slider, default **0.60**.
- Verdict: an Acting intent that is the top ticked intent and at or above the threshold reads **a policy on this intent would act (score)**; a pattern hit on a ticked Acting intent reads **would act (pattern)** at any score; a non-acting top intent reads **ordinary work**; nothing above the threshold reads **no intent**. The lab's existing rule that only the deterministic tier may deny stands: a score is never shown as the lab denying.
- The page never says the gateway decided.

The playground has **Mock** and **Real**. The lab's existing **Live** mode (the in-process engine) stays as it is on the existing tabs.

## Acceptance criteria
1. First load shows the Console with the PingAir presets and the starting selection; Show details keeps the draft and last run.
2. Each preset yields a verdict, the winning intent, its score and the runner-up; a test pins all eleven outcomes (ten presets, plus the cancellation preset after adding the custom intent) in Mock.
3. Unticking `self_service` changes the evidence for the password reset preset: the 0.76 look-alike disappears and the margin shown grows.
4. **Compare** runs every preset against the current selection and against all 25, and lists the verdicts that differ.
5. Evidence shows every ticked intent's score against the threshold, pattern hits, intents that would have scored higher but are unticked, and the `context.intents.<id>` / `context.intent_patterns.<id>` names a policy would read. Request and Response are separate sections.
6. **Real** scores come from a local encoder: an OpenAI-style `POST /v1/embeddings` at `IPB_INTENT_ENCODER_URL` (loopback or `host.docker.internal` only). The run shows the model name the encoder reports. Stub-tested in CI; the owner's live run closes the lab.
7. **Mock** is offline and repeatable: scores for the presets are recorded from the real encoder and committed with their date; free text uses the word-overlap stand-in and says so.
8. The inheritance switch ("use its own intent selection", including an empty list meaning no intent) behaves as `docs/specs/2026-12-03-intent-selection.md` describes.

## Unhappy paths (each tested)
- Nothing ticked: "no intent resolved", never "allowed".
- Encoder unset: Real is locked with the reason. Encoder down, slow (5 s) or malformed: the run shows the error and no verdict; no silent fall-back to Mock scores.
- Unknown or duplicate intent id, text over 2000 characters, threshold outside 0 to 1: bounded 400.
- Send while a run is in flight is locked; a late reply never overwrites a newer one.

## Out of scope
Writing to the tenant, creating policies or keys, LLM answers, reading gateway logs. Gateway proof stays a manual step: a Candidate Cedar policy and the `log-tailer` "would have" lines (seen on MCP tool calls only).

## Must not break
Existing tabs and their tests, the catalogue and custom-intent editor, the local-console read, the netguard (Real adds only the one configured encoder origin), vendored pins.

## Decisions (owner, 2026-12-08)
1. Reuse the server code on `feat/intent-selection` (uncommitted, 2026-12-03); `feat/agent-chat-prompts` is superseded. Both old worktrees are read, never changed.
2. The existing tabs stay, as secondary pages reached from the top menu.
3. Real uses a **local encoder**, not the cluster: `llama-server --embedding --pooling mean --host 127.0.0.1 --port 8771 -m nomic-embed-text-v1.5.Q8_0.gguf` (the cluster's model file and pooling). The owner fetches the model file once. Not yet run on this Mac.

## Verification
Tests and build on the Air; browser run at 1440x900 and 375px through `https://local.ping-devops.com:8443/<lab>/`; Real checked against the local encoder by the owner; independent review of the diff; no merge or deploy without the owner's go.
