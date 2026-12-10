# Playground response, evidence and Console repair

**Status:** draft  **Owner:** curtismu7  **Tier:** 2

## Goal
Make every playground verdict and reported call readable and truthful, and make the standard Console usable at desktop and phone widths in either theme, without changing intent scoring, the tokenless architecture or the owner's running container.

## Acceptance criteria
1. A server regression describes the catalogue actually read, the score request, the local encoder request in Real and the returned verdict; returned and revealed Activity show those same records with explicit local/recorded/encoder provenance. A Mock/catalogue/step record never impersonates an HTTP call.
2. The effective verdict word and its four-decimal score are prominent and status-neutral semantic colours are accompanied by words and shapes. All playground text is at least `0.8125rem`; all playground font sizes use rems and shared theme tokens.
3. A completed tokenless run explicitly explains why Token Chain has no tokens. No record invents a token or gateway decision.
4. Re-vendored canonical kit files and pins, rather than local edits to vendored files, supply the current Console geometry, four-column width and stack behaviour. At 1600px, 2400px and 375px, the diagram follows its content, Chat precedes secondary phone panels, and neither content nor actors clip horizontally.
5. The playground's standard TopMenu retains the app's theme control. A regression operates it in both directions and checks `data-theme`, shell rendering and persistence.
6. `/api/story` delegates to shared `toApi(buildAutoStory(...))`. Enforced `P10`, `T5`, `S1`, `U1`, `Y1` and playground `P1`/`H1` findings are fixed without hiding rules or editing a vendored copy directly.
7. Full tests report real counts; real Chromium screenshots at both themes and all three widths are read; the exact branch diff receives independent review; the lab PR is green and ready but unmerged.
8. Catalogue reads and synthetic audit operations retain local-operation data but no transport-shaped request: CallLine says **No API call / No recorded request** and Run record says **No API call**.
9. Playground Story describes the actual local comparison outcome, not a gateway Allowed/Refused contradiction or unknown hop kinds. Catalogue, encoder and result hops have specific, truthful wording, including empty selections and injected audits; the API surfaces unknown-kind diagnostics.
10. Ordinary navigation away and back retains playground draft, selection, history and completed result; a pending answer still resolves. Explicit Reset still invalidates state and restores defaults.

## Unhappy paths
- An empty Real selection records that no encoder request occurred and still resolves no intent.
- Encoder missing, unavailable or slow retains the existing structured failure and produces no fabricated evidence or fallback.
- Fresh/free text keeps its explicit recorded or word-overlap provenance.
- Theme persistence unavailable keeps the control usable without claiming persistence.
- Long text and long intent names wrap or scroll inside their own evidence region, never clip the page.

## Out of scope
Scoring/threshold changes, actual token issuance, tenant/gateway calls, a shared-kit change or submodule-pin PR, merging or deployment, and rebuilding/stopping the owner's container.

## Protected / must not break
Existing selection inheritance, request validation/masking, Mock and Real outcomes, one mounted agent/run across Console and Details, real-call failure semantics, and all shared vendored hashes.

## Verification plan
Write the failing server/UI/CSS regressions first and retain their failing output. Implement, re-vendor from canonical `shared/`, run Node 26 full tests and UI-pattern checks, capture and inspect six Chromium screenshot/geometry combinations in an isolated server, obtain exact-diff review, then push/open the lab PR and verify its checks. No merge.
