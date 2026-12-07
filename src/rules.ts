/**
 * rules.ts - the whole game, as one pure function.
 *
 * No DOM, no clock, no randomness, no I/O. Given the same config, state and
 * action, evaluate always returns the same result.
 *
 * Nothing here tells the player whether an answer was right, and nothing here
 * knows a single answer: the server is the only place that does. A hint or a
 * bake is a two-step conversation - a synchronous request, validated and
 * recorded here, and a later action that applies whatever the server (or a
 * deterministic fallback, if it failed) replied with. app.ts owns the network
 * call in between; this file only ever sees the two ends of it.
 */

import {
  type AcceptEffect,
  type ChosenAnswer,
  type EvaluateResult,
  type GameAction,
  type GameConfig,
  type GameState,
  type IngredientId,
  type PlacedLayer,
  type QuestionId,
  type RejectReason,
  type Verdict,
  ingredientOf,
  labelOf,
} from './models.js';

export function initialState(config: GameConfig): GameState {
  return {
    phase: config.base.length === 0 ? 'quiz' : 'base',
    layers: [],
    questionIndex: 0,
    answers: [],
    sequence: 0,
    verdict: null,
    hint: null,
    hintPending: null,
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

  // While the oven call is in flight, only its own resolution may move
  // things on: nothing can be placed, answered or hinted on top of it.
  if (
    state.phase === 'baking' &&
    action.type !== 'verdict-received' &&
    action.type !== 'bake-failed'
  ) {
    return reject(state, 'oven-busy');
  }

  switch (action.type) {
    case 'place':
      return place(config, state, action.ingredient);
    case 'answer':
      return answer(config, state, action.question, action.option);
    case 'request-hint':
      return requestHint(config, state, action.question);
    case 'hint-resolved':
      return hintResolved(config, state, action.question, action.ingredient);
    case 'bake':
      return bake(config, state);
    case 'verdict-received':
      return verdictReceived(state, action.verdict);
    case 'bake-failed':
      return bakeFailed(state);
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
    ...state,
    phase: allAnswered ? 'ready' : 'quiz',
    layers,
    questionIndex: answers.length,
    answers,
    sequence: state.sequence + 1,
  };

  const effect: AcceptEffect = allAnswered ? 'ready' : 'answered';
  const message = allAnswered
    ? `${labelOf(config, option)} goes on. That is the whole order - send it to the oven when you are ready.`
    : `${labelOf(config, option)} goes on. Question ${answers.length + 1} of ${config.questions.length}.`;

  return { status: 'accepted', state: next, effect, message };
}

/* ------------------------------------------------------------------ */
/* hint - a round trip to the server, spent at most once a run         */
/* ------------------------------------------------------------------ */

/**
 * Opens a hint request for the question on the table. Does not reveal
 * anything by itself: it only marks one request in flight, so app.ts knows
 * to go ask the server, and a second click cannot start a second one.
 */
function requestHint(
  config: GameConfig,
  state: GameState,
  question: QuestionId,
): EvaluateResult {
  if (state.phase !== 'quiz') {
    return reject(state, 'quiz-not-started');
  }

  if (state.hint !== null) {
    return reject(state, 'hint-already-used');
  }

  if (state.hintPending !== null) {
    return reject(state, 'hint-already-pending');
  }

  const asked = config.questions[state.questionIndex];
  if (asked === undefined || asked.id !== question) {
    return reject(state, 'stale-question');
  }

  const next: GameState = {
    ...state,
    hintPending: asked.id,
    sequence: state.sequence + 1,
  };

  return {
    status: 'accepted',
    state: next,
    effect: 'hint-requested',
    message: 'Asking the kitchen for a hint…',
  };
}

/**
 * Applies the server's reply to the one hint request in flight. A response
 * that names something other than one of that question's four options is
 * not a hint at all: it is treated exactly like a failed request, and
 * nothing is spent, so the player can simply ask again.
 */
function hintResolved(
  config: GameConfig,
  state: GameState,
  question: QuestionId,
  ingredient: IngredientId | null,
): EvaluateResult {
  if (state.hintPending === null || state.hintPending !== question) {
    return reject(state, 'hint-not-pending');
  }

  const asked = config.questions.find((candidate) => candidate.id === question);
  const legal = ingredient !== null && asked !== undefined && asked.options.includes(ingredient);

  if (!legal) {
    const next: GameState = { ...state, hintPending: null, sequence: state.sequence + 1 };
    return {
      status: 'accepted',
      state: next,
      effect: 'hint-unavailable',
      message: 'No hint came through. Nothing was spent - ask again anytime.',
    };
  }

  const next: GameState = {
    ...state,
    hintPending: null,
    hint: { question, ingredient },
    sequence: state.sequence + 1,
  };

  return {
    status: 'accepted',
    state: next,
    effect: 'hint-confirmed',
    message: `Hint confirmed: the customer means ${labelOf(config, ingredient)}.`,
  };
}

/* ------------------------------------------------------------------ */
/* bake - a round trip to the server, which does the actual scoring    */
/* ------------------------------------------------------------------ */

/**
 * The oven only accepts a finished order. The view disables the button to
 * match, but this is the rule that actually holds the line. Accepting it
 * does not score anything: it only sends the order, and waits.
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
    phase: 'baking',
    sequence: state.sequence + 1,
  };

  return {
    status: 'accepted',
    state: next,
    effect: 'baking',
    message: 'Into the oven it goes. Waiting to hear how it scored.',
  };
}

/** The server scored the order. */
function verdictReceived(state: GameState, verdict: Verdict): EvaluateResult {
  if (state.phase !== 'baking') {
    return reject(state, 'not-baking');
  }

  const next: GameState = {
    ...state,
    phase: 'baked',
    verdict,
    sequence: state.sequence + 1,
  };

  return { status: 'accepted', state: next, effect: 'baked', message: 'Out of the oven.' };
}

/**
 * The server could not be reached, or answered with a failure. The
 * deterministic fallback is to hand the order straight back: still complete,
 * still unscored, and bakeable again whenever the oven is back.
 */
function bakeFailed(state: GameState): EvaluateResult {
  if (state.phase !== 'baking') {
    return reject(state, 'not-baking');
  }

  const next: GameState = {
    ...state,
    phase: 'ready',
    sequence: state.sequence + 1,
  };

  return {
    status: 'accepted',
    state: next,
    effect: 'bake-retry',
    message: 'The oven did not answer. The order is still complete - try baking again.',
  };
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
  'hint-already-used': 'You already spent your one hint this shift.',
  'hint-already-pending': 'Still waiting on the last hint request.',
  'hint-not-pending': 'That hint was not asked for.',
  'nothing-to-bake': 'There is nothing on the base yet.',
  'order-not-finished': 'The customer has not finished ordering yet.',
  'oven-busy': 'The order is already in the oven. Wait for it.',
  'not-baking': 'Nothing is in the oven right now.',
  'already-complete': 'This pizza is baked. Start a new order to make another.',
};
