# Evidence

**Historical P2/P3 evidence.** The December 7 transcripts below are preserved
unchanged; their Node host, API routes, storage, release commands and test counts
do not describe the current integrated game. Current Section 2 evidence is in
[evidence-index.md](./evidence-index.md#section-2--game-design--showcase-criteria),
with launch instructions in [README.md](./README.md).

Verification run on 2026-12-07, against commit `6767a40` (working tree, hint
button included), Node v24.22.1, on the local dev machine.

This file records the proof behind three review points: `evaluate()` purity
and regression coverage, event persistence, and a packed-release browser
check. Raw command output is captured as it was produced, not edited for
tone.

---

## 1. `evaluate()` purity, and the regression test

**Code shape.** Every branch in [src/rules.ts](./src/rules.ts) builds its
result with `{ ...state, ... }` (see `place`, `answer`, `requestHint`,
`hintResolved`, `bake`, `verdictReceived`, `bakeFailed`) and returns a new
`layers`/`answers` array via spread (`appendLayer`, `[...state.answers, chosen]`)
rather than pushing onto the one it was given. A rejected action hands back
the *exact* input `state` reference unchanged (`reject()`), never a mutated
copy. Nothing in the file touches the DOM, the clock, or `Math.random`.

**Automated proof** - `tests/contract.test.mjs`, `describe('purity', ...)`:
- `evaluate does not mutate the config or the state it is given` - deep-freezes
  the input state (`Object.freeze`, recursively) before calling `evaluate`,
  so any attempted mutation would throw in strict mode; it doesn't.
- `the same inputs always produce the same result` - calls `evaluate` twice
  with an identical state/action pair and asserts the two results are
  `deepEqual`.

**Regression test** - `tests/learner.test.mjs`. Docstring at the top of that
file names the exact bug it was written to catch: the oven was only ever
unlocked after a hard-coded count of four answers, instead of after
`config.questions.length` answers, whichever that happens to be for the
ticket in play. The file runs every contract scenario again against
`SHORT_CONFIG`, a two-question fixture, so a reintroduced hard-coded `4`
would fail immediately on `'hands over to the oven on the second answer, not
the fourth'`.

Full suite, fresh build, same run:

```
$ npm run build
$ npm test

...
ℹ tests 83
ℹ suites 15
ℹ pass 83
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

(Full output in the terminal history of this session; `describe('a
two-question ticket', ...)` and `describe('purity', ...)` both appear green
in that run.)

---

## 2. Event persistence across reloads

Claim being checked: a recorded event survives independently of the
browser's own UI state - it should not disappear just because the page (or
even the server process) is reloaded.

Steps run against a live server (`tools/server.mjs`, packed release on port
4199 - see §3):

```
$ RUNID=persist-check-1796637704
$ curl -s -X POST http://127.0.0.1:4199/api/events -H 'content-type: application/json' -d '{...}'
{
  "recorded": true,
  "sequence": 1
}

$ curl -s "http://127.0.0.1:4199/api/events?run=$RUNID"
{
  "count": 1,
  "rows": [ { "runId": "persist-check-1796637704", ... } ]
}
```

The server process was then killed outright (not just the browser tab
reloaded - a strictly harder case) and the on-disk log inspected directly,
with no server running at all:

```
$ kill 6029   # node tools/server.mjs
$ grep persist-check-1796637704 /home/srushtigadale/releases/playable-03/events.log.jsonl
{"name":"pizza.action","runId":"persist-check-1796637704","sequence":1, ...}
```

The row is still there. Confirms `collectEvent` in
[tools/server.mjs](./tools/server.mjs) durably appends to
`events.log.jsonl` on receipt, rather than the UI (or the server's own
request-scoped memory) being the only place the event ever lived.

**Caveat worth knowing for the walkthrough:** `GET /api/events` itself is
served from an in-memory array capped at 500 rows, which *is* cleared on a
server restart. So the durable copy is the file, not that endpoint, once the
process has restarted. (README's "observed event" section has been updated
to say this plainly instead of calling the whole collector "ephemeral".)

---

## 3. Packed-release browser check

