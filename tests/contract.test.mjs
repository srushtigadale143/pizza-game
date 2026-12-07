/**
 * contract.test.mjs - fixtures P01-P18 for the Pizza Maker quiz route.
 *
 * Each fixture names a before-state, an action and the promised after-state.
 * Baking and hinting are both two-step conversations in this version: a
 * synchronous request that rules.ts validates and records, and a later
 * action that applies whatever the server replied (or the deterministic
 * fallback, if it did not). These fixtures drive both ends by hand - the
 * actual network call lives in app.ts, not here.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInvariants, totalLayers } from '../dist/models.js';
import { evaluate, initialState } from '../dist/rules.js';
import { parseConfig } from '../dist/api.js';
import {
  BAKE,
  BAKE_FAILED,
  LAY_BASE,
  REFERENCE_CONFIG,
  RIGHT_ANSWERS,
  askHint,
  deepFreeze,
  place,
  reply,
  resolveHint,
  run,
  sampleVerdict,
  verdictReceivedAction,
} from './fixtures.mjs';

const config = deepFreeze(structuredClone(REFERENCE_CONFIG));

const fresh = () => initialState(config);
const based = () => run(evaluate, config, fresh(), LAY_BASE).state;

function assertSound(state) {
  assert.deepEqual(checkInvariants(config, state), [], 'invariants must hold');
}

/** A plausible answer sequence that reaches the oven. */
const allAnswered = () => RIGHT_ANSWERS.map((option, index) => reply(config, index, option));

/** Drives a based() state all the way to 'baked' with the given verdict. */
function bakedWith(verdict) {
  const ready = run(evaluate, config, based(), allAnswered()).state;
  const baking = evaluate(config, ready, BAKE).state;
  return evaluate(config, baking, verdictReceivedAction(verdict)).state;
}

describe('P01-P02 start', () => {
  it('P01 initialState is an empty base, before any question', () => {
    const state = fresh();

    assert.equal(state.phase, 'base');
    assert.deepEqual(state.layers, []);
    assert.equal(state.questionIndex, 0);
    assert.deepEqual(state.answers, []);
    assert.equal(state.sequence, 0);
    assert.equal(state.verdict, null);
    assert.equal(state.hint, null);
    assert.equal(state.hintPending, null);
    assertSound(state);
  });

  it('P02 initialState is independent of any previous run', () => {
    const played = run(evaluate, config, fresh(), LAY_BASE).state;
    const restarted = initialState(config);

    assert.equal(played.layers.length, 2);
    assert.equal(restarted.layers.length, 0);
    assert.deepEqual(restarted, fresh());
  });

  it('P02b the pizza holds the base plus one layer per question', () => {
    assert.equal(totalLayers(config), 6);
  });
});

describe('P03-P05 laying the base', () => {
  it('P03 the sauce is accepted onto an empty base', () => {
    const result = evaluate(config, fresh(), place('sauce'));

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'base-laid');
    assert.equal(result.state.phase, 'base');
    assert.deepEqual(result.state.layers, [
      { ingredient: 'sauce', position: 0, source: 'base' },
    ]);
    assert.equal(result.state.sequence, 1);
    assertSound(result.state);
  });

  it('P04 the cheese completes the base and opens the quiz', () => {
    const { result } = run(evaluate, config, fresh(), LAY_BASE);

    assert.equal(result.status, 'accepted');
    assert.equal(result.state.phase, 'quiz');
    assert.equal(result.state.layers.length, 2);
    assert.equal(result.state.questionIndex, 0);
    assert.deepEqual(result.state.answers, []);
    assert.equal(result.state.verdict, null);
    assertSound(result.state);
  });

  it('P05 the base must go down in order', () => {
    const empty = fresh();

    const early = evaluate(config, empty, place('mozzarella'));
    assert.equal(early.status, 'rejected');
    assert.equal(early.reason, 'sauce-must-be-first');
    assert.equal(early.state, empty);

    const sauced = evaluate(config, empty, place('sauce')).state;
    const skipped = evaluate(config, sauced, place('mushroom'));
    assert.equal(skipped.status, 'rejected');
    assert.equal(skipped.reason, 'cheese-must-follow-sauce');
    assert.equal(skipped.state, sauced);
  });
});

