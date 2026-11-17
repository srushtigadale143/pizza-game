/**
 * models.ts - the typed vocabulary of the game.
 *
 * Nothing in this file knows about the DOM, the clock or the network.
 *
 * One rule shapes the whole model: the game state never records whether an
 * answer was right. Correctness lives in the config and is only computed when
 * the pizza bakes, so nothing can leak the result into the view early.
 */

/** Nominal brands so a raw string cannot be passed where a checked id belongs. */
declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

/** An ingredient id that has been checked against the loaded pantry. */
export type IngredientId = Brand<string, 'IngredientId'>;

/** A question id that has been checked against the loaded ticket. */
export type QuestionId = Brand<string, 'QuestionId'>;

/** Identifies a single run of the game, from start to restart. */
export type RunId = Brand<string, 'RunId'>;

export function asIngredientId(raw: string): IngredientId {
  return raw as IngredientId;
}

export function asQuestionId(raw: string): QuestionId {
  return raw as QuestionId;
}

export function asRunId(raw: string): RunId {
  return raw as RunId;
}

/** Where an ingredient is allowed to sit in the stack. */
export type IngredientKind = 'sauce' | 'cheese' | 'topping';

export interface Ingredient {
  readonly id: IngredientId;
  readonly label: string;
  readonly kind: IngredientKind;
  /** Fill used by the view. Kept in the config so the rules never pick colours. */
  readonly colour: string;
}

/**
 * One thing the customer wants, described rather than named. Exactly four
 * options; exactly one of them is what they actually meant.
 */
export interface Question {
  readonly id: QuestionId;
  readonly prompt: string;
  readonly options: readonly IngredientId[];
  readonly answer: IngredientId;
}

export interface GameConfig {
  readonly version: 1;
  readonly pizzeria: string;
  readonly customer: string;
  readonly note: string;
  /** Laid by hand before any question, in this order: sauce, then cheese. */
  readonly base: readonly IngredientId[];
  readonly pantry: readonly Ingredient[];
  readonly questions: readonly Question[];
}

/** Total layers on a finished pizza: the base, plus one per question. */
export function totalLayers(config: GameConfig): number {
  return config.base.length + config.questions.length;
}

export function ingredientOf(
  config: GameConfig,
  id: IngredientId,
): Ingredient | undefined {
  return config.pantry.find((ingredient) => ingredient.id === id);
}

