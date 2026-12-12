# Failure correlation (criterion 1.8, part 2)

**Recorded integration evidence, retained at the Section 2 close-out
(2026-12-12).** The historical request ids, temporary-workspace paths and
transcripts below are not fresh runs of the final build. Current launch and
verification instructions are in [handover.md](./handover.md).

A deliberately injected failure, followed from the HTTP response through to the application log and the telemetry span file, using the response and an independent `GET` of the stored state to explain what happened. Run against a clean workspace (`/tmp/pizza-1-8/ws`), server started with `--migrate true`.

## The injection

```
$ curl -s "http://127.0.0.1:5499/api/fault/bake-down"
{"hintMode":"Success","ovenDown":true,"collectorDown":false}
```

`ovenDown` is this project's equivalent of the manual's `SAVE_FAILED` fixture: a deliberately broken dependency (the scoring step), injected on purpose so its failure path can be evidenced, not a bug.

## Driving a session to the failure

A session (ticket 4, "Ada, table 4") was taken through base + all four answers, then baked while the fault was active.

```
$ curl -si -X POST http://127.0.0.1:5499/api/sessions/a409197a0a1140db9e482a5b013d357c/bake

HTTP/1.1 200 OK
X-Request-Id: 3fabc07a67014478afd42d069bb0a577
X-Lab-Release: dev

{
  "requestId": "3fabc07a67014478afd42d069bb0a577",
  "sessionId": "a409197a0a1140db9e482a5b013d357c",
  "status": "accepted",
  "effect": "bake-retry",
  "reason": null,
  "message": "The oven did not answer. The order is still complete - try baking again.",
  "state": {
    "phase": "ready",
    "answers": [
      { "question": "q1", "chosen": "ham" },
      { "question": "q2", "chosen": "pepper" },
      { "question": "q3", "chosen": "ham" },
      { "question": "q4", "chosen": "basil" }
    ],
    "sequence": 8,
    "verdict": null
  }
}
```

**Reading the response alone**: the HTTP layer never sees an error (200, not 5xx) - `GameEngine.BakeFailed` is the *deterministic fallback* path, not an exception. `effect: "bake-retry"` and `verdict: null` say plainly that nothing was scored; `phase: "ready"` (not `"baking"` or `"baked"`) says the order is still intact and biddable again. The `X-Request-Id` header and the `requestId` field carry the same value, `3fabc07a67014478afd42d069bb0a577`.

## Correlating the requestId

```
$ grep 3fabc07a67014478afd42d069bb0a577 /tmp/pizza-1-8/ws/api.log
2026-12-09 19:15:38.415 +05:30 [INF] bake session=a409197a0a1140db9e482a5b013d357c
  type=bake-resolved outcome=accepted effect=bake-retry reason=null
  requestId=3fabc07a67014478afd42d069bb0a577 - The oven did not answer.
  The order is still complete - try baking again.

$ grep 3fabc07a67014478afd42d069bb0a577 /tmp/pizza-1-8/ws/action-spans.jsonl
{"requestId":"3fabc07a67014478afd42d069bb0a577","sessionId":"a409197a0a1140db9e482a5b013d357c",
 "kind":"bake","actionType":"bake-resolved","outcome":"accepted","effect":"bake-retry","reason":null,
 "message":"The oven did not answer. The order is still complete - try baking again.",
 "at":"2026-12-09T13:45:38.4125532+00:00"}
```

Exactly one line in each file, both carrying the same `requestId`, the same `sessionId`, and the same explanation the HTTP response gave - the Serilog line (`api.log`) and the structured span (`action-spans.jsonl`) are two independent, durable records of the same event, keyed by the same id the caller already held.

## Confirming via an independent GET

```
$ curl -s http://127.0.0.1:5499/api/sessions/a409197a0a1140db9e482a5b013d357c
{
  "requestId": "fa1650abf5ba41649ba358761e82ca23",
  "state": {
    "phase": "ready",
    "answers": [ ...all four, unchanged... ],
    "sequence": 8,
    "verdict": null
  }
}
```

A brand new request (its own, different `requestId` - this is a separate call, correctly not reusing the failed bake's id) shows the exact same stored state the bake response already described: still `"ready"`, still unscored, all four answers intact. The order was never lost, and baking again (with the fault cleared) would be a completely ordinary bake - not a special recovery path.

## Grafana / telemetry dashboard

**Not built.** This project correlates failures through `api.log` (Serilog) and `action-spans.jsonl` (a structured span file, one line per action/hint/bake) only - there is no Loki/Grafana stack running. Per the manual's own explicit allowance for a labelled local substitute ("Without the facilitator's classroom variables, sync performs the labelled LOCAL RECONCILE. That is valid project evidence only when labelled as such."), this is recorded honestly as **local log/span correlation, no Grafana**, not claimed as a dashboard view.

## Three human hint-usefulness judgements

**Fully Evidenced.** Recorded live, by the learner, playing the actual game in a real browser (not read from code or inferred) — three separate sessions, one per hint mode, each judged independently of the automated pass/fail checks above. Session ids and exact server-side timestamps are in `action-spans.jsonl` for the run (`/tmp/pizza-1-8-live/action-spans.jsonl` at the time of recording).

| # | Mode | What happened in the browser | Learner's judgement |
|---|---|---|---|
| 1 | `hint-success` | Clue: *"Start with the cured sausage seasoned with paprika, sliced into discs."* → `"Hint confirmed: the customer means Pepperoni."` | **Very useful - solved the riddle clearly.** *"the hint gives direct answer"* |
| 2 | `hint-validation` | Clue: *"The one that is neither plant nor animal. It grows in the dark."* (mushroom) → kitchen answered with something off-menu → `"No hint came through. Nothing was spent - ask again anytime."` (shown in amber/warn styling, Hint button still at ×1) | **Clear and honest about failing.** *"quite useful as I know I can try again"* |
| 3 | `hint-timeout` | Clue: *"The pink one that comes from a pig, but is not the spicy sausage."* (ham) → kitchen deliberately set to answer after 6s; the server's own 3s internal timeout fired first (confirmed via `action-spans.jsonl` timestamps: several real seconds elapsed between the request and the `hint-resolved` span) → same fallback message | **The wait felt reasonable, fallback was clear.** *"clear message"* |

All three used the exact same message/tone for an empty-handed outcome (validation and timeout both land on `effect: "hint-unavailable"`), and in both cases the Hint button remained enabled at "×1" rather than being spent - the learner could confirm this directly in the browser, not just from a response body.

## Relationship to the final Section 2 game

The final UI refinements do not turn a failed hint or bake into a success.
`hint-unavailable` and `bake-retry` remain warning outcomes; a failed bake keeps
the ready order and offers another bake, not a scored-result celebration.
The fanfare/confetti are reserved for a newly completed perfect 20/20 bake.
The result's **Try again** creates a new session; it does not delete stored
sessions or change the rejected-action/storage semantics recorded above.

The final frontend suite passed 95 tests, including the warning-tone cases;
26 integrated smoke checks passed on port 5199. The three hint judgements above
remain recorded learner observations, not outstanding tasks or peer feedback.
Section 2 design/audio evidence is consolidated in
[evidence-index.md](./evidence-index.md#section-2--game-design--showcase-criteria).