describe('P06-P08 invalid actions preserve state', () => {
  const cases = [
    {
      id: 'P06',
      why: 'an ingredient that is not in the pantry',
      before: () => fresh(),
      action: () => place('anchovy'),
      reason: 'unknown-ingredient',
    },
    {
      id: 'P07',
      why: 'answering before the base is laid',
      before: () => fresh(),
      action: () => reply(config, 0, 'mushroom'),
      reason: 'quiz-not-started',
    },
    {
      id: 'P08',
      why: 'placing by hand once the base is down',
      before: () => based(),
      action: () => place('mushroom'),
      reason: 'base-already-laid',
    },
    {
      id: 'P08b',
      why: 'an option the question did not offer',
      before: () => based(),
      action: () => reply(config, 0, 'pepperoni'),
      reason: 'not-an-option',
    },
    {
      id: 'P08c',
      why: 'a question the customer has moved past',
      before: () => based(),
      action: () => reply(config, 2, 'basil'),
      reason: 'stale-question',
    },
    {
      id: 'P08d',
      why: 'baking an empty base',
      before: () => fresh(),
      action: () => BAKE,
      reason: 'nothing-to-bake',
    },
    {
      id: 'P08e',
      why: 'baking before a single question is answered',
      before: () => based(),
      action: () => BAKE,
      reason: 'order-not-finished',
    },
  ];

  for (const testCase of cases) {
    it(`${testCase.id} rejects ${testCase.why} and returns the same state`, () => {
      const before = testCase.before();
      const result = evaluate(config, before, testCase.action());

      assert.equal(result.status, 'rejected');
      assert.equal(result.reason, testCase.reason);
      assert.equal(result.state, before, 'the identical state object is returned');
      assert.equal(result.state.sequence, before.sequence, 'sequence does not move');
    });
  }
});

describe('P09-P11 answering', () => {
  it('P09 an answer places the chosen topping and advances', () => {
    const result = evaluate(config, based(), reply(config, 0, 'mushroom'));

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'answered');
    assert.equal(result.state.phase, 'quiz');
    assert.equal(result.state.questionIndex, 1);
    assert.deepEqual(result.state.answers, [{ question: 'q1', chosen: 'mushroom' }]);
    assert.deepEqual(result.state.layers[2], {
      ingredient: 'mushroom',
      position: 2,
      source: 'answer',
    });
    assertSound(result.state);
  });

  it('P10 any option is accepted exactly the same way: rules.ts cannot tell them apart', () => {
    const first = evaluate(config, based(), reply(config, 0, 'mushroom'));
    const second = evaluate(config, based(), reply(config, 0, 'basil'));

    assert.equal(second.status, 'accepted');
    assert.equal(second.effect, first.effect, 'the effect must not give the game away');
    assert.equal(second.state.questionIndex, first.state.questionIndex);
    assert.equal(second.state.layers.length, first.state.layers.length);
    assert.equal(second.state.verdict, null, 'no verdict until the bake');
  });

  it('P11 nothing in a mid-quiz state records a score or an answer key', () => {
    const state = run(evaluate, config, based(), [
      reply(config, 0, 'basil'),
      reply(config, 1, 'olive'),
    ]).state;

    const serialised = JSON.stringify(state);
    assert.equal(state.verdict, null);
    assert.ok(!serialised.includes('correct'), 'state must not carry correctness');
    assert.ok(!serialised.includes('score'), 'state must not carry a running score');
    assert.ok(!serialised.includes('wanted'), 'state must not carry an answer key');
    assert.deepEqual(state.answers, [
      { question: 'q1', chosen: 'basil' },
      { question: 'q2', chosen: 'olive' },
    ]);
  });

  it('P11b a fully answered order still scores nothing before the oven', () => {
    const ready = run(evaluate, config, based(), allAnswered()).state;

    assert.equal(ready.phase, 'ready');
    assert.equal(ready.verdict, null);
    assert.ok(!JSON.stringify(ready).includes('score'));
  });
});

