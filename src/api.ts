/**
 * api.ts - the game-data boundary.
 *
 * Every way this can fail is named, so the view can say something true about
 * what went wrong instead of showing a blank screen.
 */

import {
  asIngredientId,
  asQuestionId,
  asRunId,
  type ChosenAnswer,
  type GameAction,
  type GameConfig,
  type GameState,
  type HintRecord,
  type Ingredient,
  type IngredientId,
  type IngredientKind,
  type Mistake,
  type Phase,
  type PlacedLayer,
  type Question,
  type RunId,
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

/** How long to wait for the kitchen before giving up and falling back. */
const HINT_TIMEOUT_MS = 4000;
const BAKE_TIMEOUT_MS = 5000;
const DEFAULT_TIMEOUT_MS = 5000;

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
 * A session snapshot: the server-authoritative config and state for one
 * run, as returned by POST /api/sessions (new) or GET /api/sessions/:id
 * (reload).
 */
export interface SessionSnapshot {
  readonly requestId: string;
  readonly sessionId: RunId;
  readonly config: GameConfig;
  readonly state: GameState;
}

/**
 * What every action/hint/bake call returns: whether the GameEngine accepted
 * it, the resulting state (unchanged, by reference-equal construction on
 * the server, when rejected), and a requestId to trace it by.
 */
export interface ActionOutcome {
  readonly requestId: string;
  readonly sessionId: RunId;
  readonly status: 'accepted' | 'rejected';
  readonly effect: string | null;
  readonly reason: string | null;
  readonly message: string;
  readonly state: GameState;
}

async function parseJsonResponse(
  fetched: ApiResult<Response>,
  failureNoun: string,
): Promise<ApiResult<unknown>> {
  if (!fetched.ok) return fetched;

  const response = fetched.value;
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    return {
      ok: false,
      failure: {
        kind: 'malformed-json',
        message: `The ${failureNoun} response was not JSON.`,
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }

  if (!response.ok) {
    const detail = isRecord(body) ? nonEmptyString(body['error']) : null;
    return {
      ok: false,
      failure: {
        kind: 'http',
        message: `The ${failureNoun} answered with ${response.status}.`,
        status: response.status,
        ...(detail === null ? {} : { detail }),
      },
    };
  }

  return { ok: true, value: body };
}

function parseSessionSnapshot(body: unknown): ApiResult<SessionSnapshot> {
  if (!isRecord(body)) return bad('the session response is not an object');

  const requestId = nonEmptyString(body['requestId']);
  const sessionId = nonEmptyString(body['sessionId']);
  if (requestId === null || sessionId === null) return bad('the session response has no id');

  const config = parseConfig(body['config']);
  if (!config.ok) return config;

  const state = parseGameState(body['state']);
  if (!state.ok) return state;

  return { ok: true, value: { requestId, sessionId: asRunId(sessionId), config: config.value, state: state.value } };
}

function parseActionOutcome(body: unknown): ApiResult<ActionOutcome> {
  if (!isRecord(body)) return bad('the action response is not an object');

  const requestId = nonEmptyString(body['requestId']);
  const sessionId = nonEmptyString(body['sessionId']);
  const status = body['status'];
  const message = body['message'];
  if (requestId === null || sessionId === null) return bad('the action response has no id');
  if (status !== 'accepted' && status !== 'rejected') return bad('the action response has no status');
  if (typeof message !== 'string') return bad('the action response has no message');

  const state = parseGameState(body['state']);
  if (!state.ok) return state;

  return {
    ok: true,
    value: {
      requestId,
      sessionId: asRunId(sessionId),
      status,
      effect: typeof body['effect'] === 'string' ? body['effect'] : null,
      reason: typeof body['reason'] === 'string' ? body['reason'] : null,
      message,
      state: state.value,
    },
  };
}

/** Starts a fresh session. ticketIndex null leaves the server to rotate one. */
export async function createSession(
  endpoint: string,
  ticketIndex: number | null,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<SessionSnapshot>> {
  const fetched = await fetchWithTimeout(
    fetchImpl,
    endpoint,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(ticketIndex === null ? {} : { ticket: ticketIndex }),
    },
    DEFAULT_TIMEOUT_MS,
  );
  const parsed = await parseJsonResponse(fetched, 'kitchen service');
  if (!parsed.ok) return parsed;
  return parseSessionSnapshot(parsed.value);
}

/** Reloads a session by id - what a page refresh uses to resume, not restart. */
export async function getSession(
  endpoint: string,
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<SessionSnapshot>> {
  const fetched = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/${encodeURIComponent(sessionId)}`,
    { headers: { accept: 'application/json' } },
    DEFAULT_TIMEOUT_MS,
  );
  const parsed = await parseJsonResponse(fetched, 'kitchen service');
  if (!parsed.ok) return parsed;
  return parseSessionSnapshot(parsed.value);
}

/** place/answer: straight through to GameEngine, no two-step network conversation of its own. */
export async function postAction(
  endpoint: string,
  sessionId: string,
  action: GameAction,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<ActionOutcome>> {
  const fetched = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/${encodeURIComponent(sessionId)}/actions`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(action),
    },
    DEFAULT_TIMEOUT_MS,
  );
  const parsed = await parseJsonResponse(fetched, 'kitchen service');
  if (!parsed.ok) return parsed;
  return parseActionOutcome(parsed.value);
}

/**
 * Asks the kitchen for a hint on the question now on the table. The server
 * runs the whole two-step conversation (request, then the simulated model,
 * then resolve) in one round trip.
 */
export async function postHint(
  endpoint: string,
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<ActionOutcome>> {
  const fetched = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/${encodeURIComponent(sessionId)}/hint`,
    { method: 'POST', headers: { accept: 'application/json' } },
    HINT_TIMEOUT_MS,
  );
  const parsed = await parseJsonResponse(fetched, 'hint request');
  if (!parsed.ok) return parsed;
  return parseActionOutcome(parsed.value);
}

/** Submits the order for scoring - Bake, then the verdict, then VerdictReceived, in one call. */
export async function postBake(
  endpoint: string,
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiResult<ActionOutcome>> {
  const fetched = await fetchWithTimeout(
    fetchImpl,
    `${endpoint}/${encodeURIComponent(sessionId)}/bake`,
    { method: 'POST', headers: { accept: 'application/json' } },
    BAKE_TIMEOUT_MS,
  );
  const parsed = await parseJsonResponse(fetched, 'oven');
  if (!parsed.ok) return parsed;
  return parseActionOutcome(parsed.value);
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
/* game state                                                           */
/* ------------------------------------------------------------------ */

const PHASES: readonly Phase[] = ['base', 'quiz', 'ready', 'baking', 'baked'];

function isPhase(value: unknown): value is Phase {
  return typeof value === 'string' && (PHASES as readonly string[]).includes(value);
}

function parsePlacedLayer(entry: unknown): PlacedLayer | string {
  if (!isRecord(entry)) return 'a layer must be an object';
  const ingredient = nonEmptyString(entry['ingredient']);
  const position = entry['position'];
  const source = entry['source'];
  if (ingredient === null) return 'a layer must name an ingredient';
  if (typeof position !== 'number' || !Number.isInteger(position)) return 'a layer position must be an integer';
  if (source !== 'base' && source !== 'answer') return 'a layer source must be "base" or "answer"';
  return { ingredient: asIngredientId(ingredient), position, source };
}

function parseChosenAnswer(entry: unknown): ChosenAnswer | string {
  if (!isRecord(entry)) return 'an answer must be an object';
  const question = nonEmptyString(entry['question']);
  const chosen = nonEmptyString(entry['chosen']);
  if (question === null || chosen === null) return 'an answer is missing a field';
  return { question: asQuestionId(question), chosen: asIngredientId(chosen) };
}

function parseHintRecord(entry: unknown): ApiResult<HintRecord | null> {
  if (entry === null || entry === undefined) return { ok: true, value: null };
  if (!isRecord(entry)) return bad('state.hint must be null or an object');
  const question = nonEmptyString(entry['question']);
  const ingredient = nonEmptyString(entry['ingredient']);
  if (question === null || ingredient === null) return bad('state.hint is missing a field');
  return { ok: true, value: { question: asQuestionId(question), ingredient: asIngredientId(ingredient) } };
}

/**
 * Validates the server's GameState the same way parseConfig validates its
 * GameConfig: this only checks shape and types. checkInvariants (models.ts)
 * is what checks the state actually makes sense once it is parsed.
 */
export function parseGameState(entry: unknown): ApiResult<GameState> {
  if (!isRecord(entry)) return bad('the state is not an object');

  const phase = entry['phase'];
  if (!isPhase(phase)) return bad(`state.phase "${String(phase)}" is not a known phase`);

  const rawLayers = entry['layers'];
  if (!Array.isArray(rawLayers)) return bad('state.layers must be an array');
  const layers: PlacedLayer[] = [];
  for (const raw of rawLayers) {
    const layer = parsePlacedLayer(raw);
    if (typeof layer === 'string') return bad(layer);
    layers.push(layer);
  }

  const questionIndex = entry['questionIndex'];
  if (typeof questionIndex !== 'number' || !Number.isInteger(questionIndex) || questionIndex < 0) {
    return bad('state.questionIndex must be a non-negative integer');
  }

  const rawAnswers = entry['answers'];
  if (!Array.isArray(rawAnswers)) return bad('state.answers must be an array');
  const answers: ChosenAnswer[] = [];
  for (const raw of rawAnswers) {
    const answer = parseChosenAnswer(raw);
    if (typeof answer === 'string') return bad(answer);
    answers.push(answer);
  }

  const sequence = entry['sequence'];
  if (typeof sequence !== 'number' || !Number.isInteger(sequence) || sequence < 0) {
    return bad('state.sequence must be a non-negative integer');
  }

  const rawVerdict = entry['verdict'];
  const verdict = rawVerdict === null || rawVerdict === undefined ? { ok: true as const, value: null } : parseVerdict(rawVerdict);
  if (!verdict.ok) return verdict;

  const hint = parseHintRecord(entry['hint']);
  if (!hint.ok) return hint;

  const rawHintPending = entry['hintPending'];
  const hintPending =
    rawHintPending === null || rawHintPending === undefined ? null : nonEmptyString(rawHintPending);
  if (rawHintPending !== null && rawHintPending !== undefined && hintPending === null) {
    return bad('state.hintPending must be null or a non-empty string');
  }

  return {
    ok: true,
    value: {
      phase,
      layers,
      questionIndex,
      answers,
      sequence,
      verdict: verdict.value,
      hint: hint.value,
      hintPending: hintPending === null ? null : asQuestionId(hintPending),
    },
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
