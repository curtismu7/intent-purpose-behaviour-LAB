# Intent Purpose Behaviour LAB

A simulation of the "Intent, Purpose and Behaviour" release claims, plus the two token flows marked new in the same release: three signals asked of every call, on-behalf-of, and ID-JAG — now with the console's **real intent catalogue**: the 25 built-in Privilege intents measured on the local console (2026-11-18), and a customer-intent editor that authors the demo family's own intent under the console's clone-replaces-builtin rule.

Tier: Demo
Repo: https://github.com/curtismu7/intent-purpose-behaviour-LAB
Catalog: D101

Source: the Ping ID4AI Workforce H2 2026 deck, slide 48 (release 2026-11-02). **Every product claim is a Ping release claim, UNVERIFIED on our tenant.** One thing IS measured: the intent catalogue on the new **Intent catalogue** tab is a snapshot of the local Privilege console's own `GET /v1/aiintents` (2026-11-18, sanitised: tenant and ids stripped) — those 25 intents, their exemplars, twins, regex patterns, Acts and Floor are the console's, not the deck's. Nothing here calls a real gateway, identity provider or tenant, and nothing leaves your machine.

## What is simulated

**Mock mode (default).** Everything runs offline in one process, from tables. The decision for each scripted call comes from a table generated from the lab's own engine (`server/src/mockTable.json`; a doctor check and a test fail if it drifts). Tokens in the on-behalf-of and ID-JAG tabs carry a placeholder signature, and every check result comes from a table. The "gateway", the policy and the scoring are the lab's own rules.

**Live mode (owner-run, still local).** The local real engine: real RS256 signing with an RSA key generated in this process (never written anywhere), real verification, real baseline learning over the calls you fire, and your own calls judged by the real classifier. The "issuer", the "MCP server" and the "partner app" are function calls inside the process. Live never leaves loopback and never touches a tenant. The mode chip in the header and the MOCK or REAL modal say which mode you are in.

What it shows:

1. **Three signals.** Intent (what is the call trying to do), purpose (was this agent key ever issued for it) and behaviour (does this agent normally do this) are asked of every call, deliberately not one score. Only the deterministic tier (pattern matches, purpose findings) can refuse; the scored signals (similarity, anomaly) alert or ask a person, and the editable policy rejects any attempt to make a score deny. Eight calls across four vertical packs (airlines, finance, health, retail); the default story is PingAir Airlines (a fictional airline; the name comes from the shared brand file `server/src/brand/airlineBrand.js`), and a saved config that picks `finance`, `health` or `retail` keeps working. A `customer.config.json` that still sets `cast.brand` to an older airline name keeps winning, because it is your override: delete that line (or the file) to get PingAir Airlines.
2. **Baseline.** An agent builds its normal. Enforcement is OFF until the baseline is established ("a new agent is never blocked for being new"), then an out-of-pattern call asks a person or raises an alert, never a silent block.
3. **On-behalf-of.** A local RFC 8693 token exchange: the caller's token is swapped for one minted for the MCP server (`aud`, an `act` claim) and the backend validates it. The deck says the backend validates a token issued to it and that `act` preserves the original caller; the specific checks the lab's backend runs (signature, issuer, audience, expiry, `act`) and the 300 second lifetime are the lab's own rules. Failure cases included.
4. **ID-JAG.** Two issuers: the user's IdP issues an identity assertion grant, the gateway redeems it at the partner app's own issuer. The deck claims no shared credential and no re-consent; the lab models neither a consent step nor client authentication on the redeem leg, so it cannot demonstrate that claim, and its panel says what the mock does rather than proving it. (The standalone walkthrough is the sibling `id-jag-standalone-LAB`; this lab does not import from it.)
5. **Diagram.** ReactFlow, drawn from diagram-studio/1 data loaded by name: movable boxes, Simulate, speed, Reset (restores box positions).
6. **Intent catalogue.** The console's 25 built-in intents (measured 2026-11-18 on the local Privilege desktop console): twelve **Acting** intents whose real regex patterns may hard-refuse a call, thirteen **sibling** intents that exist so ordinary work does not score as risk. Every card shows the console's own Exemplars, Twins (the benign look-alike), Patterns, Acts and Floor. A simulator classifies any phrase against the whole catalogue by real pattern match and by the similarity stand-in.
7. **Customer intent.** Author the demo family's own intent: clone the console's `data_exfiltration` (template provided), edit its real regexes, exemplars and twins, save it to your workspace, and watch the console's clone rule — a custom intent with a built-in's name replaces the built-in wholesale, and the gateway resolves your copy first. Hostile patterns (catastrophic backtracking shapes) are refused at compile time with a reason.
8. **Talk track.** Also in `docs/talk-track.md`.
9. **What Privilege did.** Under each result, the shared trace panel shows the exact request, the exact response and the decisions in between. For the lab's own simulated gateway every decision is one the engine really computed ("checked"); for the real AI Guard call (Real mode, owner-run) the gateway reports no per-check detail, so decisions are only "inferred" or "observed".