describe('P12-P14 baking is a two-step round trip', () => {
  it('P12 the last answer hands over to the oven without baking', () => {
    const { result } = run(evaluate, config, based(), allAnswered());

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'ready');
    assert.equal(result.state.phase, 'ready');
    assert.equal(result.state.layers.length, 6);
    assert.equal(result.state.verdict, null, 'nothing is scored until the oven');
    assertSound(result.state);
  });

  it('P12b bake sends the order and waits: nothing is scored yet', () => {
    const ready = run(evaluate, config, based(), allAnswered()).state;
    const result = evaluate(config, ready, BAKE);

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'baking');
    assert.equal(result.state.phase, 'baking');
    assert.equal(result.state.verdict, null, 'the server has not replied yet');
    assertSound(result.state);
  });

  it('P12c while baking, every other action is refused: the order is already sent', () => {
    const ready = run(evaluate, config, based(), allAnswered()).state;
    const baking = evaluate(config, ready, BAKE).state;

    for (const action of [place('sauce'), reply(config, 0, 'mushroom'), BAKE, askHint(config, 0)]) {
      const result = evaluate(config, baking, action);
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason, 'oven-busy');
      assert.equal(result.state, baking);
    }
  });

  it('P12d verdict-received applies exactly the verdict it is given, passed or not', () => {
    const passing = bakedWith(sampleVerdict());
    assert.equal(passing.phase, 'baked');
    assert.deepEqual(passing.verdict, sampleVerdict());
    assertSound(passing);

    const failing = bakedWith(sampleVerdict({ passed: false, score: 15, correctCount: 3 }));
    assert.equal(failing.phase, 'baked');
    assert.equal(failing.verdict.passed, false);
    assert.equal(failing.verdict.score, 15);
    assertSound(failing);
  });

  it('P12e verdict-received and bake-failed are refused outside baking', () => {
    const ready = run(evaluate, config, based(), allAnswered()).state;

    const strayVerdict = evaluate(config, ready, verdictReceivedAction(sampleVerdict()));
    assert.equal(strayVerdict.status, 'rejected');
    assert.equal(strayVerdict.reason, 'not-baking');
    assert.equal(strayVerdict.state, ready);

    const strayFailure = evaluate(config, ready, BAKE_FAILED);
    assert.equal(strayFailure.status, 'rejected');
    assert.equal(strayFailure.reason, 'not-baking');
  });

  it('P13 a failed bake hands the order back, complete and unscored, and can be retried', () => {
    const ready = run(evaluate, config, based(), allAnswered()).state;
    const baking = evaluate(config, ready, BAKE).state;

    const failed = evaluate(config, baking, BAKE_FAILED);
    assert.equal(failed.status, 'accepted');
    assert.equal(failed.effect, 'bake-retry');
    assert.equal(failed.state.phase, 'ready');
    assert.equal(failed.state.verdict, null);
    assert.equal(failed.state.answers.length, 4, 'the order is still complete');
    assertSound(failed.state);

    // The retry is a completely ordinary bake.
    const retried = evaluate(config, failed.state, BAKE);
    assert.equal(retried.status, 'accepted');
    assert.equal(retried.state.phase, 'baking');
  });

  it('P14 the oven refuses a half-answered order at every stage', () => {
    let state = based();

    for (const [index, option] of RIGHT_ANSWERS.entries()) {
      const tooSoon = evaluate(config, state, BAKE);

      assert.equal(tooSoon.status, 'rejected', `after ${index} answers`);
      assert.equal(tooSoon.reason, 'order-not-finished');
      assert.equal(tooSoon.state, state, 'the pizza is untouched');
      assert.equal(tooSoon.state.verdict, null, 'nothing is scored');

      state = evaluate(config, state, reply(config, index, option)).state;
    }

    // Only now, with all four answered, does the oven accept it.
    const accepted = evaluate(config, state, BAKE);
    assert.equal(accepted.status, 'accepted');
    assert.equal(accepted.state.phase, 'baking');
  });

  it('P14b every action after a completed bake preserves the completed state', () => {
    const baked = bakedWith(sampleVerdict());

    for (const action of [place('sauce'), reply(config, 0, 'mushroom'), BAKE, askHint(config, 0)]) {
      const result = evaluate(config, baked, action);
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason, 'already-complete');
      assert.equal(result.state, baked);
    }
  });

  it('P14c the oven is the only way to finish: an answer alone never reaches it', () => {
    const ready = run(evaluate, config, based(), allAnswered()).state;

    assert.equal(ready.phase, 'ready');
    assert.equal(ready.verdict, null);

    const stray = evaluate(config, ready, reply(config, 0, 'mushroom'));
    assert.equal(stray.status, 'rejected');
    assert.equal(stray.reason, 'quiz-not-started');
    assert.equal(stray.state, ready);
  });
});