export function labelOf(config: GameConfig, id: IngredientId): string {
  return ingredientOf(config, id)?.label ?? id;
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

/** base: laying sauce and cheese. quiz: answering. ready: waiting for the oven. */
export type Phase = 'base' | 'quiz' | 'ready' | 'baked';

/** What one correct answer is worth. */
export const POINTS_PER_CORRECT = 5;

/** The score needed to pass: every question right, and nothing less. */
export function passMarkFor(config: GameConfig): number {
  return config.questions.length * POINTS_PER_CORRECT;
}

export interface PlacedLayer {
  readonly ingredient: IngredientId;
  /** 0-based order of placement, used by the view to stack layers. */
  readonly position: number;
  readonly source: 'base' | 'answer';
}

/**
 * What the player picked. Deliberately does not say whether it was right.
 */
export interface ChosenAnswer {
  readonly question: QuestionId;
  readonly chosen: IngredientId;
}

export interface Mistake {
  readonly question: QuestionId;
  readonly prompt: string;
  readonly chosen: IngredientId;
  readonly wanted: IngredientId;
}

export interface Verdict {
  /** True only when the score reaches the pass mark: every question right. */
  readonly passed: boolean;
  readonly correctCount: number;
  readonly total: number;
  /** POINTS_PER_CORRECT for each right answer, nothing for a wrong one. */
  readonly score: number;
  readonly passMark: number;
  /** Empty when the pizza passed. */
  readonly mistakes: readonly Mistake[];
  readonly headline: string;
}

export interface GameState {
  readonly phase: Phase;
  readonly layers: readonly PlacedLayer[];
  /** The question now being asked. Equals questions.length once all are done. */
  readonly questionIndex: number;
  readonly answers: readonly ChosenAnswer[];
  /** Increments once per accepted action. Never moves on a rejection. */
  readonly sequence: number;
  /** Null until the pizza is baked. */
  readonly verdict: Verdict | null;
}

/** The question now on the table, or undefined outside the quiz. */
export function currentQuestion(
  config: GameConfig,
  state: GameState,
): Question | undefined {
  return state.phase === 'quiz' ? config.questions[state.questionIndex] : undefined;
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

export type GameAction =
  /** Lay a base ingredient by hand. Only legal during the base phase. */
  | { readonly type: 'place'; readonly ingredient: IngredientId }
  /** Answer the question on the table. The id guards against a stale click. */
  | {
      readonly type: 'answer';
      readonly question: QuestionId;
      readonly option: IngredientId;
    }
  /** Send it to the oven now, finished or not. */
  | { readonly type: 'bake' };

/* ------------------------------------------------------------------ */
/* Result envelope                                                     */
/* ------------------------------------------------------------------ */

export type RejectReason =
  | 'unknown-ingredient'
  | 'sauce-must-be-first'
  | 'cheese-must-follow-sauce'
  | 'base-already-laid'
  | 'quiz-not-started'
  | 'stale-question'
  | 'not-an-option'
  | 'nothing-to-bake'
  | 'order-not-finished'
  | 'already-complete';

/**
 * What an accepted action did. None of these say whether an answer was right:
 * that is the point of the game.
 */
export type AcceptEffect = 'base-laid' | 'answered' | 'ready' | 'baked';

/**
 * Every evaluation returns a state. A rejected action returns the state it was
 * given, unchanged and referentially identical.
 */
export type EvaluateResult =
  | {
      readonly status: 'accepted';
      readonly state: GameState;
      readonly effect: AcceptEffect;
      readonly message: string;
    }
  | {
      readonly status: 'rejected';
      readonly state: GameState;
      readonly reason: RejectReason;
      readonly message: string;
    };

/* ------------------------------------------------------------------ */
/* Invariants                                                          */
/* ------------------------------------------------------------------ */

/**
 * Properties that must hold for every state the rules ever return.
 * The tests assert this, and the app asserts it after every dispatch.
 */
export function checkInvariants(
  config: GameConfig,
  state: GameState,
): readonly string[] {
  const broken: string[] = [];
  const baseCount = config.base.length;
  const baseLayers = state.layers.filter((layer) => layer.source === 'base').length;
  const answerLayers = state.layers.filter((layer) => layer.source === 'answer').length;

  if (baseLayers + answerLayers !== state.layers.length) {
    broken.push('every layer is either a base ingredient or an answer');
  }
  if (answerLayers !== state.answers.length) {
    broken.push('one layer goes on per answer');
  }
  if (baseLayers > baseCount) {
    broken.push('the base cannot take more than it holds');
  }
  if (state.phase === 'base' && baseLayers >= baseCount) {
    broken.push('the base phase ends as soon as the base is complete');
  }
  if (state.phase !== 'base' && baseLayers < baseCount) {
    broken.push('the quiz cannot start before the base is laid');
  }
  if (state.phase === 'base' && state.answers.length > 0) {
    broken.push('nothing can be answered before the base is laid');
  }
  if (state.phase === 'ready' && state.answers.length !== config.questions.length) {
    broken.push('the oven only waits once every question is answered');
  }
  if (state.answers.length > config.questions.length) {
    broken.push('there cannot be more answers than questions');
  }
  if (state.questionIndex !== state.answers.length) {
    broken.push('the question on the table is the next unanswered one');
  }
  if (state.phase === 'quiz' && state.questionIndex >= config.questions.length) {
    broken.push('answering every question ends the quiz');
  }
  if (state.phase !== 'baked' && state.verdict !== null) {
    broken.push('only a baked pizza has a verdict');
  }
  if (state.phase === 'baked' && state.verdict === null) {
    broken.push('a baked pizza always has a verdict');
  }

  const positions = state.layers.map((layer) => layer.position);
  if (positions.some((position, index) => position !== index)) {
    broken.push('layer positions are contiguous from zero');
  }

  const questions = state.answers.map((answer) => answer.question);
  if (new Set(questions).size !== questions.length) {
    broken.push('a question may only be answered once');
  }

  return broken;
}
