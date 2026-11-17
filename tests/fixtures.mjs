/**
 * fixtures.mjs - deterministic inputs shared by the test files.
 *
 * Expected values are written out by hand in the tests, never computed with
 * the same code under test.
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
 *   base      sauce, then mozzarella
 *   answers   mushroom, olive, basil, pineapple
 */
export const REFERENCE_CONFIG = Object.freeze({
  version: 1,
  pizzeria: 'Forno Piccolo',
  customer: 'Maya, table 3',
  note: 'I will describe them.',
  base: ['sauce', 'mozzarella'],
  pantry: PANTRY,
  questions: [
    {
      id: 'q1',
      prompt: 'The one that grows in the dark.',
      options: ['mushroom', 'basil', 'olive', 'chilli'],
      answer: 'mushroom',
    },
    {
      id: 'q2',
      prompt: 'The black rings from the brine jar.',
      options: ['olive', 'pepperoni', 'chilli', 'pineapple'],
      answer: 'olive',
    },
    {
      id: 'q3',
      prompt: 'The leaf you would put in pesto.',
      options: ['basil', 'mushroom', 'olive', 'pineapple'],
      answer: 'basil',
    },
    {
      id: 'q4',
      prompt: 'The tropical one that starts arguments.',
      options: ['pineapple', 'chilli', 'basil', 'pepperoni'],
      answer: 'pineapple',
    },
  ],
});

/** Every correct answer for the reference ticket, in order. */
export const RIGHT_ANSWERS = ['mushroom', 'olive', 'basil', 'pineapple'];

/** A two-question ticket used by the learner regression. */
export const SHORT_CONFIG = Object.freeze({
  version: 1,
  pizzeria: 'Forno Piccolo',
  customer: 'Theo, table 7',
  note: 'Make it hot.',
  base: ['sauce', 'mozzarella'],
  pantry: PANTRY,
  questions: [
    {
      id: 'h1',
      prompt: 'The paprika sausage, sliced.',
      options: ['pepperoni', 'mushroom', 'olive', 'basil'],
      answer: 'pepperoni',
    },
    {
      id: 'h2',
      prompt: 'The small red one that burns.',
      options: ['chilli', 'olive', 'basil', 'mushroom'],
      answer: 'chilli',
    },
  ],
});

export const place = (ingredient) => ({ type: 'place', ingredient });
export const answer = (question, option) => ({ type: 'answer', question, option });
export const BAKE = { type: 'bake' };

/** The two base placements every run starts with. */
export const LAY_BASE = [place('sauce'), place('mozzarella')];

/** Answers the nth question (0-based) of a config with the given option. */
export function reply(config, index, option) {
  return answer(config.questions[index].id, option);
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