describe('P15-P18 hint is a two-step round trip', () => {
  it('P15 a request opens, but reveals nothing by itself', () => {
    const before = based();
    const result = evaluate(config, before, askHint(config, 0));

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'hint-requested');
    assert.equal(result.state.hintPending, 'q1');
    assert.equal(result.state.hint, null, 'nothing is revealed until the server replies');
    assert.equal(result.state.layers.length, before.layers.length, 'no layer is placed');
    assert.deepEqual(result.state.answers, [], 'no answer is recorded');
    assertSound(result.state);
  });

  it('P15b a legal reply confirms the hint and clears the pending flag', () => {
    const requested = evaluate(config, based(), askHint(config, 0)).state;
    const result = evaluate(config, requested, resolveHint(config, 0, 'mushroom'));

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'hint-confirmed');
    assert.deepEqual(result.state.hint, { question: 'q1', ingredient: 'mushroom' });
    assert.equal(result.state.hintPending, null);
    assertSound(result.state);
  });

  it('P16 once confirmed, the hint cannot be requested again, even on a later question', () => {
    const requested = evaluate(config, based(), askHint(config, 0)).state;
    const confirmed = evaluate(config, requested, resolveHint(config, 0, 'mushroom')).state;

    const again = evaluate(config, confirmed, askHint(config, 0));
    assert.equal(again.status, 'rejected');
    assert.equal(again.reason, 'hint-already-used');

    const onNextQuestion = run(evaluate, config, confirmed, [reply(config, 0, 'mushroom')]).state;
    const laterRequest = evaluate(config, onNextQuestion, askHint(config, 1));
    assert.equal(laterRequest.status, 'rejected');
    assert.equal(laterRequest.reason, 'hint-already-used');
  });

  it('P16b a reply naming something outside the question\'s options is not spent', () => {
    const requested = evaluate(config, based(), askHint(config, 0)).state;
    const result = evaluate(config, requested, resolveHint(config, 0, 'anchovy'));

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'hint-unavailable');
    assert.equal(result.state.hint, null, 'an illegal reply is not a hint');
    assert.equal(result.state.hintPending, null);
    assertSound(result.state);

    // Nothing was spent, so it can be asked for again.
    const retried = evaluate(config, result.state, askHint(config, 0));
    assert.equal(retried.status, 'accepted');
  });

  it('P16c a null reply (network failure or timeout) falls back the same way', () => {
    const requested = evaluate(config, based(), askHint(config, 0)).state;
    const result = evaluate(config, requested, resolveHint(config, 0, null));

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'hint-unavailable');
    assert.equal(result.state.hint, null);
    assertSound(result.state);
  });

  it('P17 a request is guarded like an answer: no quiz, stale question', () => {
    const empty = fresh();
    const tooSoon = evaluate(config, empty, askHint(config, 0));
    assert.equal(tooSoon.status, 'rejected');
    assert.equal(tooSoon.reason, 'quiz-not-started');
    assert.equal(tooSoon.state, empty);

    const quiz = based();
    const stale = evaluate(config, quiz, askHint(config, 2));
    assert.equal(stale.status, 'rejected');
    assert.equal(stale.reason, 'stale-question');
    assert.equal(stale.state, quiz);
  });

  it('P17b only one request may be in flight at a time', () => {
    const requested = evaluate(config, based(), askHint(config, 0)).state;
    const second = evaluate(config, requested, askHint(config, 0));

    assert.equal(second.status, 'rejected');
    assert.equal(second.reason, 'hint-already-pending');
    assert.equal(second.state, requested);
  });

  it('P17c a reply that nothing is pending for is discarded as stale', () => {
    const neverAsked = evaluate(config, based(), resolveHint(config, 0, 'mushroom'));
    assert.equal(neverAsked.status, 'rejected');
    assert.equal(neverAsked.reason, 'hint-not-pending');

    // A reply for a different question than the one actually pending.
    const requested = evaluate(config, based(), askHint(config, 0)).state;
    const wrongQuestion = evaluate(config, requested, resolveHint(config, 1, 'olive'));
    assert.equal(wrongQuestion.status, 'rejected');
    assert.equal(wrongQuestion.reason, 'hint-not-pending');
    assert.equal(wrongQuestion.state, requested);
  });

  it('P18 a hint never changes score-relevant state, confirmed or not', () => {
    const confirmed = run(evaluate, config, based(), [
      askHint(config, 0),
      resolveHint(config, 0, 'mushroom'),
    ]).state;
    const baked = bakedWith(sampleVerdict());
    void confirmed; // exercised for its invariants above; the bake path is independent of it.

    const bakedAfterHint = (() => {
      const ready = run(evaluate, config, confirmed, allAnswered()).state;
      const baking = evaluate(config, ready, BAKE).state;
      return evaluate(config, baking, verdictReceivedAction(sampleVerdict())).state;
    })();

    assert.deepEqual(bakedAfterHint.verdict, baked.verdict, 'the verdict is whatever the server sent, hint or not');
  });
});