Field names for intents (`AIIntent`), purpose (`PurposeProfile`), behaviour (`BehaviourConfig`) and on-behalf-of (`OBO`, with `Redeem` as the ID-JAG second leg) come from the Privilege console swagger of 2026-10-31, and the intent catalogue's contents are measured from the console of 2026-11-18. That still leaves lab-invented: the similarity stand-in (word overlap, where the product uses an encoder), the scoring points, the reason codes, the alert and ask thresholds and the refusal switches — all tagged "lab-invented" in the policy editor.

## Run from a clone

Prerequisites: Node 26 or newer. Docker only if you use the Docker form. Mock mode works with no setup at all: no tenant, no credentials, no settings file.

```
git clone https://github.com/curtismu7/intent-purpose-behaviour-LAB.git
cd intent-purpose-behaviour-LAB
npm ci
npm run build
npm start
```

Open http://localhost:7100/. Or in one step: `./scripts/run.sh` (installs and builds if needed, runs the doctor, starts).

## Settings file

Optional local settings live in `.env` beside `docker-compose.yml` (mode 600; never commit it). See `.env.example`. No settings file or credentials are needed for Mock.

- `IPB_LAB_MODE` (optional): `mock` (default) or `live`, the mode the existing pages open in. The header toggle switches per visit. A bare `MODE` is not used.
- `IPB_INTENT_ENCODER_URL` (optional): the playground Real encoder base. Docker defaults to `http://encoder:8080`; outside Docker use a loopback or `host.docker.internal` base. No path, credentials or visitor-supplied endpoint is accepted.
- `INTENT_MODEL_DIR` (optional): bind-mount a directory containing a previously verified model. By default, the one-time fetch uses the Compose-managed `encoder-models` volume; a one-shot ownership initializer fixes `/models` then drops UID/GID 1000 and every capability before the non-root fetch; no manual host-directory permission fix is needed. The encoder mounts the model read-only.

## Ports, and what to do if the port is taken

```
Ports: intent-purpose-behaviour-LAB listens on 7100 (set with PORT, default 7100).
Port range for this app: 7100-7149.

If the port is taken:
1. Find what is using it:
   lsof -iTCP:7100 -sTCP:LISTEN -n -P
2. If it is an old copy of this app, stop that process: kill <PID>.
3. If it is something else, stop it, or start this app on another port:
   PORT=<other port> npm start
4. Do not use 8080, 5173, 3000, 4000, 4400, 4510, 4600-4601, 18080, 19080 or 19090.
```

Other variables: `VITE_PORT` (Vite dev server, default 7101, `npm run dev -w web`), `HOST_PORT` (Docker host port, default 7100). Keep all of them inside 7100-7149.

## Mock and live modes

The header has a **Mock / Live** toggle on every page, and the mode chip and the MOCK or REAL modal that opens the page show the same mode. Mock reads the tables. Live runs the real engine: real signing and verification, a real baseline learner of your own, and a form for your own call. Both modes are loopback-only with zero outbound calls (a test asserts it).

### What you type is masked, and what the server refuses

Masking is done by the shared masker (shared-masker 1.4.0, commit `9bc664a`), copied unchanged into `server/src/shared/mask.js` and `hygiene.js` (never imported across repos, never symlinked) and reached through one adapter, `server/src/mask.js`, which keeps the names the rest of the app uses (`cleanInput`, `looksLikeCredential`, `maskResponseText`, `maskDeep`). Marks are exactly `[masked]`. **It is a heuristic, not a guarantee. Do not type a real credential.**

