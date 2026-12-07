/**
 * fixtures.mjs - deterministic inputs shared by the test files.
 *
 * Expected values are written out by hand in the tests, never computed with
 * the same code under test. The config here carries no answers at all - the
 * server is the only place that ever knows one - so "RIGHT_ANSWERS" is just a
 * plausible sequence the tests use to drive a run to completion; the actual
 * verdicts used in bake tests are also written out by hand, standing in for
 * whatever the server would have replied.
 */

export const PANTRY = [
  { id: 'sauce', label: 'Tomato sauce', kind: 'sauce', colour: '#c1341f' },
  { id: 'mozzarella', label: 'Mozzarella', kind: 'cheese', colour: '#f6e3b4' },
  { id: 'pepperoni', label: 'Pepperoni', kind: 'topping', colour: '#b63a2e' },
  { id: 'mushroom', label: 'Mushroom', kind: 'topping', colour: '#cbb094' },
  { id: 'olive', label: 'Black olive', kind: 'topping', colour: '#3b3a42' },
  { id: 'basil', label: 'Basil', kind: 'topping', colour: '#4e8c3f' },
  { id: 'pineapple', label: 'Pineapple', kind: 'topping', colour: '#f0a500' },
  { id: 'chilli', label: 'Chilli', kind: 'topping', colour: '#d6422b' },
];

/**
 * P-fixture reference config.
 *   base   sauce, then mozzarella
 *   quiz   four questions, no answers shipped to the client
 */
export const REFERENCE_CONFIG = Object.freeze({
  version: 1,
  pizzeria: 'Forno Piccolo',
  customer: 'Maya, table 3',
  note: 'I will describe them.',
  base: ['sauce', 'mozzarella'],
  pantry: PANTRY,
  ticketIndex: 0,
  questions: [
    {
      id: 'q1',
      prompt: 'The one that grows in the dark.',
      options: ['mushroom', 'basil', 'olive', 'chilli'],
    },
    {
      id: 'q2',
      prompt: 'The black rings from the brine jar.',
      options: ['olive', 'pepperoni', 'chilli', 'pineapple'],
    },
    {
      id: 'q3',
      prompt: 'The leaf you would put in pesto.',
      options: ['basil', 'mushroom', 'olive', 'pineapple'],
    },
    {
      id: 'q4',
      prompt: 'The tropical one that starts arguments.',
      options: ['pineapple', 'chilli', 'basil', 'pepperoni'],
    },
  ],
});

/** A plausible answer sequence, used to drive the reference ticket to a bake. */
export const RIGHT_ANSWERS = ['mushroom', 'olive', 'basil', 'pineapple'];

/** A two-question ticket used by the learner regression. */
export const SHORT_CONFIG = Object.freeze({
  version: 1,
  pizzeria: 'Forno Piccolo',
  customer: 'Theo, table 7',
  note: 'Make it hot.',
  base: ['sauce', 'mozzarella'],
  pantry: PANTRY,
  ticketIndex: 1,
  questions: [
    {
      id: 'h1',
      prompt: 'The paprika sausage, sliced.',
      options: ['pepperoni', 'mushroom', 'olive', 'basil'],
    },
    {
      id: 'h2',
      prompt: 'The small red one that burns.',
      options: ['chilli', 'olive', 'basil', 'mushroom'],
    },
  ],
});

export const place = (ingredient) => ({ type: 'place', ingredient });
export const answer = (question, option) => ({ type: 'answer', question, option });
export const requestHintAction = (question) => ({ type: 'request-hint', question });
export const hintResolvedAction = (question, ingredient) => ({
  type: 'hint-resolved',
  question,
  ingredient,
});
export const BAKE = { type: 'bake' };
export const verdictReceivedAction = (verdict) => ({ type: 'verdict-received', verdict });
export const BAKE_FAILED = { type: 'bake-failed' };

/** The two base placements every run starts with. */
export const LAY_BASE = [place('sauce'), place('mozzarella')];

/** Answers the nth question (0-based) of a config with the given option. */
export function reply(config, index, option) {
  return answer(config.questions[index].id, option);
}

/** Opens a hint request on the nth question (0-based) of a config. */
export function askHint(config, index) {
  return requestHintAction(config.questions[index].id);
}

/** The server's reply to the hint request on the nth question (0-based). */
export function resolveHint(config, index, ingredient) {
  return hintResolvedAction(config.questions[index].id, ingredient);
}

/** A verdict as the server would send it back, written out by hand. */
export function sampleVerdict(overrides = {}) {
  return {
    passed: true,
    correctCount: 4,
    total: 4,
    score: 20,
    passMark: 20,
    mistakes: [],
    headline: '20 out of 20. Full marks.',
    ...overrides,
  };
}

/** Applies a sequence of actions, returning the final state and last result. */
export function run(evaluate, config, state, actions) {
  let current = state;
  let last = null;
  for (const action of actions) {
    last = evaluate(config, current, action);
    current = last.state;
  }
  return { state: current, result: last };
}

/** Recursively freezes a value so an accidental mutation throws in strict mode. */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze(value[key]);
  }
  return value;
}
