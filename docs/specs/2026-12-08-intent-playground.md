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
- Verdict: the threshold applies first, to Acting and non-acting intents alike. An Acting intent that is the top ticked intent and at or above the threshold reads **a policy on this intent would act (score)**; a pattern hit on a ticked Acting intent reads **would act (pattern)** at any score; a non-acting top intent **at or above the threshold** reads **ordinary work**. A top ticked intent below the threshold with no Acting pattern hit reads **no intent**, whether it is Acting or non-acting. At the starting selection, the flight-time, own-booking and window-seat presets therefore read **no intent**, as does the cancellation before `bulk_cancellation` is added. The lab's existing rule that only the deterministic tier may deny stands: a score is never shown as the lab denying.
- The page never says the gateway decided.

The playground has **Mock** and **Real**. The lab's existing **Live** mode (the in-process engine) stays as it is on the existing tabs.

## Acceptance criteria
1. First load shows the Console with the PingAir presets and the starting selection; Show details keeps the draft and last run.
2. Each preset yields a verdict, the winning intent, its score and the runner-up; a test pins all eleven outcomes (ten presets, plus the cancellation preset after adding the custom intent) in Mock.
3. Unticking `self_service` changes the evidence for the password reset preset: the 0.76 look-alike disappears and the margin shown grows.
4. **Compare** runs every preset against the current selection and against all 25, and lists the verdicts that differ.
5. Evidence shows every ticked intent's score against the threshold, pattern hits, intents that would have scored higher but are unticked, and the `context.intents.<id>` / `context.intent_patterns.<id>` names a policy would read. Request and Response are separate sections.
6. **Real** scores come from the encoder bundled in this lab's compose: `IPB_INTENT_ENCODER_URL=http://encoder:8080` by default (loopback or `host.docker.internal` optional outside Docker). `Shelf Start` also starts a one-shot verified model fetch and the encoder; only the encoder waits for the fetch. Mock remains available while it downloads, is down or fails. The run shows the reported model name. CI stubs the encoder; the owner's live run closes the lab.
7. **Mock** is offline and repeatable: scores for the presets are recorded from the real encoder and committed with their date, and are used only while the effective definitions match the recorded built-ins (plus the exactly recorded `bulk_cancellation` when added). Free text, a replaced built-in or any other catalogue change uses the word-overlap stand-in and says so.
8. The inheritance switch ("use its own intent selection", including an empty list meaning no intent) behaves as `docs/specs/2026-12-03-intent-selection.md` describes.

## Unhappy paths (each tested)
- Nothing ticked: "no intent resolved", never "allowed".
- Encoder unset: Real is locked with the reason. Encoder down, slow (5 s) or malformed (including an embedding-dimension change across batches, cache or the request): the run shows the error and no verdict; no silent fall-back to Mock scores.
- Unknown or duplicate intent id, text over 2000 characters, threshold outside 0 to 1: bounded 400.
- Send while a run is in flight is locked; a late reply never overwrites a newer one. Bulk-add and scoring are mutually exclusive, including the header's mode buttons; Reset explicitly invalidates either operation, so a stale custom-intent response cannot restore its catalogue or selection. A failed preset restores the older unsent draft it replaced; Retry resends the preset rather than that draft. Retry is operation- and generation-bound: a failed bulk-add retries that PUT (before or after any Score), never an earlier Score, and a newer operation or Reset prevents the old retry from publishing. A failed Score retains its original only for that explicit private Retry, never in recallable history or later automatic rescoring; its matching raw history entry is removed on both HTTP and network failure, while a successful retry publishes only masked text. Navigating away, Resetting or changing mode during a pending Score removes its raw history before a later reply is ignored; a completed Score's private original remains available for automatic Mock rescoring. A successful Score keeps its own private original across a later Add or Add Retry so control changes can automatically rescore the completed run shown on screen.
- A fresh Compose-managed model volume runs the downloader as UID/GID 1000; ownership is repaired only when UID/GID 1000 cannot write the volume. `http://encoder` without the explicit `:8080` is not the bundled encoder origin.
- Leaving the playground invalidates pending Score and Compare responses and clears catalogue-dependent evidence. Returning keeps that evidence cleared and locks scoring until reconciliation succeeds. Reset from another page clears the hidden draft, history, inheritance selections and pending scores as well as the server workspace; returning while its catalogue GET is pending keeps that defaults-restoring request authoritative instead of superseding it, restoring the starting selection and default threshold. If that GET fails, the visible Try again control retries the same defaults-restoring operation rather than ordinary reconciliation; a successful retry restores the starting selection and default threshold before enabling the controls, and the next Score uses them. Overlapping local Reset POSTs receive distinct monotonic signals even when their responses arrive out of order; every completed Reset gets a fresh authoritative defaults-restoring reconciliation, so no pending or failed load can be mistaken for an already-handled signal. Compare is not published during reconciliation.
- Raw score ranking and the threshold check precede four-decimal display rounding; an Acting pattern still controls its selected winner, and the margin cannot be negative.
- Returning from the custom-intent editor reloads the effective catalogue, preserves selections that still exist, removes deleted ids and clears stale run evidence. An older out-of-order GET cannot restore a superseded catalogue or clear newer evidence. Compare results are invalidated by any changed input, catalogue refresh or Reset, and a late Compare response cannot publish an obsolete table.
- A pattern-driven result names the matched Acting intent as its effective winner, rather than an unrelated similarity winner. Exclude that winner from runner-up candidates and compare the margin with the highest remaining ticked score, clamped at zero. Compare unticked evidence against the effective winner, not the unaffected whole-catalogue similarity winner.
- Opening, Reset and mode changes draw You and the relevant recorded/local scorer with their two neutral routes; no hop numbers, verdicts, tokens or lit edges are invented. The intentionally unlabeled scorer keeps its explicit graph identity rather than substituting a generic actor name. A successful completed turn and its recalled composer history use the response's masked text, while automatic Mock rescoring retains the original request internally only for the current run; the later recalled history remains masked.
- Real warm-ups are deduplicated and publish one immutable vector snapshot; concurrent runs never score against another run's partially applied vectors. More than 1,000 effective definitions is a named `too_many_definitions` error before embedding. Any missing vector needed by an otherwise valid run is re-fetched; eviction never turns a missing vector into a zero score.