- **Typed text** (a description, an argument value) goes through `cleanInput`: the shared masker first (keyword and value in every written form it knows: `password: x`, `pw=x`, `my password is x`, `password x1y2z3`, JSON and JSON-in-a-string, `Authorization:` lines, `Bearer ...`, URL userinfo with or without a scheme, JWTs, `sk-`/`ghp_`/`AKIA` style keys, PEM blocks, long opaque runs, percent-encoding of any depth, look-alike and invisible characters), then the removal of control characters, bidi controls and invisible tag characters, then five rules of this app's own for gaps in the shared masker (`TYPED_EXTRAS` in `server/src/mask.js`, each with a test): a bare single run of 20 or more letters, digits, `-` and `_` with a 16-character part and at least one letter and digit (the shared floor is 32); `//token@host` with no colon (read as an e-mail address by the shared masker; `ssh://git@host` stays); `api_key_<secret>` joined by an underscore; a SHORT value after `password -` (1 to 3 characters, or 4 to 5 with a digit or symbol); a user and password written as a pair, `login: bob / x`.
- **Answers.** Every JSON answer is passed through the response mask (strings and object keys), including error details, hop panes, the story and the diagrams. The two token flows (On-behalf-of, ID-JAG) take no typed text and show MOCK-ISSUED tokens raw on purpose, so only their token-bearing parts (the tokens, the request forms, the hop panes, the keys, and the `proof` prose, in which a list of schema field names reads like a secret to the masker) are exempt; the rest of those answers is masked like any other. `traceId` is the only opaque key: the app writes it itself and shows it raw (the shared masker reads a bare 32-character run as a key). What the workspace store keeps (the run list and the Live baseline log) is masked when it is written.
- **What it still misses:** the shared masker's documented limits apply (its README, "Known limits"): a bare word with no keyword and no shape ("swordfish"), a 20 to 31 character random value that is hex only, a passphrase of plain words, a value after a plain space that is shorter than 6 characters or has no digit (`password hunter`), a keyword split by an ordinary space or a letter, look-alike letters it does not fold. A pure-hex run under 32 characters is left alone on purpose: digests, UUIDs and trace ids are ordinary text.
- **False-positive tradeoff.** Measured on the shared ordinary corpus (1926 strings: `password reset`, `token bucket`, `secret garden`, `Boarding pass: №5`, `ssh://git@host`, digests, trace ids, UUIDs, localised text): 0 change in the adapter. The price is over-masking where a rule is broad: `password - ok` and `pw - no` (a short value after a password word and a dash), `login: yes / no` (a pair), `token: refresh` (a colon after a keyword introduces a value), and `token 300000`. The shared masker also masks the keyword with its value (`please use password x1y2z3` becomes `please use [masked]`).
- **Refused, never echoed, never cut:** a tool name or an argument name that looks like a credential (or is 24 or more hex digits) is refused with 400 (`bad_tool`, `bad_args`); a description over 200 characters, an argument value over 64, a tool over 64, more than 8 arguments or a workspace id over 40 is refused whole (400), never silently cut. Lengths count what you typed, before masking. Error texts are fixed and never repeat what was typed (not even a slice of a key name).
- **Workspace ids:** an `X-Workspace` that looks like a credential (24 or more hex digits, with or without dashes; a prefix such as `sk-`, `pw-`, `token-`, `key-`; anything the shared `isCredentialId` flags, such as `w-password-abc123`; a bare opaque run) gets `400 bad_workspace` before any slot is taken and is never echoed. The page makes `w-` plus 16 hex digits, and if the server refuses a stored id it throws it away, makes a new one and retries once.
- **The HTTP edge** (the shared Express recipe, `app.js`): one route table drives `405` with `Allow` (HEAD wherever GET is); a charset other than utf-8 is `415 {"error":"unsupported_charset"}` and nothing is logged (the app logs no request at all); a malformed escape (`/%`, `/%zz`) is `400 bad_request`; the page shell answers only GET/HEAD for page addresses (`isPageAddress`, and this app's pages have no dot in them) from a client that did not ask for something else, so `/assets`, `/assets/`, `/favicon.ico`, `/.env` and a missing asset are a JSON `404 {"error":"not_found"}`, never a 200 page; every other unknown path (any method) is that JSON 404; a thrown error is `400 bad_request`, `413 too_large`, `415 unsupported_charset` or `500 internal`, never a message, stack or path. A client that sends no `Accept` header or `*/*` still gets the page for a page address (curl, fetch); the shared recipe asks for `text/html` only.
- **The browser console** shows the deliberate 4xx answers above (a refused tool name, an over-long value, a 404 for a missing file) as ordinary network messages.

## Health, doctor and reset

```
npm run doctor   # 16 checks; PORT=7109 npm run doctor to use a spare port
npm run reset    # clears the default workspace's runs and live baseline (the UI Reset also restores the policy and the diagram)
```

`GET /api/health` returns `demo-health/1`. The workspace id comes in `X-Workspace`; every hop carries a W3C `traceparent`. Presenter mode: press `P` (Esc leaves). `npm run mock-table`, `npm run talk-track` and `npm run content-pack` regenerate the generated files. The shared standalone drift and CSS checks (`check-drift.sh`, `check-css.sh`) are run by hand before a release; CI does not run them. See `docs/safety.md`.

## What each layer logged for a run

Under the **Three signals** and **On-behalf-of** tabs, the panel "What each layer logged for this run" shows one run's rows across six layers (person, agent, Authorize, Privilege, gateway, resource). Mock rows are the mock's own events. Live runs are recorded too: the lab's in-process engine computed their rows, so they are simulated, and the panel says the engine computed them. Nothing is read from a log.

- **Where the lab's logs live.** The lab's standard output (`docker compose logs`): one line per policy-point decision, `<time> intent-purpose-behaviour-lab decision step=... actor=... result=passed|stopped|unclear run=...`. The lab reads its own output back in no mode.
- **Not logged, and why.** Person (no sign-in step: the caller is a sample identity). Authorize (the lab does not call PingOne Authorize). Privilege for the OBO run (the flow has no Privilege policy step). Resource for the evaluate run (it does not call the MCP server). The ID-JAG run is not recorded yet: it has no panel. Real privilege-check (`/api/privilege-check`) is not recorded yet: its reply is the gateway's own decision, and the lab has no measured mapping of that reply to panel rows. So no Real run has a record.
- **Time.** Each row's time is when the lab computed it, and the stdout line carries the same time. Nothing is re-run to build a record.
- **Mode.** A run is kept in the mode it was made in. A run of the other mode is not found.
- **Reset** clears the workspace's runs with its other state, and the page's run panel shows the record only for the run on screen.
- **Not verified.** The rows describe what this lab's own engine decided. They say nothing about what a Ping product did on a tenant.

## Docker (optional)

```
HOST_PORT=7100 docker compose up --build -d
```

The lab container publishes to 127.0.0.1 only (a test pins it). Use OrbStack, not Docker Desktop. `IPB_LAB_MODE=live` opens the existing pages in Live mode. Open the lab through https://local.ping-devops.com:8443/intent-purpose-behaviour/ when the shared lab-proxy is running.

Shelf Start or `docker compose up --build -d` starts three services: the lab, a one-shot model fetch, and the pinned llama.cpp encoder. The lab does not depend on either encoder service, so the playground's **Mock** stays usable while the model downloads, the encoder is loading, or either service has failed. The encoder publishes no host port.

On first start, `encoder-model` downloads **146 MB** (146,146,432 bytes) of the pinned `nomic-embed-text-v1.5` Q8 model at revision `0188c9bf409793f810680a5a431e7b899c46104c`. It checks the exact byte count and SHA-256 before atomically renaming the file. Subsequent starts verify the existing file without downloading it. After the verified local test, including one complete catalogue cache fill, encoder RSS was approximately **261 MiB** (Docker's total reported usage, including mapped model data, was 247 MiB). The first Real request caches the catalogue in bounded batches and can take about 16 seconds; subsequent requests for the same definitions are much faster. Tests never download this model.

Playground **Real** sends only the request and catalogue exemplars to the configured local encoder and returns the reported model name. It refuses a missing, misconfigured, timed-out or malformed encoder response rather than substituting Mock scores. This is intent evidence for the lab, not a tenant or gateway decision.

## Tests

```
npm test    # server (node --test), web (vitest, drives the UI against the real server), scripts
```

On Node 26: 1431 tests pass, with one canonical-only web test skipped (267 server, 1137 web and 27 script tests). The server tests include the shared masker's corpora (`server/test/corpus/`, copied from shared-masker 9bc664a): 3416 plain and 338 structured leak probes and 1926 ordinary strings, run through the adapter, and 598 of the probes typed into every place of every endpoint over HTTP.

The shared CSS checker reports three file-level groups in the byte-pinned `agent-run/agent-run.css`, `agent-run/console.css` and `evidence/evidence.css`: colour literals/fallbacks, system-theme media queries and `!important`. They are retained deliberately: these are vendored sources, not lab-owned styling. The source hashes and their pin tests pass, and the production proxy-asset transform checks the exact JSX hashes before changing only the three known brand URLs.

## Troubleshooting

- **The page says "Could not load the lab".** The server is not running, or it is on another port. Start it (`npm start`) and check `PORT`.
- **Port is taken.** See "Ports, and what to do if the port is taken" above.
- **`npm start` refuses to start.** Run `npm run doctor`; the first failing line says why (Node older than 26, a port outside 7100-7149).
- **Your own call is refused (400).** The tool name or an argument name looks like a credential, or a value is over its limit (description 200, argument value 64, tool name 64 characters, 8 arguments). Use a plain name such as `bookings.lookup`.
- **Your own call says it needs Live.** Switch the header toggle to Live: Mock only has tables for the scripted calls.
- **The mock table is out of date after an engine change.** Run `npm run mock-table`; the doctor and a test tell you when it drifts.

## Ownership

- Owner: the Ping demo family owner (Demo tier).
- License: MIT (see `LICENSE`).
- Found a problem? Open an issue on the repo.

## Not done

No SE k8s build (deferred by the owner, 2026-10-31). No catalog id yet. Every product claim stays UNVERIFIED until it is measured on a tenant that has the release.