/**
 * P19 - the brief's required demo set: a hint at the start, mid-quiz, near
 * the end, after completion, and one irrelevant/illegal explanation. The
 * maze-game template calls these "initial, beside a wall, near goal,
 * completed, plus an irrelevant explanation"; here the equivalent positions
 * are the first question, a middle question, the last question, and after
 * the bake.
 */
describe('P19 the four advice cases, plus an irrelevant explanation', () => {
  it('P19a initial: a hint on the very first question of a fresh quiz', () => {
    const atStart = based();
    assert.equal(atStart.questionIndex, 0);

    const result = evaluate(config, atStart, askHint(config, 0));
    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'hint-requested');
    assert.equal(result.state.hintPending, 'q1');
  });

  it('P19b mid-quiz: a hint on a question that is neither first nor last', () => {
    const midway = run(evaluate, config, based(), [reply(config, 0, 'mushroom')]).state;
    assert.equal(midway.questionIndex, 1);

    const requested = evaluate(config, midway, askHint(config, 1));
    const confirmed = evaluate(config, requested.state, resolveHint(config, 1, 'olive'));

    assert.equal(confirmed.status, 'accepted');
    assert.equal(confirmed.effect, 'hint-confirmed');
    assert.deepEqual(confirmed.state.hint, { question: 'q2', ingredient: 'olive' });
  });

  it('P19c near the end: a hint on the last question of the quiz', () => {
    const nearEnd = run(evaluate, config, based(), [
      reply(config, 0, 'mushroom'),
      reply(config, 1, 'olive'),
      reply(config, 2, 'basil'),
    ]).state;
    assert.equal(nearEnd.questionIndex, 3, 'the fourth and final question is now on the table');

    const requested = evaluate(config, nearEnd, askHint(config, 3));
    assert.equal(requested.status, 'accepted');

    const confirmed = evaluate(config, requested.state, resolveHint(config, 3, 'pineapple'));
    assert.equal(confirmed.effect, 'hint-confirmed');
    assert.deepEqual(confirmed.state.hint, { question: 'q4', ingredient: 'pineapple' });
  });

  it('P19d completed: a hint request after the order is already baked is refused outright', () => {
    const baked = bakedWith(sampleVerdict());

    const result = evaluate(config, baked, askHint(config, 0));
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason, 'already-complete');
    assert.equal(result.state, baked);
  });

  it('P19e an irrelevant explanation: advice naming something no question ever offered is never shown', () => {
    const requested = evaluate(config, based(), askHint(config, 0)).state;

    const result = evaluate(config, requested, resolveHint(config, 0, 'anchovy'));
    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'hint-unavailable', 'treated as no advice at all, not a wrong one');
    assert.equal(result.state.hint, null);
    assert.equal(result.state.hintPending, null, 'free to ask again');
  });
});

