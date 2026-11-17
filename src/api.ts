/**
 * api.ts - the game-data boundary.
 *
 * Every way this can fail is named, so the view can say something true about
 * what went wrong instead of showing a blank screen.
 */

import {
  asIngredientId,
  asQuestionId,
  type GameConfig,
  type Ingredient,
  type IngredientId,
  type IngredientKind,
  type Question,
} from './models.js';

export type FailureKind =
  /** The request never produced a response. */
  | 'network'
  /** A response arrived with a non-2xx status. */
  | 'http'
  /** The body was not JSON. */
  | 'malformed-json'
  /** The body was JSON, but not a game configuration we understand. */
  | 'unexpected-definition';

export interface ApiFailure {
  readonly kind: FailureKind;
  readonly message: string;
  readonly status?: number;
  readonly detail?: string;
}

export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: ApiFailure };

/** How many options every question must offer. */
export const OPTIONS_PER_QUESTION = 4;

/** Same-origin only. A relative path keeps the browser's host. */
export async function requestConfig(
  endpoint: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<GameConfig>> {
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      headers: { accept: 'application/json' },
    });
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: 'network',
        message: 'Could not reach the kitchen service.',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      failure: {
        kind: 'http',
        message: `The kitchen service answered with ${response.status}.`,
        status: response.status,
      },
    };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: 'malformed-json',
        message: 'The kitchen service sent something that is not JSON.',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }

  return parseConfig(body);
}

/**
 * Validates an unknown body into a GameConfig. This is the only place a raw
 * string becomes a branded id.
 */
export function parseConfig(body: unknown): ApiResult<GameConfig> {
  if (!isRecord(body)) {
    return bad('the body is not an object');
  }

  if (body['version'] !== 1) {
    return bad(`unsupported version ${JSON.stringify(body['version'])}`);
  }

  const pizzeria = nonEmptyString(body['pizzeria']);
  if (pizzeria === null) return bad('pizzeria must be a non-empty string');

  const customer = nonEmptyString(body['customer']);
  if (customer === null) return bad('customer must be a non-empty string');

  const note = body['note'];
  if (typeof note !== 'string') return bad('note must be a string');

  const pantry = parsePantry(body['pantry']);
  if (typeof pantry === 'string') return bad(pantry);

  const base = parseBase(body['base'], pantry);
  if (typeof base === 'string') return bad(base);

  const questions = parseQuestions(body['questions'], pantry);
  if (typeof questions === 'string') return bad(questions);

  return {
    ok: true,
    value: { version: 1, pizzeria, customer, note, base, pantry, questions },
  };
}

/* ------------------------------------------------------------------ */
/* pantry                                                              */
/* ------------------------------------------------------------------ */

function parsePantry(entry: unknown): readonly Ingredient[] | string {
  if (!Array.isArray(entry) || entry.length === 0) {
    return 'pantry must be a non-empty array';
  }

  const pantry: Ingredient[] = [];
  for (const raw of entry) {
    const ingredient = parseIngredient(raw);
    if (ingredient === null) {
      return `malformed pantry entry ${JSON.stringify(raw)}`;
    }
    if (pantry.some((existing) => existing.id === ingredient.id)) {
      return `duplicate pantry id "${ingredient.id}"`;
    }
    pantry.push(ingredient);
  }

  if (!pantry.some((ingredient) => ingredient.kind === 'topping')) {
    return 'the pantry has no toppings';
  }

  return pantry;
}

function parseIngredient(entry: unknown): Ingredient | null {
  if (!isRecord(entry)) return null;

  const id = nonEmptyString(entry['id']);
  const label = nonEmptyString(entry['label']);
  const kind = entry['kind'];
  const colour = entry['colour'];

  if (id === null || label === null) return null;
  if (!isIngredientKind(kind)) return null;
  if (typeof colour !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(colour)) return null;

  return { id: asIngredientId(id), label, kind, colour };
}

/* ------------------------------------------------------------------ */
/* base                                                                */
/* ------------------------------------------------------------------ */

function parseBase(
  entry: unknown,
  pantry: readonly Ingredient[],
): readonly IngredientId[] | string {
  if (!Array.isArray(entry) || entry.length === 0) {
    return 'base must be a non-empty array';
  }

  const base: IngredientId[] = [];
  for (const raw of entry) {
    if (typeof raw !== 'string') return 'base must contain strings';
    const match = pantry.find((ingredient) => ingredient.id === raw);
    if (match === undefined) return `base mentions "${raw}", which is not in the pantry`;
    if (base.includes(match.id)) return `base repeats "${raw}"`;
    if (match.kind === 'topping') return `base ingredient "${raw}" is a topping`;
    base.push(match.id);
  }

  // The stack has to make sense: sauce, then cheese, before any question.
  const kinds = base.map((id) => pantry.find((i) => i.id === id)?.kind);
  if (kinds[0] !== 'sauce') return 'the base must start with a sauce';
  if (!kinds.includes('cheese')) return 'the base must include a cheese';

  return base;
}

/* ------------------------------------------------------------------ */
/* questions                                                           */
/* ------------------------------------------------------------------ */

function parseQuestions(
  entry: unknown,
  pantry: readonly Ingredient[],
): readonly Question[] | string {
  if (!Array.isArray(entry) || entry.length === 0) {
    return 'questions must be a non-empty array';
  }

  const questions: Question[] = [];
  for (const raw of entry) {
    const question = parseQuestion(raw, pantry);
    if (typeof question === 'string') return question;
    if (questions.some((existing) => existing.id === question.id)) {
      return `duplicate question id "${question.id}"`;
    }
    questions.push(question);
  }

  return questions;
}

function parseQuestion(
  entry: unknown,
  pantry: readonly Ingredient[],
): Question | string {
  if (!isRecord(entry)) return 'each question must be an object';

  const id = nonEmptyString(entry['id']);
  if (id === null) return 'question.id must be a non-empty string';

  const prompt = nonEmptyString(entry['prompt']);
  if (prompt === null) return `question "${id}" has no prompt`;

  const rawOptions = entry['options'];
  if (!Array.isArray(rawOptions) || rawOptions.length !== OPTIONS_PER_QUESTION) {
    return `question "${id}" must offer exactly ${OPTIONS_PER_QUESTION} options`;
  }

  const options: IngredientId[] = [];
  for (const raw of rawOptions) {
    if (typeof raw !== 'string') return `question "${id}" has a non-string option`;
    const match = pantry.find((ingredient) => ingredient.id === raw);
    if (match === undefined) {
      return `question "${id}" offers "${raw}", which is not in the pantry`;
    }
    if (match.kind !== 'topping') {
      return `question "${id}" offers "${raw}", which is not a topping`;
    }
    if (options.includes(match.id)) {
      return `question "${id}" repeats the option "${raw}"`;
    }
    options.push(match.id);
  }

  const answer = nonEmptyString(entry['answer']);
  if (answer === null) return `question "${id}" has no answer`;

  const chosen = options.find((option) => option === answer);
  if (chosen === undefined) {
    return `question "${id}" answers "${answer}", which is not one of its options`;
  }

  return { id: asQuestionId(id), prompt, options, answer: chosen };
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIngredientKind(value: unknown): value is IngredientKind {
  return value === 'sauce' || value === 'cheese' || value === 'topping';
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function bad(detail: string): ApiResult<never> {
  return {
    ok: false,
    failure: {
      kind: 'unexpected-definition',
      message: 'The kitchen sent a ticket this game does not understand.',
      detail,
    },
  };
}