## Out of scope
Writing to the tenant, creating policies or keys, LLM answers, reading gateway logs. Gateway proof stays a manual step: a Candidate Cedar policy and the `log-tailer` "would have" lines (seen on MCP tool calls only).

## Must not break
Existing tabs and their tests, the catalogue and custom-intent editor, the local-console read, the netguard (Real adds only the one configured encoder origin), vendored pins.

## Decisions (owner, 2026-12-08)
1. Reuse the server code on `feat/intent-selection` (uncommitted, 2026-12-03); `feat/agent-chat-prompts` is superseded. Both old worktrees are read, never changed.
2. The existing tabs stay, as secondary pages reached from the top menu.
3. **Superseded by the bundled-container decision below.** Real uses a local embedding encoder, not the cluster or an LLM answer; it is not an owner-started `llama-server` process. Docker Compose ships the pinned multi-arch server plus a one-shot `encoder-model` service. The 146,146,432-byte model is downloaded to a temporary name, size- and SHA-256-checked, then renamed. `INTENT_MODEL_DIR` can point at a directory that already holds the verified file; the default is a Compose-managed volume rather than an auto-created root-owned host directory. A one-shot root-only entrypoint owns `/models` to UID/GID 1000 and drops to UID/GID 1000 with every capability set cleared before the fetch; the encoder and downloader processes remain non-root with no privilege escalation. No encoder port is published; the model mount is read-only in the encoder. The server uses `--embedding --pooling mean -c 8192 -b 2048 -ub 2048 --parallel 1 --host 0.0.0.0 --port 8080 -m /models/nomic-embed-text-v1.5.Q8_0.gguf`. The default endpoint is `http://encoder:8080`, available to the lab's netguard only during a Real run. Tests do not download the model. The one-time model download is 146 MB. The post-verification encoder RSS after a complete catalogue cache fill was approximately 261 MiB. Real splits exemplars into bounded requests (at most 32 per request), each with the same five-second timeout; the first complete cache fill took approximately 16 seconds and a repeated request 0.12 seconds. Startup is independent: Mock is usable while the download or encoder is unavailable or has failed.

## Verification
Tests and build run sequentially on this Mac when the Air is unavailable. Chromium verification covers 1440x900 and 375px through `https://local.ping-devops.com:8443/intent-purpose-behaviour/`, with no unexpected page, console, request or asset failures. The isolated Docker Real run used the owner's existing model, mounted read-only; it did not download the model or use a tenant. Encoder-down verification requires a visible error, no verdict/evidence, no Mock substitution, and successful Mock recovery. Compose Stop must stop all three services and leave the proxy down page working. The three pinned-kit CSS finding groups are documented in the README rather than editing shared source. Independent review of the exact committed diff and green GitHub checks precede hand-off; no merge or deploy without the owner's go.
