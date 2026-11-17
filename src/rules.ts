/**
 * rules.ts - the whole game, as two pure functions.
 *
 * No DOM, no clock, no randomness, no I/O. Given the same config, state and
 * action, evaluate always returns the same result.
 *
 * Nothing here tells the player whether an answer was right. A chosen topping
 * goes on the pizza and the game moves on; the reckoning happens once, in
 * verdictFor, when the pizza bakes.
 */

import {
  type AcceptEffect,
  type ChosenAnswer,
  type EvaluateResult,
  type GameAction,
  type GameConfig,
  type GameState,
  type IngredientId,
  type Mistake,
  type PlacedLayer,
  type QuestionId,
  type RejectReason,
  type Verdict,
  ingredientOf,
  labelOf,
  passMarkFor,
  POINTS_PER_CORRECT,
} from './models.js';

export function initialState(config: GameConfig): GameState {
  return {
    phase: config.base.length === 0 ? 'quiz' : 'base',
    layers: [],
    questionIndex: 0,
    answers: [],
    sequence: 0,
    verdict: null,
  };
}

export function evaluate(
  config: GameConfig,
  state: GameState,
  action: GameAction,
): EvaluateResult {
  if (state.phase === 'baked') {
    return reject(state, 'already-complete');
  }

  switch (action.type) {
    case 'place':
      return place(config, state, action.ingredient);
    case 'answer':
      return answer(config, state, action.question, action.option);
    case 'bake':
      return bake(config, state);
  }
}

/* ------------------------------------------------------------------ */
/* place - laying the base by hand                                     */
/* ------------------------------------------------------------------ */

function place(
  config: GameConfig,
  state: GameState,
  id: IngredientId,
): EvaluateResult {
  if (state.phase !== 'base') {
    return reject(state, 'base-already-laid');
  }

  if (ingredientOf(config, id) === undefined) {
    return reject(state, 'unknown-ingredient');
  }

  const expected = config.base[state.layers.length];
  if (expected === undefined) {
    return reject(state, 'base-already-laid');
  }

  if (id !== expected) {
    return reject(
      state,
      ingredientOf(config, expected)?.kind === 'cheese'
        ? 'cheese-must-follow-sauce'
        : 'sauce-must-be-first',
    );
  }

  const layers = appendLayer(state.layers, id, 'base');
  const baseComplete = layers.length === config.base.length;

  const next: GameState = {
    ...state,
    phase: baseComplete ? 'quiz' : 'base',
    layers,
    sequence: state.sequence + 1,
  };

  const remaining = config.base[layers.length];
  const message = baseComplete
    ? `${labelOf(config, id)} on. The base is ready - here comes the first question.`
    : `${labelOf(config, id)} on. Now the ${remaining === undefined ? 'next layer' : labelOf(config, remaining).toLowerCase()}.`;

  return { status: 'accepted', state: next, effect: 'base-laid', message };
}

/* ------------------------------------------------------------------ */
/* answer - the quiz                                                   */
/* ------------------------------------------------------------------ */

function answer(
  config: GameConfig,
  state: GameState,
  question: QuestionId,
  option: IngredientId,
): EvaluateResult {
  if (state.phase !== 'quiz') {
    return reject(state, 'quiz-not-started');
  }

  const asked = config.questions[state.questionIndex];
  if (asked === undefined) {
    return reject(state, 'already-complete');
  }

  // Guards against a click landing on a question that has already moved on.
  if (asked.id !== question) {
    return reject(state, 'stale-question');
  }

  if (!asked.options.includes(option)) {
    return reject(state, 'not-an-option');
  }

  const chosen: ChosenAnswer = { question: asked.id, chosen: option };
  const answers = [...state.answers, chosen];
  const layers = appendLayer(state.layers, option, 'answer');
  const allAnswered = answers.length === config.questions.length;

  const next: GameState = {
    phase: allAnswered ? 'ready' : 'quiz',
    layers,
    questionIndex: answers.length,
    answers,
    sequence: state.sequence + 1,
    verdict: null,
  };

  const effect: AcceptEffect = allAnswered ? 'ready' : 'answered';
  const message = allAnswered
    ? `${labelOf(config, option)} goes on. That is the whole order - send it to the oven when you are ready.`
    : `${labelOf(config, option)} goes on. Question ${answers.length + 1} of ${config.questions.length}.`;

  return { status: 'accepted', state: next, effect, message };
}

