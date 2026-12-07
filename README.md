# Pizza Maker · Order Ticket

A playable TypeScript game for **Project 2, Week 2**, extended with a
server-backed hint feature for **Project 3, Week 3**.

A customer sits down and *describes* what they want rather than naming it. You
lay the sauce and the cheese, answer four questions about the toppings, and send
the pizza to the oven. Only then do you find out what it scored. Once a shift,
you may also ask the kitchen for a hint on the question in front of you.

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
| **Hint** | Ask the kitchen for the answer to the question on the table. Once a shift. |
| **Feedback** | None, until the bake. Your choice goes on the pizza and the customer moves on. |
| **Completion** | You press **Bake the pizza** — but only once all four are answered. |
| **Scoring** | **+5** for a right answer, **0** for a wrong one. Computed by the server. |
| **Outcome** | **PASS only at 20/20.** Anything less is a FAIL. |

Four questions at five points each means the pass mark is full marks: get one
wrong and the order goes back. The end screen reveals every question you missed
and what the customer actually wanted.

The oven stays **disabled until every question is answered**, counting down
("3 still to answer") as you go. That is not just a greyed-out button: `bake`
is rejected with `order-not-finished` until the order is complete, so forging
the action does nothing either.

### Why the score is hidden until the oven - and who actually knows it

Correctness is never written into the game state, and as of this version it is
never written into the *client at all*. `GameConfig.questions` carries no
`answer` field: the server is the only place that ever knows one. A hint is a
real request to `GET /api/hint`, and a bake is a real request to
`POST /api/orders/bake` - the server scores it and replies with a `Verdict`.
`GameState` only ever records *which* option you chose, or what the server
told you; a contract test asserts that a mid-game state contains no score, and
that the reference config the browser receives contains no answer, at all.

### The hint, precisely

The Hint button opens a request (`request-hint`), which app.ts turns into a
real call to the server; the server's reply - or its failure - comes back in as
a second action (`hint-resolved`). A reply that is not one of the question's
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
| [src/rules.ts](./src/rules.ts) | `initialState` and `evaluate`. Pure: no DOM, no clock, no randomness. Hint and bake are each a synchronous request plus a later action that applies the server's reply (or its fallback). |
| [src/api.ts](./src/api.ts) | The request, every named failure kind, `parseConfig`, `requestHint` and `requestVerdict`. |
| [src/telemetry.ts](./src/telemetry.ts) | The one instrumented event, emitted for every action including hint and bake requests and their resolutions. |
| [src/ticket.ts](./src/ticket.ts) | `rowOutcomeFor` - the bounded refactor. Decides one order-ticket row's status and note. Pure: no DOM, independently tested. |
| [src/view.ts](./src/view.ts) | Every DOM touch. Paints only what the rules (and `ticket.ts`) returned. |
| [src/app.ts](./src/app.ts) | load → start → dispatch → record → restart. Owns the hint and bake network round trips, and discards a stale reply if the run has moved on. |
| [tests/contract.test.mjs](./tests/contract.test.mjs) | Fixtures P01–P19. |
| [tests/learner.test.mjs](./tests/learner.test.mjs) | My own regression, on a changed input, plus the API-level hint/bake tests. |
| [tests/ticket.test.mjs](./tests/ticket.test.mjs) | Independent normal- and boundary-case tests for `rowOutcomeFor`, with no DOM involved. |
| [tools/server.mjs](./tools/server.mjs) | Static host, game-data API (reference, hint, bake), event collector, fault injection. |
| [tools/release.py](./tools/release.py) | `pack` and `verify` a local release. |

The dependency direction is one-way: `rules.ts` imports only `models.ts`.
Nothing in `rules.ts` can reach the DOM or the network, which is what makes the
tests deterministic - the network calls themselves live in `app.ts`, and their
results are just more actions.

---

## The rules, precisely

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

To demonstrate each path, inject a fault into the running server:

```
curl http://127.0.0.1:4182/api/fault/http          # the reference endpoint: 503
curl http://127.0.0.1:4182/api/fault/malformed     # the reference endpoint: broken JSON
curl http://127.0.0.1:4182/api/fault/definition    # the reference endpoint: a ticket-shaped lie
curl http://127.0.0.1:4182/api/fault/collector     # the event collector fails
curl http://127.0.0.1:4182/api/fault/hint-down     # the hint endpoint: 503
curl http://127.0.0.1:4182/api/fault/hint-invalid  # the hint endpoint: an illegal ingredient
curl http://127.0.0.1:4182/api/fault/hint-timeout  # the hint endpoint: never answers in time
curl http://127.0.0.1:4182/api/fault/bake-down     # the bake endpoint: 503
curl http://127.0.0.1:4182/api/fault/clear         # back to normal
```

Or start the server with `P2_FAULT=http npm run serve`.

---

## The observed event

Every dispatched action calls the helper once, carrying the run id, the sequence
number, the action, whether it was accepted, and the before/after snapshot -
including a hint request and its resolution, and a bake and its verdict or
retry, each as their own event. The footer shows the result of the last call.

A collector failure is reported and the action still stands:

```
event not recorded (collector answered 500) - your move still counts
```

Read the rows back, filtered by the run id shown in the header:

```
curl "http://127.0.0.1:4182/api/events?run=run-134818-01"
```

Every row is also durably appended to `events.log.jsonl` as it is received, so
recorded events persist across a page reload and across the server itself
being restarted - they are never only live in the browser's own transient UI
state. The `GET /api/events` endpoint, however, is backed by an in-memory
cache capped at the last 500 rows, which is cleared on restart: query that
endpoint for the current run, or read `events.log.jsonl` directly for full
history across restarts.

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
| Core logic | [tests/contract.test.mjs](./tests/contract.test.mjs) P01–P19, plus the purity tests. |
| Bounded refactor | [src/ticket.ts](./src/ticket.ts)'s `rowOutcomeFor`, pulled out of `view.ts`'s DOM code; tested directly in [tests/ticket.test.mjs](./tests/ticket.test.mjs), no DOM required. |
| No answer reaches the client | [tools/check-browser.mjs](./tools/check-browser.mjs): the reference response is checked for the absence of an `answer` field. |
| Hint round trip | [tests/contract.test.mjs](./tests/contract.test.mjs) P15–P18: request, confirm, illegal-advice fallback, null fallback, once-per-run. |
| The four advice cases, plus an irrelevant explanation | [tests/contract.test.mjs](./tests/contract.test.mjs) P19a–e: first question, mid-quiz, last question, after completion, and an illegal explanation. |
| Browser lifecycle | Start the shift → base → four questions → Hint → Bake → Try again, all from the page controls. |
| API | The failure kinds above, and the kept session on a failed reload, hint or bake. |
| Debugging | `tools/server.mjs` fault injection reproduces each failure on demand, for the reference, hint and bake endpoints alike. |
| Event | The footer line, `GET /api/events?run=…`, and `events.log.jsonl`. |
| Release | `tools/release.py pack` / `verify`, and `check:browser` against the running release. |
