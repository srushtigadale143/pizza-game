# P5 evidence index

Supplied, historical and simulated traces are labelled and never substitute for current runtime evidence. The final source commit includes this evidence and implementation; no release image of this final version is claimed.

**Section 2 wrap-up: implementation and documentation complete, learner approved on 2026-12-12.** This does not claim an award result, independent peer review, or completion of the separate Section 1 demonstration/release requirements.

Organised by the P5 marking scheme's own numbering (1.1–1.12), since that is the actual rubric this project is graded against, not the generic 7-item "Check your work" list in the learner manual (the two map onto each other one-to-many; see the note after the table).

| # | Acceptance criterion | Exact command(s) | Exit | Sample response / key lines | Evidence path | Limitations |
|---|---|---|---|---|---|---|
| 1.1 | Bounded Scope & Plan | — (documentation) | — | Starting revision `4f89014`; 3 bounded gaps with criterion/owner/timebox/evidence path, updated with learner-directed Section 2 refinements | [project-plan.md](./project-plan.md) | No supplied W5.10 package existed to rehearse against; scope was negotiated against the marking scheme directly instead (stated explicitly in the plan) |
| 1.2 | Test-First User Flow | `node --test tests/present.test.mjs` (before `src/present.ts` existed, then after) | `1` → `0` | Before: `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../dist/present.js'`. After: `ℹ tests 7` `ℹ pass 7` `ℹ fail 0` | `project-plan.md`, `tests/present.test.mjs`, `src/present.ts` | Both gaps are small and additive (a retry control, a tone fix) - not a rewrite of the integration itself, by design |
| 1.3 | Bounded Code & Test Review | `python3 tools/peer-change.py apply && node --test tests/present.test.mjs` then `revert` and rerun | `1` (6/7) → `0` (7/7) | Failing: `AssertionError: 'good' !== 'warn'` on the `bake-retry` case only. Passing: `ℹ pass 7` `ℹ fail 0`, plus full suite `ℹ tests 90` `ℹ pass 90` and `dotnet test`: `Passed! - Failed: 0, Passed: 47` | `review-note.md`, `tools/peer-change.py` | **Simulated** peer review (no second learner) - labelled as such throughout `review-note.md`, per the marking scheme's own allowance |
| 1.4 | Playable Browser Flow & Win/Completion State | `POST /api/sessions` → 2×`place` → 4×`answer` → `POST .../bake`, then `GET /api/sessions/{id}` | `200`/`201` throughout | Bake response: `"status":"accepted","effect":"baked","message":"Out of the oven.","state":{"phase":"baked","verdict":{"passed":true,"correctCount":4,"total":4,"score":20,"passMark":20,"mistakes":[],"headline":"20 out of 20. Maya, table 3 says you listened to every single word."}}}`. Independent GET immediately after: `phase=baked verdict.score=20` - agrees exactly. | Reproduced live this session (ticket 0, "Maya, table 3"); capability lives in `PizzaGame.Core/GameEngine.cs` (`Bake`/`VerdictReceived`) and `PizzaGame.Api/Sessions/SessionService.cs` (`BakeAsync`); also exercised by `tools/check-browser.mjs` ("the bake endpoint returns a scored verdict") and `PizzaGame.Core.Tests/GameEngineTests.cs` (P12d, P14) | Reference game scores 20/20 (4 questions × 5 pts), not the treasure-hunt's "score 10" - same shape (full marks = pass), different number, since this is an original game |
| 1.5 | Action Rejections & Unchanged Storage | Malformed body: `POST .../actions -d 'not json at all'`. Wall move: fresh session, `POST .../actions {"type":"place","ingredient":"mozzarella"}`. After-completion: `POST .../actions` on an already-`baked` session. Then `GET` to confirm. | `400`, `409`, `409` respectively; GET `200` | Malformed → `400 Bad Request`. Wall move → `{"status":"rejected","reason":"sauce-must-be-first","message":"The sauce has to go down before anything else."}`. After-completion → `{"status":"rejected","reason":"already-complete", ...}`, and the subsequent GET showed `sequence` unchanged (`8` before and after the rejected call). | Reproduced live this session; own authored tests in `PizzaGame.Core.Tests/GameEngineTests.cs` (P05, P06-P08 theory cases, P14b) and `tools/check-browser.mjs` ("malformed JSON is rejected", "an action after completion is rejected and the state is unchanged") | Status-code split is this project's own design choice (400 = can't-parse, 409 = valid-but-against-the-rules, 404 = unknown session) - documented in `handover.md` §3, not copied from a supplied contract |
| 1.6 | Retained Restart & Storage Semantics | Create session → kill server process → restart **same** `--workspace` → `GET /api/sessions/{id}` | `0` (clean shutdown and restart) | Restart log: `"No pending migrations."` (schema already current). GET after restart returned every field of a previously-scored session intact, including `verdict.mistakes` naming the exact wrong answers from before the restart. | Reproduced live this session (session `540e94edc7134f56aa58c48923f48b71`, ticket 3, "Jonah, table 9"); migration/workspace logic in `PizzaGame.Api/Program.cs`; "New game" vs delete-storage semantics documented in `handover.md` §7 | "New game" (`restart()` in `app.ts`) always creates a new row; there is intentionally no supported reset-by-deleting-`game.db` workflow |
| 1.7 | Hint Modes & Authoritative State | `GET /api/fault/hint-success\|hint-validation\|hint-timeout` then `POST /api/sessions/{id}/hint` per mode; also `GET /api/fault/bake-down` then bake | `0` throughout | Success: `"effect":"hint-confirmed","state":{"hint":{"question":"q1","ingredient":"pepperoni"}}}`. Validation: `"effect":"hint-unavailable","state":{"hint":null,"hintPending":null}}` (nothing spent, same session). Timeout: same `hint-unavailable` outcome, confirmed via `action-spans.jsonl` timestamps to take several real seconds (the server's internal 3s timeout genuinely fired). Bake-down: `"effect":"bake-retry"`, order preserved at `phase:"ready"`; clearing the fault and retrying produced a normal scored bake. | Reproduced live this session; `PizzaGame.Api/Hints/HintAdapter.cs` (`SimulatedHintAdapter`), `PizzaGame.Api/Faults/FaultSwitchboard.cs`; also exercised live in-browser - see `failure-correlation.md` for the 3 human usefulness judgements and screenshots | The adapter is a scripted stand-in (always truthful in success mode, always fails the same deterministic way otherwise) - not a live model; stated plainly in `handover.md` §5 |
| 1.8 | Human Hint Judgements & Failure Correlation | Fault correlation: `GET /api/fault/bake-down` → drive to a failed bake → `grep <requestId> api.log action-spans.jsonl` → `GET` to confirm stored state. Human judgements: 3 live browser sessions, one per hint mode, via `openBrowserPage`/`clickElement` | `0` | `requestId` `3fabc07a67014478afd42d069bb0a577` found in exactly one line of each file, matching the HTTP response's own fields. 3 judgements: success → *"Very useful - solved the riddle clearly"*; validation → *"Clear and honest about failing"*; timeout → *"The wait felt reasonable, fallback was clear"* | `failure-correlation.md` (full worked example + judgement table + screenshot description) | No Grafana/Loki - correlation is `api.log` + `action-spans.jsonl` only, labelled honestly as **local correlation, no Grafana** rather than claimed as a dashboard |
| 1.9 | Release & Known-Good Recovery | `tools/dotnet-release.py init/pipeline/select/sync/check/stop`, full cycle: known-good → owned-change candidate → restore | `0` at every step | Pipeline: `dotnet test ... Passed! Total: 47` then `Successfully tagged localhost/pizza-game:9d685a6`. Sync: `{"status": "ok", "release": "9d685a6"}`. Candidate (`pizza-game:855bb86`, with a committed one-line message change) live: bake message read `"Out of the oven. Enjoy!"`. After restoring `9d685a6` and syncing again: message reverted to `"Out of the oven."`, and **all three** sessions created across every deployment (pre-candidate, during-candidate, post-recovery) were still present in the same retained `game.db`. `stop`: *"storage ... is kept"*. | `tools/dotnet-release.py`, `PizzaGame.Api/Containerfile`; full transcript in this session's history (commits `9d685a6` known-good, `855bb86` candidate, in a throwaway `/tmp/p5-release` workspace, cleaned up after) | Podman, not a classroom GitOps adapter - this is this project's **own** local release workflow, not a supplied one; labelled as such in `project-plan.md` and `handover.md` |
| 1.10 | Handover & Peer Replay | Every command in `handover.md` §4 re-run fresh against a clean workspace as a final check | `0` | `dotnet build`: `0 Warning(s) 0 Error(s)`. `dotnet test`: `Passed! Total: 47`. `npm test`: `ℹ pass 90`. `dotnet run -- --migrate true --workspace ... --urls ...`: `Now listening on: http://127.0.0.1:5599`. `check-browser.mjs`: `all checks passed`. | `handover.md` | **No peer has actually run this yet** - the commands are verified to work, but "a peer replayed it and found no friction" (the criterion's actual bar) has not happened |
| 1.11 | Individual Demonstration (solo, unnarrated) | — | — | — | — | **Not attempted.** This is explicitly the learner's own, live, solo demonstration - playthrough, explaining an owned diff's expected failure, tracing a rejected request, naming the authoritative hint state, explaining image-vs-database recovery, stating a review decision. Nothing here substitutes for it. |
| 1.12 | Evidence Index & Reflection | — (this document) | — | — | `project-plan.md`, `review-note.md`, `failure-correlation.md`, `handover.md`, this file | See "Individual reflection" below |

## Mapping onto the learner manual's 7-item "Check your work"

For anyone cross-checking against the manual's own numbering: manual-1→1.4, manual-2→1.5, manual-3→1.6, manual-4→1.7+1.8(human judgements), manual-5→1.8(correlation), manual-6→1.3+1.9, manual-7→this document.

## Section 2 — Game Design & Showcase Criteria

Final design: one date-selected customer, four topping questions, server-scored
baking, and exactly one **Try again** below every result, including 20/20.
Only 4/4 earns the gold-accented dashboard, short fanfare, side-burst confetti,
and optional **View the video**. The video never opens automatically. A retry
creates a new session for the same customer, and reload resumes that attempt.
There are no simulated standings, streak/rank dashboard, or next-customer button.

| # | Acceptance criterion | Exact command(s) | Exit | Sample response / key lines | Evidence path | Limitations |
|---|---|---|---|---|---|---|
| 2.1 | Core Loop & Playability | `npm test`; `P2_URL=http://127.0.0.1:5199 npm run check:browser`; live browser retry/reload checks | 0 | 95 frontend tests and 26 HTTP/static/API checks passed. Perfect, imperfect, and recovered winning dashboards each had one visible retry; retry after 20/20 created a fresh session for the same customer, and reload resumed its quiz. | [src/app.ts](./src/app.ts), [src/stats.ts](./src/stats.ts), [tests/stats.test.mjs](./tests/stats.test.mjs), [tools/check-browser.mjs](./tools/check-browser.mjs) | No measured retention/addictiveness study. Character and story-unlock metadata are browser-local; retries are not locked after perfection. |
| 2.2 | Visual & Interaction Design | Live browser checks of the winning dashboard, explicit video playback, responsive layout, reduced motion, and confetti geometry | Passed live checks | Gold-accented score card, star seal, optional video, hidden baked order/oven panels. 24 confetti particles from each edge travel inward to the score; cleanup at 1.8s. Reduced motion suppresses confetti/card animation. Responsive checks included effective 1024px and 312px widths. | [src/view.ts](./src/view.ts), [public/styles.css](./public/styles.css) | Learner feedback guided the redesign; no independent design panel or broad real-device review. Stories use stylized original SVG scenes. |
| 2.3 | Audio & Soundtrack Craft | Live browser audio instrumentation; learner listening confirmation | Passed live checks; learner confirmed | Kitchen loop and button pops; a perfect bake schedules 16 fanfare oscillators with a running AudioContext. Story narration/music begin on **View the video**, not on bake/reload. Learner: "okay the audio is working." | [src/audio.ts](./src/audio.ts), [src/cinema.ts](./src/cinema.ts) | Browser/OS narration voice varies. No independent soundtrack-quality review or across-device listening study; instrumentation does not substitute for listening. |

### Final verification and learner sign-off (2026-12-12)

```
$ npm test
tests 95; pass 95; fail 0; exit 0

$ P2_URL=http://127.0.0.1:5199 npm run check:browser
26 checks; all checks passed; exit 0

$ dotnet test PizzaGame.Core.Tests/PizzaGame.Core.Tests.csproj
Passed: 47; Failed: 0; Skipped: 0; exit 0
```

These are final-source results; the C# tests were rerun before the final commit.
The smoke script checks HTTP/static/API
behavior, not the visual or audio effects; those were separately checked live.
The learner approved the final iteration: "okay done! now update all md files.
we need to wrap up section 2". Section 2 implementation/documentation are closed;
independent showcase judgements remain limitations, not invented evidence.

### Historical daily-mode check (2026-12-11; superseded behavior)

Daily mode replaces the intermediate rank/chapter ladder. Live browser verification against the integrated API on port 5593 confirmed: today's date pins Jonah for the order; a 3/4 bake displays 15/20, reveals the missed topping, does not show the film, and offers a retry for the same customer; the perfect retry displays 20/20, opens a full-screen narrated three-scene SVG animation with generated music, says to return tomorrow, and hides the order paper and oven/actions. A hinted perfect run also earns 20/20, confirming hints do not deduct points. The narrator follow-up was verified live: browser speech is active, the full narration caption appears under a single NARRATION label, there are no character-speaker badges or SVG text nodes, and fullscreen enters/exits correctly. Automated daily coverage is `node --test tests/stats.test.mjs` (8/8); full frontend suite is `npm test` (95/95); integrated API smoke check passes all 24 checks. The narrator voice is provided by the browser/OS speech-synthesis engine and varies by device.

The automatic story opening and perfect-score lock above describe the December
11 version, not the final game. December 12 changes below removed both behaviors.

### Learner audio check (2026-12-12)

The learner tested the running game and confirmed: "okay the audio is working."
This confirms audible playback in their current browser; it is not an independent
soundtrack-quality review or an across-device check. The redundant footer retry
was hidden after any bake; the final version now has one result retry for both
imperfect and perfect scores.

### Perfect-order dashboard follow-up (2026-12-12)

The winning dashboard now has a gold-accented card, star seal, prominent score,
and **View the video** button. A newly completed perfect bake plays a short
generated fanfare and displays temporary confetti; the story waits for the
player's explicit click. This supersedes the automatic story-opening behavior
described in the December 11 check above.

Verified live on port 5199 with a separate test session, restoring the browser's
original saved session afterwards: a real 20/20 bake produced 48 confetti pieces
and 16 scheduled fanfare oscillators with a running AudioContext, while the
story dialog remained closed. Confetti was removed after 2.5 seconds. Reloading
stayed on the dashboard without another celebration; clicking **View the video**
opened and started the story. A 390px-wide viewport had no horizontal overflow.
With reduced motion enabled, no confetti was created and the card animation
was disabled. `npm test` passed all 95 frontend tests.

### Retry after every result (2026-12-12)

The learner explicitly changed the daily-lock rule: every result, including
20/20, now offers exactly one **Try again** button below the score. A retry
creates a fresh session for the same daily customer, retaining the earned story.
The footer retry remains hidden after baking. This supersedes earlier entries
describing a perfect-score lockout.

Live verification on port 5199 counted one visible retry for a perfect result,
one for an imperfect result, and one on a saved winning dashboard without an
active session. Retrying after 20/20 created a different session for the same
customer; reloading after laying the base resumed that new quiz instead of the
previous winning dashboard. Build and 12 focused daily/result tests passed.

### Side-burst confetti refinement (2026-12-12)

Confetti now launches from both screen edges toward the score instead of
falling from the top. The burst aims at the scoreboard's actual position,
fans out around it, and fades; the overlay is removed after 1.8 seconds.
Reduced-motion suppression and the celebration sound are unchanged.

Browser geometry checks at effective widths of 1024px and 312px confirmed
24 particles launch from each edge, all travel inward, and all reach the score
area before fading. Cleanup and the frontend build passed.

## Final release choice after recovery

**Pending for this final version.** The earlier recovery exercise restored
`pizza-game:9d685a6` in a throwaway workspace; that is not this game's final
source/image identity. After committing and releasing this working tree, record
the real commit, image tag/ID, configuration revision, and retained workspace
result. No release or commit was created during this documentation wrap-up.

## Individual reflection

**What can be done independently now**: the whole arc is understood and can be reproduced solo - porting a TypeScript rules engine to C# faithfully (including catching a real signed/unsigned shift bug in a ported PRNG by cross-checking against the original, bit for bit), building a session-authoritative ASP.NET Core API over it, wiring EF Core/SQLite with explicit migrations, writing and debugging a Podman-based release workflow (including a real bug found and fixed in it - Python's randomised `hash()` breaking container-name stability across process runs), and closing small bounded gaps test-first rather than retrofitting tests after the fact.

**Help received**: an AI assistant using Copilot SDK in VS Code wrote the implementation and ran verification under the learner's direction. The learner tested audible playback, requested a single retry after all results, chose an optional video instead of automatic playback, requested the winning-dashboard polish, and refined the confetti into side bursts. Earlier hint judgements are recorded in [failure-correlation.md](./failure-correlation.md). This does not claim the learner hand-wrote the code.

**Next specific practice need**: running 1.11 (the individual, solo, unnarrated demonstration) and the peer replay in 1.10 - both are deliberately left undone here because they cannot be delegated, and both are the most direct test of whether the understanding above actually transfers without a prepared transcript to lean on.

## Honest limitations, collected

- No Grafana/Loki dashboard (§1.8) - local log/span correlation only, clearly labelled.
- No real peer has replayed the handover yet (§1.10).
- The individual demonstration (§1.11) has not been performed.
- The release workflow is this project's own, run locally through Podman - not a supplied classroom GitOps adapter (§1.9).
- The simulated hint adapter and the simulated code review are both scripted stand-ins, labelled as simulated everywhere they appear (§1.3, §1.7).
- Character choice and earned-story metadata are browser-local and do not sync across devices. Perfect scores no longer lock retries; the shared server remains authoritative for scoring each order.
- Audio is implemented and the learner confirmed playback (§2.3); independent soundtrack-quality and across-device feedback remain uncollected.
- No dedicated visual-design review or peer feedback collected (§2.2).
- The final source is included in the final commit, but its real release image identity remains pending; the earlier throwaway recovery exercise is not a release of this Section 2 version.
