# Pizza Maker · Order Ticket

A TypeScript pizza-making game from **Project 2/3**, now integrated with an
ASP.NET Core API, C# rules, and SQLite for **Project 5**.

**Section 2 implementation and documentation are complete (2026-12-12).**
Final design, learner feedback, verification, and honest limitations are recorded
in [evidence-index.md](./evidence-index.md#section-2--game-design--showcase-criteria).

A customer sits down and *describes* what they want rather than naming it. You
lay the sauce and the cheese, answer four questions about the toppings, and send
the pizza to the oven. Only then do you find out what it scored. Pick one of four
local characters, then take on one daily order. Get all four answers right to
unlock that customer's narrated cinematic story; the next customer and story
arrive tomorrow. A hint is available once per order and does not reduce your score.

```
npm ci
npm run build
dotnet run --project PizzaGame.Api -- --migrate true --workspace ./data --urls http://127.0.0.1:5199
```

Open **http://127.0.0.1:5199/**. The API serves the browser assets and retains
sessions in `PizzaGame.Api/data/game.db` for this development command.
Use an absolute `--workspace` path when sharing a retained directory between
different launch methods. Do not delete the database to restart an attempt.

---

## The game

| | |
|---|---|
| **Base** | Sauce first, then cheese. By hand, no questions asked. |
| **Quiz** | Four questions, four options each. Exactly one option is what they meant. |
| **Hint** | Ask the kitchen for the answer to the question on the table. Once per order; no points deducted. |
| **Feedback** | None, until the bake. Your choice goes on the pizza and the customer moves on. |
| **Completion** | You press **Bake the pizza** — but only once all four are answered. |
| **Scoring** | **+5** for a right answer, **0** for a wrong one. Computed by the server. |
| **Outcome** | **PASS only at 20/20.** Anything less is a FAIL. |
| **Daily story** | One customer per local calendar day. A perfect 4/4 unlocks a full-screen narrated scene with original generated music. |
| **Sound** | A gentle, slower Italian-style plucked loop starts after the first interaction; enabled button clicks get a short pop. Baking fades the quieter kitchen loop; a perfect bake adds a short celebratory fanfare. |

Four questions at five points each means 3/4 is 15/20 and 4/4 is 20/20. A
non-perfect bake shows missed answers. Every bake lets you retry the same daily order.
Hints don't change the scoring: only correct answers earn points. Only a perfect
4/4 unlocks the story; replaying today's order remains available.

The oven stays **disabled until every question is answered**, counting down
("3 still to answer") as you go. That is not just a greyed-out button: `bake`
is rejected with `order-not-finished` until the order is complete, so forging
the action does nothing either.

### Why the score is hidden until the oven - and who actually knows it

Before baking, correctness is not included in the client state.
`GameConfig.questions` carries no `answer` field. A hint is a
real request to `POST /api/sessions/{id}/hint`, and a bake is a real request to
`POST /api/sessions/{id}/bake`. The server scores the retained order and replies
with a verdict inside the updated state; a failed result reveals missed answers.
`GameState` only ever records *which* option you chose, or what the server
told you; a contract test asserts that a mid-game state contains no score, and
that the reference config the browser receives contains no answer, at all.

### The hint, precisely

The Hint button sends a real request to the session API. The server runs both
the request and resolution actions, then returns the authoritative state.
A reply that is not one of the question's
four options (invalid advice, a stuck request past its timeout, or the service
being down) is treated exactly like no hint at all: a deterministic fallback,
and **the one use is not spent**, so it can be asked for again. Only a reply
that genuinely names one of the four options spends it, for the rest of the
run.

---

## Commands

| Command | What it does |
|---|---|
| `npm run check:boot` | Type-checks without emitting. An error here is a setup failure. |
| `npm run check:rules` | Builds, then runs the rule and API tests. |
| `npm test` | Type-check, build and all 95 frontend tests. |
| `dotnet test PizzaGame.Core.Tests/PizzaGame.Core.Tests.csproj` | C# rule tests; the previous recorded run passed 47 tests. |
| `dotnet run --project PizzaGame.Api -- --migrate true --workspace ./data --urls http://127.0.0.1:5199` | Current integrated game host. |
| `P2_URL=http://127.0.0.1:5199 npm run check:browser` | 26 HTTP/static/API checks against a running game; no second server is started. |
| `npm start` / `npm run serve` | Legacy P2/P3 Node host on port 4182; incompatible with the current session-backed frontend. Use the .NET host above. |

---

## Daily Order & Story

Choose Nico or Leo (pizzaiolos), or Mia or Sofia (pizzaiolas). Your character and
daily completion are stored in this browser only; they do not sync to another
device or identify an account. The customer is selected from the date and cycles
through the five existing tickets, so the order changes each day.

The bottom **Try again** button starts a fresh attempt with the same customer,
discarding the current attempt. It is disabled while the kitchen is processing
a request and hidden after any baked result. After every result, including 20/20,
**Try again** below the score is the only retry button and starts
a fresh session.
A perfect bake plays a short celebration sound and bursts confetti from both
screen edges toward the score, with cleanup after 1.8 seconds (confetti is
suppressed with reduced motion). The winning score dashboard stays visible;
**View the video** opens and plays three original animated SVG scenes with one
narrator, browser-generated speech, and original generated music. Reloading a
completed order does not repeat the celebration or automatically open the story.
The dashboard also offers a different order tomorrow. The narrator voice depends on the
browser/OS speech voice available on the device. There is no next-customer
control; the next different customer arrives tomorrow. A failed API load offers **Try loading again**
without discarding the current session.

Reloading a retry resumes that new attempt, even after an earlier perfect score.
The story unlock is local metadata, not a lock preventing replay.

---

## Layout

| File | What it owns |
|---|---|
| [src/genre.ts](./src/genre.ts) | The route, and the domain-action panels (pantry, question, oven). |
| [src/models.ts](./src/models.ts) | State and action types, branded ids, the result envelope, the invariants. |
| [src/rules.ts](./src/rules.ts) | `initialState` and `evaluate`. Pure: no DOM, no clock, no randomness. Hint and bake are each a synchronous request plus a later action that applies the server's reply (or its fallback). |
| [src/api.ts](./src/api.ts) | Validated session creation/load, action, hint and bake requests, with named failure kinds. |
| [src/telemetry.ts](./src/telemetry.ts) | Client action events; the API separately records server-side action spans. |
| [src/ticket.ts](./src/ticket.ts) | `rowOutcomeFor` - the bounded refactor. Decides one order-ticket row's status and note. Pure: no DOM, independently tested. |
| [src/stats.ts](./src/stats.ts) | Local character choice, date-based customer rotation, and the 4/4 daily story gate. |
| [src/cinema.ts](./src/cinema.ts) | Browser speech synthesis and a locally generated Web Audio score for daily stories. |
| [src/audio.ts](./src/audio.ts) | Kitchen music, button pops, and the perfect-bake fanfare. |
| [src/view.ts](./src/view.ts) | Every DOM touch. Paints only what the rules (and `ticket.ts`) returned. |
| [src/app.ts](./src/app.ts) | load/resume today's order → dispatch → record a perfect daily finish. Owns hint/bake network calls and retries today's ticket after any result. |
| [tests/contract.test.mjs](./tests/contract.test.mjs) | Fixtures P01–P19. |
| [tests/learner.test.mjs](./tests/learner.test.mjs) | My own regression, on a changed input, plus the API-level hint/bake tests. |
| [tests/ticket.test.mjs](./tests/ticket.test.mjs) | Independent normal- and boundary-case tests for `rowOutcomeFor`, with no DOM involved. |
| [PizzaGame.Core/](./PizzaGame.Core/) | Current server-side rules and models. |
| [PizzaGame.Api/](./PizzaGame.Api/) | Session API, SQLite storage, static host, hints, faults and logs. |
| [tools/check-browser.mjs](./tools/check-browser.mjs) | Integrated HTTP/static/API smoke check, not visual/audio automation. |
| [tools/dotnet-release.py](./tools/dotnet-release.py) | Current local container-release workflow. |
| [tools/server.mjs](./tools/server.mjs), [tools/release.py](./tools/release.py) | Historical P2/P3 host and pack/verify workflow. |

The browser uses the API's state rather than running the rules locally.
The retained TypeScript rule tests provide regression evidence alongside the
C# implementation. Their dependency direction is one-way: `rules.ts` imports only `models.ts`.
Nothing in `rules.ts` can reach the DOM or the network, which is what makes the
tests deterministic - the network calls themselves live in `app.ts`, and their
results are just more actions.

---

## The rules, precisely

The following describes the retained TypeScript rule contract and its C# port,
not local browser execution. In the integrated game, the API resolves the
hint/bake request and reply steps before returning state to the browser.

`evaluate(config, state, action)` always returns a result envelope, never throws
and never mutates its inputs.

The game moves through five phases: `base` → `quiz` → `ready` → `baking` →
`baked`. Answering the last question reaches `ready`; **bake** sends the order
and moves to `baking`; only `verdict-received` reaches `baked`, and only
`baked` has a verdict. The oven refuses anything short of a complete order, so
a verdict always covers all four questions. While `baking`, nothing but the
oven's own reply (`verdict-received` or `bake-failed`) is accepted.

**Accepted** — `{ status: 'accepted', state, effect, message }` where `effect` is
`base-laid`, `answered`, `hint-requested`, `hint-confirmed`, `hint-unavailable`,
`ready`, `baking`, `baked` or `bake-retry`. None of these say whether an answer
was right, which is what keeps the reveal intact.

**Rejected** — `{ status: 'rejected', state, reason, message }` where `state` is
**the identical object that was passed in**. The tests assert this with
`assert.equal(result.state, before)`, not a deep comparison.

| Reason | When |
|---|---|
| `unknown-ingredient` | Not in the pantry. |
| `sauce-must-be-first` | Anything before the sauce. |
| `cheese-must-follow-sauce` | Anything but the cheese, once the sauce is down. |
| `base-already-laid` | Placing by hand after the base is complete. |
| `quiz-not-started` | Answering or hinting before the base is laid, or after the last question. |
| `stale-question` | A click or hint request that landed on a question already moved past. |
| `not-an-option` | A topping the question did not offer. |
| `hint-already-used` | A second hint request this run. |
| `hint-already-pending` | A hint request while one is already in flight. |
| `hint-not-pending` | A hint reply that nothing was waiting for (stale, discarded). |
| `nothing-to-bake` | Baking an empty base. |
| `order-not-finished` | Baking before every question is answered. |
| `oven-busy` | Anything but the oven's own reply, while a bake is in flight. |
| `not-baking` | A bake reply when nothing was sent to the oven. |
| `already-complete` | Any action after the bake. |

`sequence` counts accepted actions only, so it never moves on a rejection.

---

## Loading and failure

The failure kinds are reported separately, because they need different
responses from the player:

| Kind | Shown as |
|---|---|
| `network` | "The kitchen did not answer." |
| `timeout` | "The kitchen took too long to answer." |
| `http` | "The kitchen answered 503." |
| `malformed-json` | "The kitchen sent something unreadable." |
| `unexpected-definition` | "The ticket did not look like a ticket." |

**A failed reload keeps the session.** If a ticket is already in play, a failing
reload shows the error in the banner and leaves the pizza on the bench, still
playable. The same is true of a failed hint or a failed bake: the order is
never lost, and both can simply be tried again.

To demonstrate the integrated hint, bake and collector fallback paths, run
the API in the `Development` environment:

```
curl http://127.0.0.1:5199/api/fault/hint-success
curl http://127.0.0.1:5199/api/fault/hint-validation
curl http://127.0.0.1:5199/api/fault/hint-timeout
curl http://127.0.0.1:5199/api/fault/bake-down
curl http://127.0.0.1:5199/api/fault/collector
curl http://127.0.0.1:5199/api/fault/clear
```

The fault-control endpoint returns 404 outside `Development`, including in
Production. Modes are process-wide; clear faults after a demonstration. Legacy Node-host
reference faults are not supported by the current API.

---

## The observed event

Every dispatched action calls the helper once, carrying the run id, the sequence
number, the action, whether it was accepted, and the before/after snapshot -
including the server-resolved hint or bake outcome. The footer shows the result
of the last client event call during gameplay.

A collector failure is reported and the action still stands:

```
event not recorded (collector answered 500) - your move still counts
```

Read the rows back, filtered by the session id retained in the browser:

```
curl "http://127.0.0.1:5199/api/events?run=<session-id>"
```

The integrated API stores client events in SQLite, so they remain queryable
after a restart using the same workspace. Server-side action spans are written
to `action-spans.jsonl`, with application logs in `api.log`. Match failures by
`requestId`; see [failure-correlation.md](./failure-correlation.md).
The older Node-host `events.log.jsonl` evidence is preserved in
[evidence.md](./evidence.md), not used as the current storage description.

---

## Automatic Azure database backups

Backups are disabled by default in source and enabled in the deployed Azure app.
To enable them in App Service, set
`Backups__Enabled=true`, `Backups__ServiceUri=https://<account>.blob.core.windows.net`,
and `Backups__Container=pizza-backups`. The app uses its system-assigned managed
identity, requiring `Storage Blob Data Contributor` on the container and an
approved network/DNS path to storage. No storage keys or public backup endpoint
are used.

With Always On enabled, the task backs up immediately if today's UTC blob is
missing, then at UTC midnight while the app runs. It retries storage, credential,
SQLite and file failures within one hour and logs errors. Downtime delays the
task; it does not recreate missed days. SQLite's online backup API includes
committed WAL data and verifies snapshot integrity before uploading.
`daily/game-yyyyMMdd.db` is never overwritten, including after restarts or
concurrent uploads. Temporary snapshots are removed after each attempt.

The deployed storage account has Azure Blob lifecycle deletion after 14 days,
scoped to `pizza-backups/daily/`; retention is not implemented by the app.
Deletion is asynchronous, not an exact 14-day deadline. A new deployment to
another storage account needs its own lifecycle policy.
Keep SQLite deployments single-instance and verify a downloaded backup with
an isolated restore before relying on recovery. Backup failure does not stop
gameplay, so monitor the `Database backup` logs.

Run `dotnet test PizzaGame.Api.Tests/PizzaGame.Api.Tests.csproj` for the backup
snapshot and upload regression tests.

## Azure deployment

The game was deployed on 2026-12-14 and updated with automatic backups on
2026-12-15. It uses ZIP deployment to Linux App Service's built-in .NET 10
runtime, not a Podman image, ACR, or Kubernetes.

- App: `Pizza-Game-Dev`, in resource group `zne-ess2-n-11-tst-rsg`,
  subscription `zne-ess2-n-test-sbc`, North Europe.
- Game: <https://pizza-game-dev.zneess2n-ase00.appserviceenvironment.net/>.
  The `.scm` hostname is for deployment management, not gameplay.
- Existing I1v2 plan: `ZNEESS2N11Applinux-asp03`; existing ASE: `zneess2n-ase00`.
- Startup: `dotnet PizzaGame.Api.dll`; retained database: `/home/data/game.db`.
- Dedicated backup storage: `zneess2pizzabkp01`, container `pizza-backups`,
  accessed through the `pizza-backup-blob-pe` private endpoint.

The operator verified gameplay, session persistence across restarts, a 404 from
the production fault-control endpoint, automatic backup upload, same-day backup
preservation after restart, and an isolated restore. The restored copy passed
SQLite integrity checks, started a separate localhost API, and loaded a retained
session without replacing the live database.

For resources, settings, redeployment, recovery and outstanding limitations,
see [Azure deployment and backup handover](./handover.md#12-azure-deployment-and-backup-handover).

## Local release

The Section 2 wrap-up on 2026-12-12 was local-only; Azure deployment happened
afterward, as described above. For the separate local container-release workflow,
use the .NET/Podman workflow in [handover.md](./handover.md#9-restore-commands)
and [tools/dotnet-release.py](./tools/dotnet-release.py), not the legacy Node packer.
The previously recorded recovery exercise used a throwaway workspace. Its image
does not identify the current Azure deployment; the local release image identity
and the source commit for the Azure backup update still need to be recorded.

---

## Where each outcome is evidenced

| Outcome | Evidence |
|---|---|
| Typed models | [src/models.ts](./src/models.ts): branded `IngredientId`/`QuestionId`, the action union, `checkInvariants`. |
| Core logic | [tests/contract.test.mjs](./tests/contract.test.mjs) P01–P19, plus the purity tests. |
| Bounded refactor | [src/ticket.ts](./src/ticket.ts)'s `rowOutcomeFor`, pulled out of `view.ts`'s DOM code; tested directly in [tests/ticket.test.mjs](./tests/ticket.test.mjs), no DOM required. |
| No answer reaches the client | [tools/check-browser.mjs](./tools/check-browser.mjs): the reference response is checked for the absence of an `answer` field. |
| Hint round trip | [tests/contract.test.mjs](./tests/contract.test.mjs) P15–P18: request, confirm, illegal-advice fallback, null fallback, once-per-run. |
| The four advice cases, plus an irrelevant explanation | [tests/contract.test.mjs](./tests/contract.test.mjs) P19a–e: first question, mid-quiz, last question, after completion, and an illegal explanation. |
| Browser lifecycle | Choose a character → build and bake → score dashboard → retry after any result; 4/4 earns a celebration and optional **View the video**. |
| API | The failure kinds above, and the kept session on a failed reload, hint or bake. |
| Debugging | Integrated API fault modes and [failure-correlation.md](./failure-correlation.md). |
| Event | The footer, `GET /api/events?run=…`, retained SQLite events, and server-side action spans. |
| Release | [handover.md](./handover.md), .NET/Podman workflow, and smoke checks against the selected release. |

## Section 2 wrap-up

The learner confirmed audible playback and approved the final changes. Live
browser checks covered result/retry behavior, explicit video playback, confetti
geometry/cleanup, responsive widths, and reduced motion. The final check on
2026-12-12 passed **95 frontend tests and 26 integrated smoke checks**.

Independent design/soundtrack review and real-device coverage remain limited.
Peer handover replay, the solo demonstration, and the final committed release
are separate submission tasks; they are not claimed complete.
