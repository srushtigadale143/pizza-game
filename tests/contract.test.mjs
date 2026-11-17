/**
 * contract.test.mjs - fixtures P01-P14 for the Pizza Maker quiz route.
 *
 * Each fixture names a before-state, an action and the promised after-state.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkInvariants, totalLayers } from '../dist/models.js';
import { evaluate, initialState } from '../dist/rules.js';
import { parseConfig } from '../dist/api.js';
import {
  BAKE,
  LAY_BASE,
  REFERENCE_CONFIG,
  RIGHT_ANSWERS,
  deepFreeze,
  place,
  reply,
  run,
} from './fixtures.mjs';

const config = deepFreeze(structuredClone(REFERENCE_CONFIG));

const fresh = () => initialState(config);
const based = () => run(evaluate, config, fresh(), LAY_BASE).state;

function assertSound(state) {
  assert.deepEqual(checkInvariants(config, state), [], 'invariants must hold');
}

/** Answers every question correctly. */
const allRight = () => RIGHT_ANSWERS.map((option, index) => reply(config, index, option));

describe('P01-P02 start', () => {
  it('P01 initialState is an empty base, before any question', () => {
    const state = fresh();

    assert.equal(state.phase, 'base');
    assert.deepEqual(state.layers, []);
    assert.equal(state.questionIndex, 0);
    assert.deepEqual(state.answers, []);
    assert.equal(state.sequence, 0);
    assert.equal(state.verdict, null);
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

  it('P10 a wrong answer is accepted exactly like a right one', () => {
    const right = evaluate(config, based(), reply(config, 0, 'mushroom'));
    const wrong = evaluate(config, based(), reply(config, 0, 'basil'));

    assert.equal(wrong.status, 'accepted');
    assert.equal(wrong.effect, right.effect, 'the effect must not give the game away');
    assert.equal(wrong.state.questionIndex, right.state.questionIndex);
    assert.equal(wrong.state.layers.length, right.state.layers.length);
    assert.equal(wrong.state.verdict, null, 'no verdict until the bake');
  });

  it('P11 nothing in a mid-quiz state records whether an answer was right', () => {
    const state = run(evaluate, config, based(), [
      reply(config, 0, 'basil'),
      reply(config, 1, 'olive'),
    ]).state;

    const serialised = JSON.stringify(state);
    assert.equal(state.verdict, null);
    assert.ok(!serialised.includes('correct'), 'state must not carry correctness');
    assert.ok(!serialised.includes('score'), 'state must not carry a running score');
    assert.ok(!serialised.includes('wanted'), 'state must not carry the answer');
    assert.deepEqual(state.answers, [
      { question: 'q1', chosen: 'basil' },
      { question: 'q2', chosen: 'olive' },
    ]);
  });

  it('P11b a fully answered order still scores nothing before the oven', () => {
    const ready = run(evaluate, config, based(), allRight()).state;

    assert.equal(ready.phase, 'ready');
    assert.equal(ready.verdict, null);
    assert.ok(!JSON.stringify(ready).includes('score'));
  });
});

describe('P12-P14 completion', () => {
  it('P12 the last answer hands over to the oven without baking', () => {
    const { result } = run(evaluate, config, based(), allRight());

    assert.equal(result.status, 'accepted');
    assert.equal(result.effect, 'ready');
    assert.equal(result.state.phase, 'ready');
    assert.equal(result.state.layers.length, 6);
    assert.equal(result.state.verdict, null, 'nothing is scored until the oven');
    assertSound(result.state);
  });

  it('P12b baking a complete order scores full marks and passes', () => {
    const { result } = run(evaluate, config, based(), [...allRight(), BAKE]);

    assert.equal(result.effect, 'baked');
    assert.equal(result.state.phase, 'baked');
    assert.equal(result.state.verdict.passed, true);
    assert.equal(result.state.verdict.score, 20);
    assert.equal(result.state.verdict.passMark, 20);
    assert.equal(result.state.verdict.correctCount, 4);
    assert.deepEqual(result.state.verdict.mistakes, []);
    assertSound(result.state);
  });

  it('P13 one wrong answer scores 15 and fails', () => {
    const { result } = run(evaluate, config, based(), [
      reply(config, 0, 'mushroom'),
      reply(config, 1, 'olive'),
      reply(config, 2, 'basil'),
      reply(config, 3, 'chilli'),
      BAKE,
    ]);

    assert.equal(result.state.phase, 'baked');
    assert.equal(result.state.verdict.passed, false);
    assert.equal(result.state.verdict.score, 15);
    assert.equal(result.state.verdict.correctCount, 3);
    assert.deepEqual(result.state.verdict.mistakes, [
      {
        question: 'q4',
        prompt: 'The tropical one that starts arguments.',
        chosen: 'chilli',
        wanted: 'pineapple',
      },
    ]);
  });

  it('P13b five points a question, and only 20 passes', () => {
    const expected = [
      [0, 20, true],
      [1, 15, false],
      [2, 10, false],
      [3, 5, false],
      [4, 0, false],
    ];

    for (const [wrongCount, score, passes] of expected) {
      const actions = RIGHT_ANSWERS.map((option, index) => {
        if (index >= wrongCount) return reply(config, index, option);
        const decoy = config.questions[index].options.find((o) => o !== option);
        return reply(config, index, decoy);
      });

      const { result } = run(evaluate, config, based(), [...actions, BAKE]);

      assert.equal(result.state.verdict.score, score, `${wrongCount} wrong`);
      assert.equal(result.state.verdict.passed, passes, `${wrongCount} wrong`);
      assert.equal(result.state.verdict.correctCount * 5, score);
    }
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
    assert.equal(accepted.state.verdict.score, 20);
  });

  it('P14b every action after the bake preserves the completed state', () => {
    const baked = run(evaluate, config, based(), [...allRight(), BAKE]).state;

    for (const action of [place('sauce'), reply(config, 0, 'mushroom'), BAKE]) {
      const result = evaluate(config, baked, action);
      assert.equal(result.status, 'rejected');
      assert.equal(result.reason, 'already-complete');
      assert.equal(result.state, baked);
    }
  });

  it('P14c the oven is the only way to finish: answers alone never score', () => {
    const ready = run(evaluate, config, based(), allRight()).state;

    assert.equal(ready.phase, 'ready');
    assert.equal(ready.verdict, null);

    const stray = evaluate(config, ready, reply(config, 0, 'mushroom'));
    assert.equal(stray.status, 'rejected');
    assert.equal(stray.reason, 'quiz-not-started');
    assert.equal(stray.state, ready);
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

  it('accepts the reference definition', () => {
    const result = parseConfig(valid);

    assert.equal(result.ok, true);
    assert.equal(result.value.customer, 'Maya, table 3');
    assert.deepEqual(result.value.base, ['sauce', 'mozzarella']);
    assert.equal(result.value.questions.length, 4);
    assert.deepEqual(result.value.questions[0].options, [
      'mushroom',
      'basil',
      'olive',
      'chilli',
    ]);
    assert.equal(result.value.questions[0].answer, 'mushroom');
  });

  const withQuestion = (question) => ({
    ...valid,
    questions: [question, ...valid.questions.slice(1)],
  });

  const rejections = [
    ['a non-object body', 'not a config'],
    ['the wrong version', { ...valid, version: 2 }],
    ['a missing customer', { ...valid, customer: '' }],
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
      'a question whose answer is not one of its options',
      withQuestion({ ...valid.questions[0], answer: 'pineapple' }),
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
