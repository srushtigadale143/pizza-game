/**
 * app.ts - the play loop.
 *
 * resume today's order -> dispatch -> record a perfect daily finish.
 *
 * Every action (place, answer, hint, bake) is now a real request to the
 * session API: GameEngine.Evaluate runs on the server, against the state
 * retained in SQLite, never against a copy held here. This file only ever
 * renders whatever state the server sends back - it owns the network, the
 * clock and the browser's one piece of retained identity (the session id
 * in localStorage), but never the rules themselves.
 */

import {
  createSession,
  getSession,
  postAction,
  postBake,
  postHint,
  type ActionOutcome,
  type ApiFailure,
  type ApiResult,
  type SessionSnapshot,
} from './api.js';
import { GENRE } from './genre.js';
import { checkInvariants, type GameAction, type GameConfig, type GameState, type RunId } from './models.js';
import { toneFor } from './present.js';
import {
  CHARACTERS,
  EMPTY_CAMPAIGN,
  campaignFromStorage,
  completedOrderForDay,
  dailyTicketIndex,
  recordPerfectOrder,
  withCharacter,
  type CampaignProgress,
} from './stats.js';
import { recordEvent, snapshot, type GameEvent } from './telemetry.js';
import {
  banner,
  celebratePerfectOrder,
  connect,
  identify,
  openCharacterPicker,
  paint,
  paintDailyCompletion,
  paintFailure,
  paintLoading,
  playable,
  setCharacter,
  setDailyOrder,
  telemetryLine,
  text,
  type Shell,
} from './view.js';

/** Where the browser remembers which session to resume on reload. Never the state itself - only its address. */
const SESSION_STORAGE_KEY = 'pizza-maker:session-id';
const SESSION_DAY_STORAGE_KEY = 'pizza-maker:session-day';
/** Local-only character and perfect daily completion marker. */
const CAMPAIGN_STORAGE_KEY = 'pizza-maker:campaign';

interface Session {
  readonly config: GameConfig;
  readonly state: GameState;
  readonly sessionId: RunId;
}

let shell: Shell;
let session: Session | null = null;
let sequence = 0;
let campaign: CampaignProgress = EMPTY_CAMPAIGN;
let hasCharacterChoice = false;
let startingChapter = false;

function loadCampaign(): CampaignProgress {
  try {
    const raw = window.localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    campaign = campaignFromStorage(raw);
    hasCharacterChoice = hasSavedCharacter(raw);
    return campaign;
  } catch {
    campaign = EMPTY_CAMPAIGN;
    hasCharacterChoice = false;
    return campaign;
  }
}

function hasSavedCharacter(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null && 'characterId' in parsed &&
      CHARACTERS.some((character) => character.id === parsed.characterId);
  } catch {
    return false;
  }
}

function saveCampaign(next: CampaignProgress): void {
  campaign = next;
  setCharacter(shell, campaign.characterId);
  try {
    window.localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(campaign));
  } catch {
    // Campaign progress is a convenience; the server remains authoritative for each run.
  }
}

function chooseCharacter(characterId: string): void {
  saveCampaign(withCharacter(campaign, characterId));
  hasCharacterChoice = true;
}

/* ------------------------------------------------------------------ */
/* Resume or start                                                     */
/* ------------------------------------------------------------------ */

/**
 * On first load, resumes the session the browser remembers if the server
 * still has it; otherwise starts today's date-selected customer.
 */
async function resumeOrStart(): Promise<void> {
  paintLoading(shell);
  const today = todayIso();
  const ticketIndex = dailyTicketIndex(today);
  const remembered = readRememberedSessionId();
  const rememberedDay = readRememberedSessionDay();
  const completed = completedOrderForDay(campaign, today, ticketIndex);

  if (remembered !== null && rememberedDay === today) {
    const restored = await getSession(GENRE.sessionsEndpoint, remembered);
    if (restored.ok && restored.value.config.ticketIndex === ticketIndex) {
      applySession(restored.value);
      return;
    }
  }

  if (completed !== null) {
    session = null;
    paintDailyCompletion(shell, completed);
    playable(shell, { canPlay: false, canRetry: false, canRestart: true });
    return;
  }

  forgetSessionId();
  await startFresh(ticketIndex);
}

