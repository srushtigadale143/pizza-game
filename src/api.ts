/**
 * api.ts - the game-data boundary.
 *
 * Every way this can fail is named, so the view can say something true about
 * what went wrong instead of showing a blank screen.
 */

import {
  asIngredientId,
  asQuestionId,
  type ChosenAnswer,
  type GameConfig,
  type Ingredient,
  type IngredientId,
  type IngredientKind,
  type Mistake,
  type Question,
  type Verdict,
} from './models.js';

export type FailureKind =
  /** The request never produced a response. */
  | 'network'
  /** No response arrived before the client gave up waiting. */
  | 'timeout'
  /** A response arrived with a non-2xx status. */
  | 'http'
  /** The body was not JSON. */
  | 'malformed-json'
  /** The body was JSON, but not a shape we understand. */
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

/** How long to wait for the kitchen before giving up and falling back. */
const HINT_TIMEOUT_MS = 3000;
const BAKE_TIMEOUT_MS = 5000;

/**
 * Fetches with a hard timeout. A response that never arrives is reported as
 * its own failure kind, distinct from an immediate network or HTTP error.
 */
async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  input: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<ApiResult<Response>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(input, { ...init, signal: controller.signal });
    return { ok: true, value: response };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return {
        ok: false,
        failure: { kind: 'timeout', message: 'The kitchen took too long to answer.' },
      };
    }
    return {
      ok: false,
      failure: {
        kind: 'network',
        message: 'Could not reach the kitchen service.',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks the server for the answer to one question. The result may be a legal
 * option, an illegal one, or a failure: rules.ts is what decides whether a
 * legal-shaped response is actually trustworthy.
 */
export async function requestHint(
  endpoint: string,
  ticketIndex: number,
  questionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<IngredientId>> {
  const url = `${endpoint}?ticket=${encodeURIComponent(String(ticketIndex))}&question=${encodeURIComponent(questionId)}`;
  const fetched = await fetchWithTimeout(fetchImpl, url, { headers: { accept: 'application/json' } }, HINT_TIMEOUT_MS);
  if (!fetched.ok) return fetched;

  const response = fetched.value;
  if (!response.ok) {
    return {
      ok: false,
      failure: {
        kind: 'http',
        message: `The hint request answered with ${response.status}.`,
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
        message: 'The hint response was not JSON.',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }

  const ingredient = isRecord(body) ? nonEmptyString(body['ingredient']) : null;
  if (ingredient === null) {
    return bad('the hint response did not name an ingredient');
  }

  return { ok: true, value: asIngredientId(ingredient) };
}

/**
 * Submits every answer for scoring. The server is the only place that ever
 * sees whether an answer was right, so this is the only way to find out.
 */
export async function requestVerdict(
  endpoint: string,
  ticketIndex: number,
  answers: readonly ChosenAnswer[],
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<Verdict>> {
  const fetched = await fetchWithTimeout(
    fetchImpl,
    endpoint,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ticket: ticketIndex, answers }),
    },
    BAKE_TIMEOUT_MS,
  );
  if (!fetched.ok) return fetched;

  const response = fetched.value;
  if (!response.ok) {
    return {
      ok: false,
      failure: {
        kind: 'http',
        message: `The oven answered with ${response.status}.`,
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
        message: 'The oven response was not JSON.',
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }

  if (!isRecord(body)) return bad('the bake response is not an object');
  return parseVerdict(body['verdict']);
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

  const ticketIndex = body['ticketIndex'];
  if (typeof ticketIndex !== 'number' || !Number.isInteger(ticketIndex) || ticketIndex < 0) {
    return bad('ticketIndex must be a non-negative integer');
  }

  const pantry = parsePantry(body['pantry']);
  if (typeof pantry === 'string') return bad(pantry);

  const base = parseBase(body['base'], pantry);
  if (typeof base === 'string') return bad(base);

  const questions = parseQuestions(body['questions'], pantry);
  if (typeof questions === 'string') return bad(questions);

  return {
    ok: true,
    value: { version: 1, pizzeria, customer, note, base, pantry, questions, ticketIndex },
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

  return { id: asQuestionId(id), prompt, options };
}

/* ------------------------------------------------------------------ */
/* verdict                                                              */
/* ------------------------------------------------------------------ */

function parseVerdict(entry: unknown): ApiResult<Verdict> {
  if (!isRecord(entry)) return bad('the verdict is not an object');

  const passed = entry['passed'];
  if (typeof passed !== 'boolean') return bad('verdict.passed must be a boolean');

  const correctCount = entry['correctCount'];
  const total = entry['total'];
  const score = entry['score'];
  const passMark = entry['passMark'];
  if (
    typeof correctCount !== 'number' ||
    typeof total !== 'number' ||
    typeof score !== 'number' ||
    typeof passMark !== 'number'
  ) {
    return bad('verdict counts and scores must be numbers');
  }

  const headline = nonEmptyString(entry['headline']);
  if (headline === null) return bad('verdict.headline must be a non-empty string');

  const rawMistakes = entry['mistakes'];
  if (!Array.isArray(rawMistakes)) return bad('verdict.mistakes must be an array');

  const mistakes: Mistake[] = [];
  for (const raw of rawMistakes) {
    if (!isRecord(raw)) return bad('a mistake must be an object');
    const question = nonEmptyString(raw['question']);
    const prompt = nonEmptyString(raw['prompt']);
    const chosen = nonEmptyString(raw['chosen']);
    const wanted = nonEmptyString(raw['wanted']);
    if (question === null || prompt === null || chosen === null || wanted === null) {
      return bad('a mistake is missing a field');
    }
    mistakes.push({
      question: asQuestionId(question),
      prompt,
      chosen: asIngredientId(chosen),
      wanted: asIngredientId(wanted),
    });
  }

  return {
    ok: true,
    value: { passed, correctCount, total, score, passMark, mistakes, headline },
  };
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
