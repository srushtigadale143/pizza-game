# Review note (PR style)

**Historical simulated integration review.** The captured 7-test review below
belongs to an earlier revision with `retryTicketFor`; those transcripts are not
current suite counts. It remains simulated, not a real peer review.

Review type: [ ] real peer review (author: ______)   [x] **SIMULATED** peer review (`tools/peer-change.py` fixture)
Reviewer (synthetic ID): `learner-01`   Written before discussion at: n/a (no teammate; see label above)

There is no real second learner on this project, so `tools/peer-change.py` stands in for "swap a bounded diff with a teammate": it writes one small, plausible, genuinely wrong change into a tracked file (`src/present.ts`), which is then reviewed exactly as if a teammate had opened it as a PR — including running the existing automated tests against it *before* knowing the answer, not after.

| Field | Your review |
|---|---|
| Change under review (files, commit) | `src/present.ts` — `toneFor`, working-tree diff produced by `python3 tools/peer-change.py apply` (base: this project's P5 commit on top of `4f89014`) |
| Trigger (what input exposes the problem) | Running the existing suite, `node --test tests/present.test.mjs`, against the swapped-in diff. The specific input that exposes it: an `ActionOutcome` with `status: 'accepted', effect: 'bake-retry'` — i.e. a bake that failed and fell back, the exact case `tests/present.test.mjs`'s `'is warn, not good, for a bake that failed and must be retried'` asserts on. |
| Changed behaviour (observed) | The diff correctly adds the `hint-unavailable` → `'warn'` case (the bug it claims to fix) but narrows the existing `\|\| outcome.effect === 'bake-retry'` clause down to just `hint-unavailable`, silently dropping the `bake-retry` case. A failed bake that falls back to retry is still rendered `'good'` — the same defect class the diff was meant to close, half-fixed. |
| Contract reference | `src/present.ts`'s own doc comment on `toneFor`: *"an accepted-but-empty-handed hint ... **or a failed bake that had to fall back** is a shrug, not a win"* — the diff satisfies the first half of its own stated contract and silently violates the second. |
| Exact correction requested | Restore the full condition: `if (outcome.effect === 'hint-unavailable' \|\| outcome.effect === 'bake-retry') return 'warn';` — one clause, not a rewrite. |
| Check that will show the correction works | Rerun `node --test tests/present.test.mjs`: the `bake-retry` case in the `toneFor` suite must pass, and nothing else in the file may change outcome. |
| Test evidence (failing pipeline record, passing pipeline record) | **Failing** (6/7, with the exact bake-retry case failing — `AssertionError: 'good' !== 'warn'`) and **passing** (7/7) runs both captured verbatim below. |
| Decision | [ ] accept   [x] **request correction** — applied via `python3 tools/peer-change.py revert`, then rechecked. |

### Failing run (the diff as submitted)

```
$ python3 tools/peer-change.py apply
applied the simulated teammate's diff to src/present.ts

$ npm run build && node --test tests/present.test.mjs
▶ toneFor
  ✔ is bad for any rejected outcome
  ✔ is good for a real accepted outcome
  ✔ is warn, not good, for an accepted-but-empty-handed hint
  ✖ is warn, not good, for a bake that failed and must be retried
      AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
      'good' !== 'warn'
✖ toneFor
▶ retryTicketFor (unaffected: 3/3 pass)
ℹ tests 7
ℹ pass 6
ℹ fail 1
```

### Recheck of the corrected diff

```
$ python3 tools/peer-change.py revert
reverted src/present.ts to the corrected version

$ diff -u <backup-of-correct-version> src/present.ts && echo "identical to the correct version"
identical to the correct version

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

Passing automated integration tests on the whole integrated workspace, same corrected tree:

```
$ npm test
ℹ tests 90
ℹ pass 90
ℹ fail 0

$ dotnet test PizzaGame.Core.Tests/PizzaGame.Core.Tests.csproj
Passed! - Failed: 0, Passed: 47, Skipped: 0, Total: 47
```

### Swap: what the author explained to me / what I explained to the author

Since this is a simulated swap, both roles are the same learner reasoning from two different vantage points:

- **As the "author"** of `toneFor`: the intent was narrow — warn, don't celebrate, whenever an *accepted* outcome left the player with nothing actually new (no hint delivered, no score produced). That intent covers exactly two effects today, `hint-unavailable` and `bake-retry`; either one being dropped is a regression against that intent, not a style choice.
- **As the "reviewer"**: a partial fix for a reported bug is often more dangerous than no fix at all, because it reads as closed. The test suite is what actually caught this, not a read-through — which is itself the argument for keeping `tests/present.test.mjs` covering both branches explicitly, one assertion per effect, rather than a single combined case that could pass on either branch alone.

## Section 2 learner-feedback review (2026-12-12)

This is recorded learner feedback and implementation verification, not an
independent peer review:

| Feedback | Final decision and observed check |
|---|---|
| Audio works in the learner's browser. | Keep kitchen music, button pops, generated story score and narration; record the listening confirmation without claiming across-device quality. |
| Duplicate retries are redundant; one retry is needed after every attempt, including perfection. | Exactly one **Try again** below every result. Live perfect, imperfect and recovered-result checks each counted one; retry/reload kept the same customer. |
| Do not automatically start the story; improve the winning dashboard. | Gold-accented score card and star seal, with **View the video**. A real perfect bake/reload left the dialog closed; the explicit button started playback. |
| Falling confetti looks bad; launch it from both sides toward the scoreboard. | 24 particles from each screen edge, aimed at the score. Desktop/mobile geometry and 1.8s cleanup verified; reduced-motion suppression retained. |

The learner approved the final iteration. Final `npm test`: 95 passed;
integrated smoke check on port 5199: 26 passed. Implementation/documentation are
complete; independent design/soundtrack review is not claimed.
See [evidence-index.md](./evidence-index.md#section-2--game-design--showcase-criteria).