/** Starts today's customer as a new server-authoritative session. */
async function startFresh(ticketIndex: number): Promise<void> {
  if (startingChapter) return;
  startingChapter = true;
  const hadSession = session !== null;
  banner(shell, 'Preparing today’s order…', 'neutral');
  playable(shell, { canPlay: false, canRetry: false });
  try {
    const result = await createSession(GENRE.sessionsEndpoint, ticketIndex);
    if (!result.ok) {
      reportFailure(result.failure, hadSession);
      return;
    }
    rememberSessionDay(todayIso());
    applySession(result.value);
  } finally {
    startingChapter = false;
  }
}

function applySession(snapshotValue: SessionSnapshot): void {
  session = { config: snapshotValue.config, state: snapshotValue.state, sessionId: snapshotValue.sessionId };
  rememberSessionId(snapshotValue.sessionId);
  if (snapshotValue.state.phase === 'baked' && snapshotValue.state.verdict !== null) {
    const restored = recordPerfectOrder(
      campaign,
      todayIso(),
      snapshotValue.config.ticketIndex,
      snapshotValue.state.verdict.correctCount,
      snapshotValue.state.verdict.score,
    );
    if (restored !== campaign) saveCampaign(restored);
  }
  identify(shell, snapshotValue.config.customer);
  setDailyOrder(shell, snapshotValue.config.customer);
  banner(shell, '', 'neutral');
  render(startMessage(snapshotValue.config, snapshotValue.state), 'neutral');
}

function startMessage(config: GameConfig, state: GameState): string {
  if (state.sequence > 0 || state.phase !== 'base') {
    return `Welcome back. Picking up where you left off, ${config.customer}.`;
  }
  return `Order up for ${config.customer}. Sauce goes down first.`;
}