describe('purity', () => {
  it('evaluate does not mutate the config or the state it is given', () => {
    const state = deepFreeze(based());
    const result = evaluate(config, state, reply(config, 0, 'mushroom'));

    assert.equal(result.status, 'accepted');
    assert.equal(state.layers.length, 2, 'the input state is untouched');
    assert.equal(config.questions.length, 4, 'the config is untouched');
  });

  it('the same inputs always produce the same result', () => {
    const state = based();

    const first = evaluate(config, state, reply(config, 0, 'basil'));
    const second = evaluate(config, state, reply(config, 0, 'basil'));

    assert.deepEqual(first, second);
  });
});

describe('parseConfig', () => {
  const valid = structuredClone(REFERENCE_CONFIG);

  it('accepts the reference definition, with no answer on any question', () => {
    const result = parseConfig(valid);

    assert.equal(result.ok, true);
    assert.equal(result.value.customer, 'Maya, table 3');
    assert.equal(result.value.ticketIndex, 0);
    assert.deepEqual(result.value.base, ['sauce', 'mozzarella']);
    assert.equal(result.value.questions.length, 4);
    assert.deepEqual(result.value.questions[0].options, [
      'mushroom',
      'basil',
      'olive',
      'chilli',
    ]);
    assert.ok(!('answer' in result.value.questions[0]), 'the client is never sent an answer');
  });

  const withQuestion = (question) => ({
    ...valid,
    questions: [question, ...valid.questions.slice(1)],
  });

  const rejections = [
    ['a non-object body', 'not a config'],
    ['the wrong version', { ...valid, version: 2 }],
    ['a missing customer', { ...valid, customer: '' }],
    ['a missing ticketIndex', { ...valid, ticketIndex: undefined }],
    ['a negative ticketIndex', { ...valid, ticketIndex: -1 }],
    ['a non-integer ticketIndex', { ...valid, ticketIndex: 1.5 }],
    ['an empty pantry', { ...valid, pantry: [] }],
    ['a base that does not start with sauce', { ...valid, base: ['mozzarella', 'sauce'] }],
    ['a base with no cheese', { ...valid, base: ['sauce'] }],
    ['a base made of toppings', { ...valid, base: ['sauce', 'olive'] }],
    ['no questions at all', { ...valid, questions: [] }],
    [
      'a question with three options',
      withQuestion({ ...valid.questions[0], options: ['mushroom', 'basil', 'olive'] }),
    ],
    [
      'a question with five options',
      withQuestion({
        ...valid.questions[0],
        options: ['mushroom', 'basil', 'olive', 'chilli', 'pineapple'],
      }),
    ],
    [
      'a question that repeats an option',
      withQuestion({
        ...valid.questions[0],
        options: ['mushroom', 'mushroom', 'olive', 'chilli'],
      }),
    ],
    [
      'a question offering something outside the pantry',
      withQuestion({
        ...valid.questions[0],
        options: ['mushroom', 'basil', 'olive', 'anchovy'],
      }),
    ],
    [
      'a question offering the cheese as a topping',
      withQuestion({
        ...valid.questions[0],
        options: ['mushroom', 'basil', 'olive', 'mozzarella'],
      }),
    ],
    [
      'two questions sharing an id',
      { ...valid, questions: [valid.questions[0], valid.questions[0]] },
    ],
  ];

  for (const [why, body] of rejections) {
    it(`rejects ${why} as an unexpected definition`, () => {
      const result = parseConfig(body);

      assert.equal(result.ok, false);
      assert.equal(result.failure.kind, 'unexpected-definition');
      assert.ok(result.failure.detail.length > 0, 'the failure explains itself');
    });
  }
});
