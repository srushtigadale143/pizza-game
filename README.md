# Pizza Maker · Order Ticket

A playable TypeScript game for **Project 2, Week 2**.

A customer sits down and *describes* what they want rather than naming it. You
lay the sauce and the cheese, answer four questions about the toppings, and send
the pizza to the oven. Only then do you find out what it scored.

```
npm ci
npm start        # http://127.0.0.1:4182
```

---

## The game

| | |
|---|---|
| **Base** | Sauce first, then cheese. By hand, no questions asked. |
| **Quiz** | Four questions, four options each. Exactly one option is what they meant. |
| **Feedback** | None, until the bake. Your choice goes on the pizza and the customer moves on. |
| **Completion** | You press **Bake the pizza** — but only once all four are answered. |
| **Scoring** | **+5** for a right answer, **0** for a wrong one. |
| **Outcome** | **PASS only at 20/20.** Anything less is a FAIL. |

Four questions at five points each means the pass mark is full marks: get one
wrong and the order goes back. The end screen reveals every question you missed
and what the customer actually wanted.

The oven stays **disabled until every question is answered**, counting down
("3 still to answer") as you go. That is not just a greyed-out button: `bake`
is rejected with `order-not-finished` until the order is complete, so forging
the action does nothing either.

### Why the score is hidden until the oven

Correctness is never written into the game state. `GameState` records only
*which* option you chose; whether it was right is computed once, in `verdictFor`,
at the moment the pizza bakes. There is nothing for the view to leak, and a
contract test asserts that a mid-game state contains no score at all.

---

## Commands

| Command | What it does |
|---|---|
| `npm run check:boot` | Type-checks without emitting. An error here is a setup failure. |
| `npm run check:rules` | Builds, then runs the rule and API tests. |
| `npm test` | Type-check, build and the full suite. |
| `npm start` | Builds and serves on `PORT` (default `4182`). |
| `P2_URL=http://127.0.0.1:4182 npm run check:browser` | Checks an already running game. Starts no second server. |

---

## The two footer buttons

| Button | What it does |
|---|---|
| **Try again** | The *same* customer, same four questions, a fresh pizza and a new run id. |
| **Next customer** | Fetches a *different* ticket from the API and starts it straight away. |

After a failed load, **Next customer** relabels itself to **Try loading again**.

---

## Layout

| File | What it owns |
|---|---|
| [src/genre.ts](./src/genre.ts) | The route, and the domain-action panels (pantry, question, oven). |
| [src/models.ts](./src/models.ts) | State and action types, branded ids, the result envelope, the invariants. |
| [src/rules.ts](./src/rules.ts) | `initialState` and `evaluate`. Pure: no DOM, no clock, no randomness. |
| [src/api.ts](./src/api.ts) | The request, every named failure kind, and `parseConfig`. |
| [src/telemetry.ts](./src/telemetry.ts) | The one instrumented event. |
| [src/view.ts](./src/view.ts) | Every DOM touch. Paints only what the rules returned. |
| [src/app.ts](./src/app.ts) | load → start → dispatch → record → restart. |
| [tests/contract.test.mjs](./tests/contract.test.mjs) | Fixtures P01–P12. |
| [tests/learner.test.mjs](./tests/learner.test.mjs) | My own regression, on a changed input. |
| [tools/server.mjs](./tools/server.mjs) | Static host, game-data API, event collector, fault injection. |
| [tools/release.py](./tools/release.py) | `pack` and `verify` a local release. |

The dependency direction is one-way: `rules.ts` imports only `models.ts`.
Nothing in `rules.ts` can reach the DOM or the network, which is what makes the
tests deterministic.

---

## The rules, precisely

`evaluate(config, state, action)` always returns a result envelope, never throws
and never mutates its inputs.

The game moves through four phases: `base` → `quiz` → `ready` → `baked`.
Answering the last question reaches `ready`; only the **bake** action reaches
`baked`, and only `baked` has a verdict. The oven refuses anything short of a
complete order, so a verdict always covers all four questions.

**Accepted** — `{ status: 'accepted', state, effect, message }` where `effect` is
`base-laid`, `answered`, `ready` or `baked`. None of these say whether an answer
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
| `quiz-not-started` | Answering before the base is laid, or after the last question. |
| `stale-question` | A click that landed on a question already moved past. |
| `not-an-option` | A topping the question did not offer. |
| `nothing-to-bake` | Baking an empty base. |
| `order-not-finished` | Baking before every question is answered. |
| `already-complete` | Any action after the bake. |

`sequence` counts accepted actions only, so it never moves on a rejection.

---

## Loading and failure

The four failure kinds are reported separately, because they need different
responses from the player:

| Kind | Shown as |
|---|---|
| `network` | "The kitchen did not answer." |
| `http` | "The kitchen answered 503." |
| `malformed-json` | "The kitchen sent something unreadable." |
| `unexpected-definition` | "The ticket did not look like a ticket." |

**A failed reload keeps the session.** If a ticket is already in play, a failing
reload shows the error in the banner and leaves the pizza on the bench, still
playable.

To demonstrate each path, inject a fault into the running server:

```
curl http://127.0.0.1:4182/api/fault/http         # 503
curl http://127.0.0.1:4182/api/fault/malformed    # 200 with broken JSON
curl http://127.0.0.1:4182/api/fault/definition   # 200 with a ticket-shaped lie
curl http://127.0.0.1:4182/api/fault/collector    # the event collector fails
curl http://127.0.0.1:4182/api/fault/clear        # back to normal
```

Or start the server with `P2_FAULT=http npm run serve`.

---

## The observed event

Every dispatched action calls the helper once, carrying the run id, the sequence
number, the action, whether it was accepted, and the before/after snapshot. The
footer shows the result of the last call.

A collector failure is reported and the action still stands:

```
event not recorded (collector answered 500) - your move still counts
```

Read the rows back, filtered by the run id shown in the header:

```
curl "http://127.0.0.1:4182/api/events?run=run-134818-01"
```

Rows are also appended to `events.log.jsonl`. The collector is in memory and
ephemeral, so save the row you need before stopping the server.

---

## Local release

Local scope only. Nothing here publishes anywhere.

```
npm test
python3 tools/release.py pack   ../releases/playable-01
python3 tools/release.py verify ../releases/playable-01
python3 ../releases/playable-01/serve.py
```

Stop development before serving a release on the same port, or set `PORT`.

`verify` re-hashes every packed file against the manifest and exits non-zero if
anything is missing, added or changed, so a tampered release cannot pass.

With the release running:

```
P2_URL=http://127.0.0.1:4182 npm run check:browser
```

---

## Where each outcome is evidenced

| Outcome | Evidence |
|---|---|
| Typed models | [src/models.ts](./src/models.ts): branded `IngredientId`/`QuestionId`, the action union, `checkInvariants`. |
| Core logic | [tests/contract.test.mjs](./tests/contract.test.mjs) P01–P14, plus the purity tests. |
| Browser lifecycle | Start the shift → base → four questions → Bake → Try again, all from the page controls. |
| API | The four failure kinds above, and the kept session on a failed reload. |
| Debugging | `tools/server.mjs` fault injection reproduces each failure on demand. |
| Event | The footer line, `GET /api/events?run=…`, and `events.log.jsonl`. |
| Release | `tools/release.py pack` / `verify`, and `check:browser` against the running release. |