function reportFailure(failure: ApiFailure, keptSession: boolean): void {
  const title = titleFor(failure);
  const detail = failure.detail ?? failure.message;

  paintFailure(shell, title, detail, keptSession);

  if (keptSession && session !== null) {
    // The failed reload must not disturb the pizza already on the bench.
    paint(shell, session.config, session.state, campaign, todayIso());
    text(shell, 'No new order came through. Your current one is still live.', 'warn');
    playable(shell, {
      canPlay: session.state.phase !== 'baked',
      canRetry: true,
      canRestart: canRestartDailyOrder(),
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

function readRememberedSessionId(): string | null {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberSessionId(sessionId: RunId): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
  } catch {
    // Storage can be unavailable (private browsing, quota); resuming on
    // reload is a convenience, not a correctness requirement, so this is
    // simply not fatal.
  }
}

function forgetSessionId(): void {
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    window.localStorage.removeItem(SESSION_DAY_STORAGE_KEY);
  } catch {
    // See rememberSessionId.
  }
}

function readRememberedSessionDay(): string | null {
  try {
    return window.localStorage.getItem(SESSION_DAY_STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberSessionDay(day: string): void {
  try {
    window.localStorage.setItem(SESSION_DAY_STORAGE_KEY, day);
  } catch {
    // The active server session still works for this tab.
  }
}

function canRestartDailyOrder(): boolean {
  const hasOrder = session !== null ||
    completedOrderForDay(campaign, todayIso(), dailyTicketIndex(todayIso())) !== null;
  return hasOrder && session?.state.phase !== 'baking';
}

function retryDailyOrder(): void {
  if (!canRestartDailyOrder()) return;
  const today = todayIso();
  const ticketIndex = dailyTicketIndex(today);
  void startFresh(ticketIndex);
}

async function retryCurrentSession(): Promise<void> {
  if (session === null) {
    await resumeOrStart();
    return;
  }
  const result = await getSession(GENRE.sessionsEndpoint, session.sessionId);
  if (!result.ok) {
    reportFailure(result.failure, true);
    return;
  }
  applySession(result.value);
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

function dispatch(action: GameAction): void {
  if (session === null) return;
  void performAction(action);
}

async function performAction(action: GameAction): Promise<void> {
  if (session === null) return;
  const sessionId = session.sessionId;
  const before = session.state;
  const activeConfig = session.config;

  // Locked while the request is in flight: every action is a real round
  // trip now, so there is no optimistic local update to show in the
  // meantime, only a state the server has not yet confirmed.
  playable(shell, { canPlay: false, canRetry: false });

  const outcome = await send(sessionId, action);

  if (session === null || session.sessionId !== sessionId) return; // the run moved on; discard a stale reply

  if (!outcome.ok) {
    render(before.phase === 'baked' ? 'Served.' : 'No reply from the kitchen - try again.', 'bad');
    banner(shell, `${titleFor(outcome.failure)} ${outcome.failure.detail ?? outcome.failure.message}`, 'bad');
    return;
  }

  session = { ...session, state: outcome.value.state };

  const broken = checkInvariants(activeConfig, session.state);
  if (broken.length > 0) {
    banner(shell, `Rule bug: ${broken.join('; ')}`, 'bad');
  }

  if (outcome.value.effect === 'baked' && session.state.verdict !== null) {
    saveCampaign(recordPerfectOrder(
      campaign,
      todayIso(),
      session.config.ticketIndex,
      session.state.verdict.correctCount,
      session.state.verdict.score,
    ));
  }

  // Accepted answers stay deliberately neutral: the player learns nothing
  // about correctness until the pizza comes out of the oven. An accepted
  // outcome that came back empty-handed (no hint, a bake that had to be
  // retried) is not a win either, so it gets its own, non-"good" tone.
  render(outcome.value.message, toneFor(outcome.value));
  if (before.phase !== 'baked' && outcome.value.effect === 'baked' &&
      session.state.verdict?.passed === true && session.state.verdict.correctCount === 4 &&
      session.state.verdict.score === 20) {
    celebratePerfectOrder(shell);
  }

  sequence += 1;
  void report({
    name: 'pizza.action',
    runId: sessionId,
    sequence,
    action,
    acceptance: outcome.value.status,
    outcome: outcome.value.status === 'accepted' ? (outcome.value.effect ?? '') : (outcome.value.reason ?? ''),
    before: snapshot(before),
    after: snapshot(outcome.value.state),
    at: new Date().toISOString(),
  });
}

function send(sessionId: string, action: GameAction): Promise<ApiResult<ActionOutcome>> {
  switch (action.type) {
    case 'place':
    case 'answer':
      return postAction(GENRE.sessionsEndpoint, sessionId, action);
    case 'request-hint':
      return postHint(GENRE.sessionsEndpoint, sessionId);
    case 'bake':
      return postBake(GENRE.sessionsEndpoint, sessionId);
    case 'hint-resolved':
    case 'verdict-received':
    case 'bake-failed': {
      // The server now runs both ends of these two-step conversations
      // itself (see postHint/postBake): the view never dispatches these
      // directly.
      const failure: ApiFailure = { kind: 'unexpected-definition', message: 'not a client action' };
      return Promise.resolve({ ok: false, failure });
    }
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

  paint(shell, session.config, session.state, campaign, todayIso());
  text(shell, message, tone);

  const finished = session.state.phase === 'baked';
  playable(shell, {
    canPlay: !finished,
    canRetry: false,
    canRestart: canRestartDailyOrder(),
  });
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function boot(): void {
  shell = connect({
    onAction: dispatch,
    onRetryLoad: () => void retryCurrentSession(),
    onRetryDailyOrder: retryDailyOrder,
    onCharacterSelect: chooseCharacter,
  });

  loadCampaign();
  setDailyOrder(shell, 'Preparing today’s order');
  setCharacter(shell, campaign.characterId, hasCharacterChoice);
  if (!hasCharacterChoice) openCharacterPicker(true);

  void resumeOrStart();
}

boot();

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}