The previously packed release (`~/releases/playable-02`, packed
2026-11-15) predates the hint button - its `dist/app.js` has no `hint`
string in it at all - so it was not valid evidence for the current code.
Repacked fresh:

```
$ python3 tools/release.py pack /home/srushtigadale/releases/playable-03
packed 29 files into /home/srushtigadale/releases/playable-03

$ python3 tools/release.py verify /home/srushtigadale/releases/playable-03
release playable-03 (local scope) packed 2026-12-07T10:01:10+00:00: VERIFIED
```

Served that release on its own port (separate from any dev server) and ran
the browser check against it, not against `npm run serve`:

```
$ PORT=4199 HOST=127.0.0.1 python3 /home/srushtigadale/releases/playable-03/serve.py &
$ P2_URL=http://127.0.0.1:4199 npm run check:browser

checking http://127.0.0.1:4199

ok   the page is served - status 200
ok   the page mounts the app
ok   the page loads the module
ok   the compiled entry point is served - status 200
ok   the game-data API answers - status 200
ok   the config names a pizzeria
ok   the config names a customer
ok   the config offers a pantry
ok   the base is sauce then cheese
ok   the customer asks four questions - 4 asked
ok   every question offers four distinct toppings
ok   no question exposes an answer: the server is the only place that knows one
ok   the config names a ticketIndex
ok   the hint endpoint answers - status 200
ok   the hint names one of the question's own options
ok   the bake endpoint answers - status 200
ok   the bake endpoint returns a scored verdict
ok   the collector accepts an event - status 202
ok   the event can be read back by run id - 1 row(s)

all checks passed
```

All 18 checks pass, including the hint endpoint, against the packed
artifact - the thing that actually ships, not a dev server with `tsc`
freshly watching source.

---

## Notes on prompts / guided support

This project was built with Copilot SDK (VS Code) as guided support across
two sessions, reconstructed here from the session history rather than
memory, for auditability:

**Hint-button feature session** (2026-11-27 to 2026-12-02). Driven by a
reviewed-feedback slide deck, the author directed scope turn by turn rather
than handing over an open-ended spec: "lets keep a hint button and we can
use only once, the hint will give the correct answer", a follow-up asking
where questions/answers live in the codebase, a request to surface the
one-hint-per-run limit to the player in the UI, and - notably - a pushback
question before accepting the design, "why should we want a server to send
us hint when the hint is present in gamestate", which is what led to the
hint answer being kept server-side only and fetched over `/api/hint` rather
than read out of local state (see `src/rules.ts`'s `requestHint`/
`hintResolved` and the server comment in `tools/server.mjs` on why the
server is "the only place that ever sees an answer"). Other turns in that
session asked for plain-language explanations of client/server/browser
terms and of a specific refactor (the extraction that became
`rowOutcomeFor` in [src/ticket.ts](./src/ticket.ts)) before approving it.
The AI assistant wrote the code, this file's `src/`, `tests/`, and
`tools/*` entries above were produced in that session; the author reviewed
and approved rather than hand-writing each line.

**This evidence/audit session** (2026-12-07). Prompted by second-round
review feedback asking to confirm purity, regression coverage, event
persistence, and a packed-release check, and to add this file. The AI
assistant ran the existing test suite, inspected `src/rules.ts` for
mutation, repacked and verified a release, and ran the commands recorded
above; the author did not hand-run these commands separately before they
were captured here.

No parts of this feature were implemented by the author without AI
assistance - the author's own role was directing scope, asking clarifying
questions, and approving each step, not writing code directly.

## Section 2 close-out (2026-12-12)

The current game uses the ASP.NET Core/C# session API and SQLite, not the
historical Node host above. The final daily flow has exactly one result retry
after every bake, including 20/20. Perfection shows a polished score dashboard,
short fanfare, and inward confetti from both screen edges; the story starts only
through **View the video**. Reload does not replay the celebration and resumes a
retry in progress.

The learner confirmed audio playback and approved the final refinements.
The AI assistant using Copilot SDK in VS Code implemented the changes and
verified 95 frontend tests, 26 integrated smoke checks, and live UI/audio checks.
Section 2 implementation/documentation are complete; independent showcase
feedback, peer replay, solo demonstration and final release remain separately
labelled limitations/tasks, not fabricated completions.