/* ------------------------------------------------------------------ */
/* bake - sending it in early                                          */
/* ------------------------------------------------------------------ */

/**
 * The oven only accepts a finished order. The view disables the button to
 * match, but this is the rule that actually holds the line.
 */
function bake(config: GameConfig, state: GameState): EvaluateResult {
  if (state.layers.length === 0) {
    return reject(state, 'nothing-to-bake');
  }

  if (state.answers.length < config.questions.length) {
    return reject(state, 'order-not-finished');
  }

  const next: GameState = {
    ...state,
    phase: 'baked',
    sequence: state.sequence + 1,
    verdict: verdictFor(config, state.answers),
  };

  return {
    status: 'accepted',
    state: next,
    effect: 'baked',
    message: 'Into the oven it goes.',
  };
}

/* ------------------------------------------------------------------ */
/* verdict - the only place correctness is decided                     */
/* ------------------------------------------------------------------ */

function verdictFor(
  config: GameConfig,
  answers: readonly ChosenAnswer[],
): Verdict {
  const mistakes: Mistake[] = [];

  for (const given of answers) {
    const question = config.questions.find((candidate) => candidate.id === given.question);
    if (question === undefined || question.answer === given.chosen) continue;
    mistakes.push({
      question: question.id,
      prompt: question.prompt,
      chosen: given.chosen,
      wanted: question.answer,
    });
  }

  const total = config.questions.length;
  const correctCount = answers.length - mistakes.length;

  // Five points a question, nothing for a wrong one. Full marks or nothing.
  const score = correctCount * POINTS_PER_CORRECT;
  const passMark = passMarkFor(config);
  const passed = score === passMark;

  return {
    passed,
    correctCount,
    total,
    score,
    passMark,
    mistakes,
    headline: headlineFor(config.customer, passed, score, passMark),
  };
}

function headlineFor(
  customer: string,
  passed: boolean,
  score: number,
  passMark: number,
): string {
  if (passed) {
    return `${score} out of ${passMark}. ${customer} says you listened to every single word.`;
  }

  return score === 0
    ? `${score} out of ${passMark}. ${customer} does not recognise this pizza at all.`
    : `${score} out of ${passMark}. ${customer} needed all ${passMark} for this to leave the kitchen.`;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function appendLayer(
  layers: readonly PlacedLayer[],
  ingredient: IngredientId,
  source: PlacedLayer['source'],
): readonly PlacedLayer[] {
  return [...layers, { ingredient, position: layers.length, source }];
}

/** A rejected action hands back the exact state object it was given. */
function reject(state: GameState, reason: RejectReason): EvaluateResult {
  return {
    status: 'rejected',
    state,
    reason,
    message: REJECTION_MESSAGES[reason],
  };
}

export const REJECTION_MESSAGES: Record<RejectReason, string> = {
  'unknown-ingredient': 'That is not in the pantry.',
  'sauce-must-be-first': 'The sauce has to go down before anything else.',
  'cheese-must-follow-sauce': 'The cheese goes on next, before any question.',
  'base-already-laid': 'The base is done. Listen to the customer now.',
  'quiz-not-started': 'Finish the base before answering anything.',
  'stale-question': 'The customer has moved on to the next question.',
  'not-an-option': 'That was not one of the four.',
  'nothing-to-bake': 'There is nothing on the base yet.',
  'order-not-finished': 'The customer has not finished ordering yet.',
  'already-complete': 'This pizza is baked. Start a new order to make another.',
};
