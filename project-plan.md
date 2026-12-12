# P5 project plan

Team (synthetic IDs, e.g. `p5-team-a`, `learner-01`): `learner-01`
Starting source revision: `4f89014` (`p3`) — the committed state before P5 began. The C# port, ASP.NET API, release workflow, and bounded user-visible improvements are included in the final source commit above that revision. Identify it with `git log -1 --format=%H` after the final commit.
Known-good image for the final Section 2 version: **not yet recorded**. The earlier throwaway recovery exercise is historical evidence, not the final release. Release the final committed source before recording its real image identity; see [evidence-index.md](./evidence-index.md#final-release-choice-after-recovery).
Alternative-game adapter available from the facilitator? **N/A.** No supplied W5.10 `assets/integrated-release` package was available in this environment (confirmed by search — see session history). Per the marking scheme's explicit **"Game-Agnostic Scope & Integration Boundary"** allowance, this project built its own .NET/ASP.NET Core + SQLite integration for an original game — **Pizza Maker · Order Ticket** (retained and extended TypeScript frontend; C# rules/API/storage built this project) — rather than the reference treasure-hunt. The architecture maps onto the required shape 1:1 (browser → ASP.NET Core API → C# rules; API → SQLite; API → hint adapter), documented in [handover.md](./handover.md).

## Agreed gaps (at most three)

All three gaps below are user-visible improvements layered on the working integration, not the integration work itself. The December 12 learner-directed refinements are included in the final criteria below. Character and daily completion metadata remain browser-local; the refinements add no authentication, multiplayer, database, or cloud service.

| # | Criterion (observable) | Owner | Timebox | Evidence path | Failing/incomplete observation BEFORE (command + output) |
|---|---|---|---|---|---|
| 1 | After every daily bake, including a perfect result, exactly one **Try again** below the score starts the same customer in a fresh session; reloading resumes that retry. Revised on 2026-12-12 at the learner's request to allow perfect-score retries. | learner-01 | ~45 min | `src/app.ts` (`retryDailyOrder`/`resumeOrStart`), `tests/stats.test.mjs`, live browser replay | Before daily mode, the end screen offered another customer immediately; the intermediate daily mode locked retries after a perfect result. |
| 2 | A hint that comes back unavailable (validation failure or timeout), or a bake that fails and falls back to retry, is shown with a distinct, non-success tone — not painted the same green as a real win or a correct answer. | learner-01 | ~30 min | `src/present.ts` (`toneFor`), `src/app.ts` (`performAction`), `tests/present.test.mjs` | Same failing run as gap 1 (one new module covers both functions); additionally, inspection of the pre-existing code confirmed the bug directly: `src/app.ts:225` read `const tone = outcome.value.status === 'rejected' ? 'bad' : 'good';` — a `hint-unavailable` or `bake-retry` outcome is `status: "accepted"`, so it rendered as `'good'` even though nothing was actually delivered. |
| 3 | Replace simulated standings with a date-rotated daily customer; only 4/4 earns a polished score dashboard, short fanfare, side-burst confetti, and optional **View the video**. Add kitchen music/button pops; remove baked order/oven placeholders. Do not autoplay the story or repeat the celebration on reload; respect reduced motion. | learner-01 | Initial ~90 min, then learner-directed refinements | `src/stats.ts`, `src/app.ts`, `src/view.ts`, `src/cinema.ts`, `src/audio.ts`, `public/styles.css`, `tests/stats.test.mjs`, live browser checks | Before implementation, the result was a rank/chapter list with text epilogues. Intermediate designs autoplayed the video, duplicated retries, and used top-falling confetti; learner feedback requested their replacement. |

### Historical test-first evidence

The captured transcripts below describe earlier revisions (including the retired
`retryTicketFor` tests). They are preserved as historical evidence, not current
test counts. Current checks are listed in the Section 2 close-out below.

At least one gap is a user-visible completion/error/reload improvement with a meaningful automated
acceptance test. Exact command of that test and its expected failure before implementation:

```
$ node --test tests/present.test.mjs

node:internal/modules/esm/resolve:272
    throw new ERR_MODULE_NOT_FOUND(
          ^
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/home/srushtigadale/project - game/dist/present.js'
imported from /home/srushtigadale/project - game/tests/present.test.mjs
...
✖ tests/present.test.mjs (27.367245ms)
ℹ tests 1
ℹ pass 0
ℹ fail 1
```

Passing run, after implementing `src/present.ts` and rebuilding:

```
$ npm run build && node --test tests/present.test.mjs

▶ toneFor
  ✔ is bad for any rejected outcome
  ✔ is good for a real accepted outcome
  ✔ is warn, not good, for an accepted-but-empty-handed hint
  ✔ is warn, not good, for a bake that failed and must be retried
✔ toneFor
▶ retryTicketFor
  ✔ offers nothing before the pizza is baked
  ✔ offers nothing once the pizza is baked and passed
  ✔ offers the same ticket once the pizza is baked and failed
✔ retryTicketFor
ℹ tests 7
ℹ pass 7
ℹ fail 0
```

Earlier full suite and live browser check, confirming that revision's behavior:

```
$ npm test                                    # 90/90 TypeScript tests
$ dotnet test PizzaGame.Core.Tests            # 47/47 C# tests
$ P2_URL=http://127.0.0.1:5399 node tools/check-browser.mjs   # 24/24 checks, "all checks passed"
```

## Individual contributions

| Learner | Owned code/test/review contribution | Supplied code it builds on | Help received |
|---|---|---|---|
| learner-01 | Directed the project's scope and architecture decisions (TS frontend + C# backend split; session-authoritative design; bounded P5 improvements); reviewed and approved each milestone; chose the "no supplied package → build our own" resolution after the facilitator's `assets/integrated-release` could not be found. | The pre-existing TypeScript Pizza Maker game (P2/P3 work, commit `4f89014`) — rules, models, view, and tests were ported/reused, not rebuilt from scratch. | The AI assistant wrote the C# port, ASP.NET Core API, release workflow, and test-first implementations documented above under the learner's direction; the learner did not hand-write these lines directly. |

## Milestone log (540 minutes)

This project was not run as a scheduled two-day classroom block; it was built
through AI-paired sessions and learner feedback. The table maps the manual's
milestones onto recorded work rather than fabricating a 9-to-5 timeline.

| Milestone | Planned end | Actual | Output path | Renegotiated? |
|---|---|---|---|---|
| Scope from rehearsal | Thu 30 | No W5.10 rehearsal existed (no supplied package) — scope was negotiated directly against the marking scheme instead | This file | **Yes** — see "Alternative-game adapter" above |
| Complete one user flow | Thu 120 | C# `GameEngine` ported and verified (47/47 xUnit tests) before any API work began | `PizzaGame.Core/`, `PizzaGame.Core.Tests/` | No |
| Integrate and review | Thu 180 | ASP.NET Core API + SQLite built, smoke-tested via curl end-to-end | `PizzaGame.Api/` | No |
| Close remaining agreed gaps | Fri 90 | Session-backed frontend and daily mode complete; final retry/dashboard/video/confetti refinements verified on December 12 | `src/app.ts`, `src/present.ts`, `src/stats.ts`, `src/view.ts`, `tests/` | Yes — perfect retries, optional video, and side-burst celebration requested by learner |
| Diagnose and rehearse recovery | Fri 150 | Retained restart, hint modes (success/validation/timeout), rejection paths all verified live | `evidence-index.md` §§2–4 | No |
| Release through prepared workflow | Fri 210 | Full pipeline → select → sync → check → candidate → restore-to-known-good cycle run against a real Podman image, database verified retained across every swap | `tools/dotnet-release.py`, `PizzaGame.Api/Containerfile` | No |
| Handover and peer replay | Fri 270 | Handover updated for the final game; independent peer replay still pending | `handover.md` | — |
| Demonstrate individually | Fri 330 | Reserved for the learner to perform live, solo, unnarrated — not something the AI assistant can do on their behalf | — | — |
| Repair blockers and reflect | Fri 360 | Section 2 refinements and reflection documented; remaining submission tasks labelled | `evidence-index.md` | — |

## Section 2 close-out (2026-12-12)

**Implementation and documentation complete; learner approved the final iteration.**

- Final loop: same daily customer, four questions, 5 points each, and one result retry after every bake, including perfection.
- Perfect result: gold-accented dashboard, short fanfare, confetti from both screen edges, and an explicit video button; no automatic video/reload celebration.
- Final verification: `npm test` passed 95 tests; `P2_URL=http://127.0.0.1:5199 npm run check:browser` passed 26 checks. Live checks covered retry/reload, optional video, confetti direction/cleanup, responsive widths, and reduced motion.
- Learner feedback guided the visible changes and confirmed audio playback. Independent design/soundtrack review and broad real-device testing are not claimed.
- Separate submission work remains: peer handover replay, solo demonstration, and releasing the final committed source with its real image identity.

See [evidence-index.md](./evidence-index.md#section-2--game-design--showcase-criteria)
for measured evidence and [handover.md](./handover.md) for the walkthrough.
