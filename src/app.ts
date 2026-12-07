/**
 * app.ts - the play loop.
 *
 * load -> start -> dispatch -> record -> restart.
 * This is the only file that owns impure concerns: the network, the clock and
 * run identifiers. The rules stay untouched by all three.
 */

import { requestConfig, requestHint, requestVerdict, type ApiFailure } from './api.js';
import { GENRE } from './genre.js';
import {
  asRunId,
  checkInvariants,
  type ChosenAnswer,
  type GameAction,
  type GameConfig,
  type GameState,
  type QuestionId,
  type RunId,
} from './models.js';
import { evaluate, initialState } from './rules.js';
import { recordEvent, snapshot, type GameEvent } from './telemetry.js';
import {
  banner,
  connect,
  identify,
  paint,
  paintFailure,
  paintLoading,
  playable,
  reloadLabel,
  telemetryLine,
  text,
  type Shell,
} from './view.js';

interface Session {
  readonly config: GameConfig;
  readonly state: GameState;
  readonly runId: RunId;
}

let shell: Shell;
let config: GameConfig | null = null;
let session: Session | null = null;
let runCounter = 0;

/* ------------------------------------------------------------------ */
/* Load                                                                */
/* ------------------------------------------------------------------ */

/**
 * Fetches a ticket. When a run is already in progress the new customer takes
 * over immediately, so "Next customer" does exactly what it says.
 */
async function load(): Promise<void> {
  const hadSession = session !== null;

  if (!hadSession) {
    paintLoading(shell);
  } else {
    banner(shell, 'Taking the next order…', 'neutral');
  }

  const result = await requestConfig(GENRE.referenceEndpoint);

  if (!result.ok) {
    reportFailure(result.failure, hadSession);
    return;
  }

  config = result.value;
  banner(shell, '', 'neutral');
  reloadLabel(shell, 'Next customer');

  if (hadSession) {
    start();
    return;
  }

  paintIdle(result.value);
}

function reportFailure(failure: ApiFailure, keptSession: boolean): void {
  const title = titleFor(failure);
  const detail = failure.detail ?? failure.message;

  paintFailure(shell, title, detail, keptSession);
  reloadLabel(shell, 'Try loading again');

  if (keptSession && session !== null) {
    // The failed reload must not disturb the pizza already on the bench.
    paint(shell, session.config, session.state);
    text(shell, 'No new order came through. Your current one is still live.', 'warn');
    playable(shell, {
      canPlay: session.state.phase !== 'baked',
      canStart: false,
      canRestart: true,
      canRetry: true,
    });
  }
}

function titleFor(failure: ApiFailure): string {
  switch (failure.kind) {
    case 'network':
      return 'The kitchen did not answer.';
    case 'http':
      return `The kitchen answered ${failure.status ?? '?'}.`;
    case 'malformed-json':
      return 'The kitchen sent something unreadable.';
    case 'unexpected-definition':
      return 'The ticket did not look like a ticket.';
    case 'timeout':
      return 'The kitchen took too long to answer.';
  }
}

/** Loaded, but the player has not started a run yet. */
function paintIdle(loaded: GameConfig): void {
  paint(shell, loaded, initialState(loaded));
  identify(shell, null);
  text(shell, GENRE.summary, 'neutral');
  playable(shell, { canPlay: false, canStart: true, canRestart: false, canRetry: true });
}

/* ------------------------------------------------------------------ */
/* Start and restart                                                   */
/* ------------------------------------------------------------------ */

function start(): void {
  if (config === null) return;

  runCounter += 1;
  session = {
    config,
    state: initialState(config),
    runId: asRunId(`run-${stamp()}-${String(runCounter).padStart(2, '0')}`),
  };

  identify(shell, session.runId);
  banner(shell, '', 'neutral');
  render(`Order up for ${config.customer}. Sauce goes down first.`, 'neutral');
}

/** A restart is always a fresh initial state, never a mutated completed one. */
function restart(): void {
  start();
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

function dispatch(action: GameAction): void {
  if (session === null) return;

  const before = session.state;
  const activeConfig = session.config;
  const runId = session.runId;
  const result = evaluate(activeConfig, before, action);

  const broken = checkInvariants(activeConfig, result.state);
  if (broken.length > 0) {
    banner(shell, `Rule bug: ${broken.join('; ')}`, 'bad');
  }

  session = { ...session, state: result.state };

  // Accepted answers stay deliberately neutral: the player learns nothing
  // about correctness until the pizza comes out of the oven.
  const tone = result.status === 'rejected' ? 'bad' : 'good';
  render(result.message, tone);

  void report({
    name: 'pizza.action',
    runId: session.runId,
    sequence: result.state.sequence,
    action,
    acceptance: result.status,
    outcome: result.status === 'accepted' ? result.effect : result.reason,
    before: snapshot(before),
    after: snapshot(result.state),
    at: new Date().toISOString(),
  });

  if (result.status !== 'accepted') return;

  // The two round trips: accepting the request only opens it; here is where
  // the network call actually happens, and its result is fed back in as its
  // own action once it arrives.
  if (action.type === 'request-hint') {
    void confirmHint(activeConfig, runId, action.question);
  }
  if (action.type === 'bake') {
    void confirmBake(activeConfig, runId, result.state.answers);
  }
}

/**
 * Asks the server for the hint, then applies whatever it said. If the run has
 * moved on by the time the reply arrives - a restart, a new customer - the
 * reply is simply discarded rather than applied to a state it no longer
 * belongs to.
 */
async function confirmHint(usedConfig: GameConfig, runId: RunId, question: QuestionId): Promise<void> {
  const result = await requestHint(GENRE.hintEndpoint, usedConfig.ticketIndex, question);

  if (session === null || session.runId !== runId) return;

  dispatch({
    type: 'hint-resolved',
    question,
    ingredient: result.ok ? result.value : null,
  });
}

/**
 * Submits the order for scoring, then applies the verdict or the failure
 * fallback. Discarded the same way as a stale hint reply.
 */
async function confirmBake(
  usedConfig: GameConfig,
  runId: RunId,
  answers: readonly ChosenAnswer[],
): Promise<void> {
  const result = await requestVerdict(GENRE.bakeEndpoint, usedConfig.ticketIndex, answers);

  if (session === null || session.runId !== runId) return;

  if (result.ok) {
    dispatch({ type: 'verdict-received', verdict: result.value });
  } else {
    dispatch({ type: 'bake-failed' });
  }
}

/** A collector failure is surfaced, and the action still stands. */
async function report(event: GameEvent): Promise<void> {
  const delivery = await recordEvent(GENRE.collectorEndpoint, event);
  telemetryLine(
    shell,
    delivery.delivered
      ? `event ${event.name} · ${delivery.detail} · ${event.acceptance}/${event.outcome}`
      : `event not recorded (${delivery.detail}) - your move still counts`,
    delivery.delivered,
  );
}

/* ------------------------------------------------------------------ */
/* Render                                                              */
/* ------------------------------------------------------------------ */

function render(message: string, tone: 'neutral' | 'good' | 'bad' | 'warn'): void {
  if (session === null) return;

  paint(shell, session.config, session.state);
  text(shell, message, tone);

  const finished = session.state.phase === 'baked';
  playable(shell, {
    canPlay: !finished,
    canStart: false,
    canRestart: true,
    canRetry: true,
  });
}

function stamp(): string {
  return new Date().toISOString().slice(11, 19).replace(/:/g, '');
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function boot(): void {
  shell = connect({
    onAction: dispatch,
    onStart: start,
    onRestart: restart,
    onRetryLoad: () => void load(),
  });

  void load();
}

boot();
