/**
 * view.ts - everything that touches the DOM.
 *
 * The view only paints what the rules returned. It never decides a rule and
 * never mutates state. Topping scatter is seeded from the ingredient id and
 * its position, so the same state always paints the same pizza.
 *
 * Nothing here can reveal whether an answer was right before the bake: the
 * state simply does not carry that information until a verdict exists.
 */

import { panelsFor, type Panel } from './genre.js';
import { playCelebrationSound, playUiPop, startKitchenMusic, stopKitchenMusic } from './audio.js';
import { playDailyStoryAudio, stopDailyStoryAudio } from './cinema.js';
import {
  labelOf,
  totalLayers,
  type GameAction,
  type GameConfig,
  type GameState,
  type Ingredient,
} from './models.js';
import {
  DAILY_STORIES,
  CHARACTERS,
  completedOrderForDay,
  type CampaignProgress,
  type CharacterId,
  type PerfectOrder,
} from './stats.js';
import { rowOutcomeFor } from './ticket.js';

export interface ViewHandles {
  readonly onAction: (action: GameAction) => void;
  readonly onRetryLoad: () => void;
  readonly onRetryDailyOrder: () => void;
  readonly onCharacterSelect: (characterId: string) => void;
}

export interface Shell {
  readonly root: HTMLElement;
  readonly ticket: HTMLElement;
  readonly pizza: HTMLElement;
  readonly panels: HTMLElement;
  readonly status: HTMLElement;
  readonly verdict: HTMLElement;
  readonly banner: HTMLElement;
  readonly telemetry: HTMLElement;
}

export type Tone = 'neutral' | 'good' | 'bad' | 'warn';

/* ------------------------------------------------------------------ */
/* Boundary: connect, text, paint, playable, identify                  */
/* ------------------------------------------------------------------ */

export function connect(handles: ViewHandles): Shell {
  const root = requireElement('app');

  root.innerHTML = `
    <header class="masthead">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">🍕</span>
        <div>
          <h1 id="pizzeria">Pizza Maker</h1>
          <p id="tagline">Order Ticket</p>
        </div>
      </div>
      <div class="identity">
        <button id="character-button" type="button" class="character-switch" aria-haspopup="dialog"></button>
        <span class="label">Today's order</span>
        <code id="daily-order">Preparing…</code>
      </div>
      <div class="controls controls-top">
        <button id="reload-top" type="button" class="ghost" hidden>Try loading again</button>
      </div>
    </header>

    <dialog id="character-dialog" class="character-dialog" aria-labelledby="character-title">
      <div class="character-dialog-head">
        <div>
          <p class="eyebrow">YOUR KITCHEN PARTNER</p>
          <h2 id="character-title">Choose your character</h2>
        </div>
        <button type="button" class="dialog-close" data-close-character aria-label="Close character selection">×</button>
      </div>
      <p class="character-dialog-copy">Your character is saved on this device. Earn a perfect score to unlock the daily story.</p>
      <div class="character-grid">${CHARACTERS.map((character) => `
        <button type="button" class="character-choice" data-character="${character.id}">
          <span class="character-art">${characterAvatar(character)}</span>
          <span class="character-name">${character.name}</span>
          <span class="character-role">${character.gender === 'boy' ? 'Pizzaiolo' : 'Pizzaiola'}</span>
        </button>`).join('')}
      </div>
    </dialog>

    <p id="banner" class="banner" role="status" aria-live="polite"></p>

    <main class="stage">
      <section id="ticket" class="ticket" aria-label="Customer order"></section>
      <section class="bench">
        <div id="pizza" class="pizza-wrap"></div>
        <p id="status" class="status" role="status" aria-live="polite"></p>
        <div id="verdict" class="verdict-card" hidden></div>
      </section>
      <section id="panels" class="panels" aria-label="Actions"></section>
    </main>

    <footer class="footer">
      <div class="controls">
        <button id="try-again" type="button" class="primary" data-daily-action="retry" hidden>Try again</button>
      </div>
      <p id="telemetry" class="telemetry"></p>
    </footer>
  `;

  root.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (target === null || target.disabled) return;
    playUiPop();
    if (
      target.matches('button[data-action], button[data-character], button[data-daily-action="retry"], #reload-top')
    ) {
      startKitchenMusic();
    }
  }, { capture: true });

  requireElement('reload-top').addEventListener('click', handles.onRetryLoad);
  requireElement('try-again').addEventListener('click', handles.onRetryDailyOrder);
  requireElement('character-button').addEventListener('click', () => openCharacterPicker());

  const characterDialog = requireElement('character-dialog') as HTMLDialogElement;
  characterDialog.addEventListener('cancel', (event) => {
    if (characterDialog.dataset['required'] === 'true') event.preventDefault();
  });
  characterDialog.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-character]');
    if (target !== null) {
      const characterId = target.dataset['character'];
      if (characterId !== undefined) handles.onCharacterSelect(characterId);
      characterDialog.close();
      characterDialog.dataset['required'] = 'false';
      return;
    }
    if ((event.target as HTMLElement).closest('[data-close-character]') !== null) {
      characterDialog.close();
    }
  });

  const panels = requireElement('panels');
  panels.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>(
      'button[data-action]',
    );
    if (target === null || target.disabled) return;
    const action = JSON.parse(target.dataset['action'] ?? 'null') as GameAction | null;
    if (action !== null) handles.onAction(action);
  });

  const pizzaElement = requireElement('pizza');
  pizzaElement.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>(
      'button[data-daily-action], button[data-story-action]',
    );
    if (target === null || target.disabled) return;
    if (target.dataset['dailyAction'] === 'retry') handles.onRetryDailyOrder();
    else if (target.dataset['dailyAction'] === 'watch') {
      openDailyCinema(pizzaElement);
      startDailyCinema(pizzaElement);
    }
    else if (target.dataset['storyAction'] === 'play' || target.dataset['storyAction'] === 'replay') {
      startDailyCinema(pizzaElement);
    } else if (target.dataset['storyAction'] === 'fullscreen') {
      enterDailyFullscreen(pizzaElement);
    } else if (target.dataset['storyAction'] === 'close') {
      closeDailyCinema(pizzaElement);
    }
  });

  return {
    root,
    ticket: requireElement('ticket'),
    pizza: pizzaElement,
    panels,
    status: requireElement('status'),
    verdict: requireElement('verdict'),
    banner: requireElement('banner'),
    telemetry: requireElement('telemetry'),
  };
}

export function identify(shell: Shell, customer: string): void {
  void shell;
  requireElement('daily-order').textContent = customer;
}

export function setDailyOrder(shell: Shell, customer: string): void {
  void shell;
  requireElement('daily-order').textContent = customer;
}

export function setCharacter(shell: Shell, characterId: CharacterId, selected = true): void {
  void shell;
  const character = CHARACTERS.find((candidate) => candidate.id === characterId) ?? CHARACTERS[0];
  const buttonElement = button('character-button');
  buttonElement.innerHTML = `${characterAvatar(character)}<span>${selected ? character.name : 'Choose chef'}</span><span class="change-character">${selected ? 'Change' : 'Select'}</span>`;
  requireElement('character-dialog')
    .querySelectorAll<HTMLButtonElement>('[data-character]')
    .forEach((choice) => choice.setAttribute('aria-pressed', String(selected && choice.dataset['character'] === character.id)));
}

export function openCharacterPicker(required = false): void {
  const dialog = requireElement('character-dialog') as HTMLDialogElement;
  dialog.dataset['required'] = String(required);
  const closeButton = dialog.querySelector<HTMLButtonElement>('[data-close-character]');
  if (closeButton !== null) closeButton.hidden = required;
  if (!dialog.open) dialog.showModal();
}

export function text(shell: Shell, message: string, tone: Tone = 'neutral'): void {
  shell.status.textContent = message;
  shell.status.dataset['tone'] = tone;
}

export function banner(shell: Shell, message: string, tone: Tone = 'neutral'): void {
  shell.banner.textContent = message;
  shell.banner.dataset['tone'] = tone;
  shell.banner.hidden = message.length === 0;
}

export function telemetryLine(shell: Shell, message: string, ok: boolean): void {
  shell.telemetry.textContent = message;
  shell.telemetry.dataset['tone'] = ok ? 'good' : 'bad';
}

/** Enables or disables the controls that only make sense in a given phase. */
export function playable(
  shell: Shell,
  options: {
    readonly canPlay: boolean;
    readonly canRetry: boolean;
    readonly canRestart?: boolean;
  },
): void {
  shell.panels
    .querySelectorAll<HTMLButtonElement>('button[data-action]')
    .forEach((element) => {
      element.disabled = !options.canPlay || element.dataset['blocked'] !== undefined;
    });

  button('reload-top').hidden = !options.canRetry;
  shell.root.querySelectorAll<HTMLButtonElement>('button[data-daily-action="retry"]')
    .forEach((element) => { element.disabled = !options.canRestart; });
}

/* ------------------------------------------------------------------ */
/* Loading and failure                                                 */
/* ------------------------------------------------------------------ */

export function paintLoading(shell: Shell): void {
  button('try-again').hidden = true;
  resetCaches(shell);
  shell.root.querySelector('.stage')?.classList.remove('daily-finished');
  shell.ticket.hidden = false;
  shell.panels.hidden = false;
  shell.status.hidden = false;
  shell.telemetry.hidden = false;
  shell.ticket.innerHTML = `<div class="skeleton"></div>`;
  shell.pizza.innerHTML = `<div class="loader" role="status"><span class="spinner" aria-hidden="true"></span><p>Calling the kitchen…</p></div>`;
  shell.panels.innerHTML = '';
  shell.verdict.hidden = true;
  banner(shell, 'Loading the shift…', 'neutral');
  text(shell, '');
  playable(shell, { canPlay: false, canRetry: false });
}

export function paintFailure(
  shell: Shell,
  title: string,
  detail: string,
  keptSession: boolean,
): void {
  if (!keptSession) {
    resetCaches(shell);
    shell.ticket.innerHTML = '';
    shell.pizza.innerHTML = `<div class="failure"><span aria-hidden="true">🔥</span><h2>${escapeHtml(title)}</h2><p>${escapeHtml(detail)}</p></div>`;
    shell.panels.innerHTML = '';
    shell.verdict.hidden = true;
  }
  banner(shell, `${title} ${detail}`, 'bad');
  playable(shell, {
    canPlay: keptSession,
    canRetry: true,
  });
}

/** Forces the next paint to rebuild the DOM rather than update it in place. */
function resetCaches(shell: Shell): void {
  delete shell.ticket.dataset['signature'];
  delete shell.panels.dataset['signature'];
  delete shell.pizza.dataset['layers'];
}

/* ------------------------------------------------------------------ */
/* Paint                                                               */
/* ------------------------------------------------------------------ */

export function paint(
  shell: Shell,
  config: GameConfig,
  state: GameState,
  campaign: CampaignProgress,
  today: string,
): void {
  requireElement('pizzeria').textContent = config.pizzeria;
  requireElement('tagline').textContent = `Order Ticket · ${config.customer}`;

  const baked = state.phase === 'baked';
  button('try-again').hidden = baked;
  if (baked) stopKitchenMusic();
  shell.root.querySelector('.stage')?.classList.toggle('daily-finished', baked);
  shell.ticket.hidden = baked;
  shell.panels.hidden = baked;
  shell.status.hidden = baked;
  shell.telemetry.hidden = baked;

  if (baked) {
    shell.verdict.hidden = true;
    paintPizza(shell, config, state, campaign, today);
  } else {
    paintTicket(shell, config, state);
    paintPizza(shell, config, state, campaign, today);
    paintVerdict(shell, config, state);
    paintPanels(shell, config, state);
  }
}

/* ---------------------------------------------------------- ticket  */

/**
 * The order list shows how far through the order the player is, and nothing
 * more, until a verdict exists. Only then does each row reveal itself.
 */
function paintTicket(shell: Shell, config: GameConfig, state: GameState): void {
  const signature = `${config.customer}|${config.questions.map((q) => q.id).join(',')}`;

  if (shell.ticket.dataset['signature'] !== signature) {
    const baseRows = config.base
      .map(
        (id, index) =>
          `<li class="todo" data-base="${index}"><span class="mark" aria-hidden="true">○</span><span class="row-label">${escapeHtml(labelOf(config, id))}</span></li>`,
      )
      .join('');

    const questionRows = config.questions
      .map(
        (_, index) =>
          `<li class="todo" data-question="${index}">
             <span class="mark" aria-hidden="true">○</span>
             <span class="row-label">Question ${index + 1}</span>
             <span class="row-note"></span>
           </li>`,
      )
      .join('');

    shell.ticket.innerHTML = `
      <div class="ticket-paper">
        <h2>Order</h2>
        <p class="customer">${escapeHtml(config.customer)}</p>
        <p class="note">“${escapeHtml(config.note)}”</p>
        <ul class="order-list base-list">${baseRows}</ul>
        <ul class="order-list question-list">${questionRows}</ul>
        <div class="ticket-meta">
          <span data-meta="layers"></span>
          <span data-meta="answered"></span>
        </div>
      </div>
    `;
    shell.ticket.dataset['signature'] = signature;
  }

  config.base.forEach((_, index) => {
    const row = shell.ticket.querySelector<HTMLLIElement>(`[data-base="${index}"]`);
    if (row === null) return;
    setRow(row, state.layers.length > index ? 'done' : 'todo');
  });

  const verdict = state.verdict;

  config.questions.forEach((question, index) => {
    const row = shell.ticket.querySelector<HTMLLIElement>(`[data-question="${index}"]`);
    if (row === null) return;

    const given = state.answers[index];
    const note = row.querySelector('.row-note');

    const outcome = rowOutcomeFor(config, question, given, verdict);
    setRow(row, outcome.status);
    if (note !== null) note.textContent = outcome.note;
  });

  setMeta(shell.ticket, 'layers', `Layers ${state.layers.length}/${totalLayers(config)}`);
  setMeta(
    shell.ticket,
    'answered',
    `Answered ${state.answers.length}/${config.questions.length}`,
  );
}

const ROW_MARKS: Record<string, string> = {
  todo: '○',
  done: '✓',
  answered: '●',
  missed: '✕',
};

function setRow(row: HTMLLIElement, kind: keyof typeof ROW_MARKS | string): void {
  if (row.className === kind) return;
  row.className = kind;
  const mark = row.querySelector('.mark');
  if (mark !== null) mark.textContent = ROW_MARKS[kind] ?? '○';
}

/* ----------------------------------------------------------- pizza  */

function paintPizza(
  shell: Shell,
  config: GameConfig,
  state: GameState,
  campaign: CampaignProgress,
  today: string,
): void {
  const baked = state.phase === 'baked';

  // Once baked, the pizza itself is replaced by the result dashboard - same
  // spot, same size - rather than sitting as a small extra alongside it.
  if (baked && state.verdict !== null) {
    paintResultDashboard(shell, config, state, campaign, today);
    return;
  }

  const svg = shell.pizza.querySelector('svg');
  const rendered = Number(shell.pizza.dataset['layers'] ?? '-1');

  // Only newly placed layers are appended, so earlier toppings do not replay
  // their drop animation on every repaint.
  if (svg !== null && rendered >= 0 && state.layers.length >= rendered) {
    for (const layer of state.layers.slice(rendered)) {
      const ingredient = config.pantry.find((i) => i.id === layer.ingredient);
      if (ingredient === undefined) continue;
      svg.insertAdjacentHTML('beforeend', renderLayer(ingredient, layer.position, 0));
    }

    svg.setAttribute('aria-label', describe(config, state));
    shell.pizza.dataset['layers'] = String(state.layers.length);
    shell.pizza.querySelector('.pizza')?.classList.toggle('baked', baked);
    return;
  }

  shell.pizza.innerHTML = `
    <div class="pizza ${baked ? 'baked' : ''}">
      ${pizzaSvgMarkup(describe(config, state), pizzaLayersMarkup(config, state), true)}
    </div>
  `;
  // -1 clears any stale "result" marker left over from a previous ticket's
  // dashboard, so that ticket's next bake paints a fresh dashboard rather
  // than finding one already there and skipping the repaint.
  shell.pizza.dataset['layers'] = String(state.layers.length);
  delete shell.pizza.dataset['result'];
}

function pizzaLayersMarkup(config: GameConfig, state: GameState): string {
  return state.layers
    .map((layer) => {
      const ingredient = config.pantry.find((i) => i.id === layer.ingredient);
      return ingredient === undefined
        ? ''
        : renderLayer(ingredient, layer.position, layer.position);
    })
    .join('');
}

// The gradients/clip-path are only defined once (in the base copy); the
// reveal copy references the same ids, since SVG url(#id) references are
// resolved document-wide, not just within one <svg>. That keeps both copies
// pixel-identical without duplicating (and so colliding) element ids.
function pizzaSvgMarkup(
  ariaLabel: string | null,
  layersMarkup: string,
  includeDefs: boolean,
): string {
  const labelAttr =
    ariaLabel === null ? 'aria-hidden="true"' : `role="img" aria-label="${escapeHtml(ariaLabel)}"`;
  const defs = includeDefs
    ? `<defs>
      <radialGradient id="crust" cx="50%" cy="45%" r="55%">
        <stop offset="70%" stop-color="#e8b668"/>
        <stop offset="100%" stop-color="#c8873b"/>
      </radialGradient>
      <radialGradient id="dough" cx="50%" cy="45%" r="60%">
        <stop offset="0%" stop-color="#f6dcae"/>
        <stop offset="100%" stop-color="#eac184"/>
      </radialGradient>
      <clipPath id="cheeseClip">
        <circle cx="160" cy="160" r="115"/>
      </clipPath>
    </defs>`
    : '';

  return `<svg viewBox="0 0 320 320" ${labelAttr}>
    ${defs}
    <circle cx="160" cy="160" r="150" fill="url(#crust)"/>
    <circle cx="160" cy="160" r="132" fill="url(#dough)"/>
    ${layersMarkup}
  </svg>`;
}

function paintResultDashboard(
  shell: Shell,
  config: GameConfig,
  state: GameState,
  campaign: CampaignProgress,
  today: string,
): void {
  if (shell.pizza.dataset['result'] === 'shown') return;
  const verdict = state.verdict;
  if (verdict === null) return;

  const completion = completedOrderForDay(campaign, today, config.ticketIndex);
  shell.pizza.innerHTML = dailyResultMarkup(
    config.ticketIndex,
    verdict.score,
    verdict.correctCount,
    verdict.total,
    verdict.passMark,
    completion !== null && verdict.correctCount === 4,
    verdict.mistakes.map((mistake) =>
      `<li>${escapeHtml(labelOf(config, mistake.chosen))} → ${escapeHtml(labelOf(config, mistake.wanted))}</li>`,
    ).join(''),
  );
  shell.pizza.dataset['result'] = 'shown';
}

export function celebratePerfectOrder(shell: Shell): void {
  const result = shell.pizza.querySelector<HTMLElement>('.daily-result-perfect');
  if (result === null) return;
  playCelebrationSound();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const confetti = document.createElement('div');
  confetti.className = 'win-confetti';
  confetti.setAttribute('aria-hidden', 'true');
  const colours = ['#f8cb6b', '#e97658', '#72b4a0', '#fff1dc'];
  const score = result.querySelector('h2') ?? result;
  const bounds = score.getBoundingClientRect();
  const targetX = bounds.left + bounds.width / 2;
  const targetY = Math.max(24, Math.min(window.innerHeight - 24, bounds.top + bounds.height / 2));
  const originY = Math.min(window.innerHeight - 24, targetY + window.innerHeight * 0.23);
  const spread = Math.min(result.clientWidth * 0.3, 140);
  confetti.innerHTML = Array.from({ length: 48 }, (_, index) => {
    const side = index % 2 === 0 ? 1 : -1;
    const originX = side === 1 ? -12 : window.innerWidth + 12;
    const travelX = targetX + ((index * 17) % 100 / 100 - 0.5) * spread * 2 - originX;
    const travelY = targetY + ((index * 23) % 80 - 40) - originY;
    return `<i style="--origin-x:${originX}px;--origin-y:${originY}px;--travel-x:${travelX}px;--travel-y:${travelY}px;--delay:${(index % 6) * 0.018}s;--spin:${side * (360 + index * 13)}deg;--colour:${colours[index % colours.length]}"></i>`;
  }).join('');
  document.body.append(confetti);
  window.setTimeout(() => confetti.remove(), 1800);
}

export function paintDailyCompletion(shell: Shell, completion: PerfectOrder): void {
  button('try-again').hidden = true;
  stopKitchenMusic();
  const story = DAILY_STORIES[completion.ticketIndex];
  const customer = story?.customer ?? 'Today’s customer';
  setDailyOrder(shell, customer);
  shell.root.querySelector('.stage')?.classList.add('daily-finished');
  shell.ticket.hidden = true;
  shell.panels.hidden = true;
  shell.status.hidden = true;
  shell.telemetry.hidden = true;
  shell.verdict.hidden = true;
  banner(shell, '', 'neutral');
  shell.pizza.innerHTML = dailyResultMarkup(completion.ticketIndex, completion.score, 4, 4, 20, true, '');
  shell.pizza.dataset['result'] = 'shown';
}

function openDailyCinema(scope: HTMLElement): void {
  const dialog = scope.querySelector<HTMLDialogElement>('.daily-cinema');
  if (dialog === null) return;
  dialog.oncancel = () => stopDailyStoryAudio();
  dialog.onclose = () => stopDailyStoryAudio();
  if (!dialog.open) dialog.showModal();
}

function startDailyCinema(scope: HTMLElement): void {
  const dialog = scope.querySelector<HTMLDialogElement>('.daily-cinema');
  if (dialog === null) return;
  const ticketIndex = Number(dialog.dataset['ticket']);
  const story = DAILY_STORIES[ticketIndex] ?? DAILY_STORIES[0]!;
  const frame = dialog.querySelector<HTMLElement>('.cinema-frame');
  const intro = dialog.querySelector<HTMLElement>('.cinema-intro');
  const ending = dialog.querySelector<HTMLElement>('.cinema-end');
  const subtitle = dialog.querySelector<HTMLElement>('[data-narration]');
  if (frame === null || intro === null || ending === null || subtitle === null) return;

  dialog.dataset['playing'] = 'false';
  void frame.offsetWidth;
  dialog.dataset['playing'] = 'true';
  intro.hidden = true;
  ending.hidden = true;

  const sound = playDailyStoryAudio(story.narration, (caption) => {
    subtitle.textContent = caption ?? '';
  });
  void enterDailyFullscreen(scope);
  void sound.then(() => {
    if (!dialog.open || dialog.dataset['playing'] !== 'true') return;
    dialog.dataset['playing'] = 'complete';
    ending.hidden = false;
  });
}

async function enterDailyFullscreen(scope: HTMLElement): Promise<void> {
  const dialog = scope.querySelector<HTMLDialogElement>('.daily-cinema');
  const control = dialog?.querySelector<HTMLButtonElement>('[data-story-action="fullscreen"]');
  if (dialog == null || control == null) return;
  if (document.fullscreenElement !== null) {
    await document.exitFullscreen().catch(() => undefined);
    control.setAttribute('aria-label', 'Enter fullscreen');
    control.title = 'Enter fullscreen';
    return;
  }

  try {
    await document.documentElement.requestFullscreen();
    control.setAttribute('aria-label', 'Exit fullscreen');
    control.title = 'Exit fullscreen';
  } catch {
    control.setAttribute('aria-label', 'Cinema fills this window');
    control.title = 'Cinema already fills this browser window';
  }
}

function closeDailyCinema(scope: HTMLElement): void {
  const dialog = scope.querySelector<HTMLDialogElement>('.daily-cinema');
  if (dialog === null) return;
  stopDailyStoryAudio();
  dialog.close();
  if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined);
}

function dailyResultMarkup(
  ticketIndex: number,
  score: number,
  correctCount: number,
  totalQuestions: number,
  passMark: number,
  storyUnlocked: boolean,
  mistakes: string,
): string {
  const story = DAILY_STORIES[ticketIndex] ?? DAILY_STORIES[0]!;
  return `
    <section class="daily-result${storyUnlocked ? ' daily-result-perfect' : ''}" aria-label="Daily order result">
      <header class="daily-score-head">
        ${storyUnlocked ? '<div class="daily-win-seal" aria-hidden="true">&#9733;</div>' : ''}
        <p class="daily-score-kicker">${storyUnlocked ? 'PERFECT ORDER' : 'ORDER COMPLETE'}</p>
        ${storyUnlocked ? '<p class="daily-win-title">A little pizza perfection.</p><p class="daily-win-message">Every topping right. A story earned.</p>' : ''}
        <h2>${score}<span> / ${passMark} points</span></h2>
        <p class="daily-score-detail">${correctCount}/${totalQuestions} correct · 5 points per answer · hints do not reduce points</p>
        ${mistakes === '' ? '' : `<ul class="daily-mistakes">${mistakes}</ul>`}
      </header>
      ${storyUnlocked
        ? `<dialog class="daily-cinema" data-ticket="${ticketIndex}" aria-label="Animated story for ${escapeHtml(story.customer)}">
            <div class="cinema-frame">
              ${dailyStorySvg(ticketIndex)}
              <span class="film-progress" aria-hidden="true"></span>
              <div class="cinema-controls">
                <button type="button" class="cinema-icon" data-story-action="fullscreen" aria-label="Enter fullscreen" title="Enter fullscreen">${fullscreenIcon()}</button>
                <button type="button" class="cinema-icon" data-story-action="close" aria-label="Close story" title="Close story">×</button>
              </div>
              <div class="cinema-dialogue" aria-live="polite" aria-atomic="true"><strong class="narrator-label">NARRATION</strong><p data-narration></p></div>
              <div class="cinema-intro"><button type="button" class="cinema-play" data-story-action="play">Play story with sound</button></div>
              <div class="cinema-end" hidden><button type="button" class="cinema-play" data-story-action="replay">Replay story with sound</button><button type="button" class="cinema-done" data-story-action="close">Done</button></div>
            </div>
          </dialog>
          <p class="daily-story-reward">You made ${escapeHtml(story.customer.split(',')[0]!)}'s day. See what happens next.</p>
          <button type="button" class="daily-watch" data-daily-action="watch"><span aria-hidden="true">&#9654;</span> View the video</button>
          <p class="daily-tomorrow">Play today's order again, or come back tomorrow for a different order and story.</p>`
        : `<p class="daily-story-lock">Get 4/4 correct to unlock today's story.</p>`}
      <button type="button" class="daily-retry" data-daily-action="retry">Try again</button>
    </section>`;
}

function dailyStorySvg(ticketIndex: number): string {
  const story = DAILY_STORIES[ticketIndex] ?? DAILY_STORIES[0]!;
  const skyId = `story-sky-${ticketIndex}`;
  return `<svg class="daily-film-art" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="${skyId}" x2="0" y2="1"><stop stop-color="${story.sky}"/><stop offset="1" stop-color="#35262b"/></linearGradient>
      <linearGradient id="story-window-${ticketIndex}" x2="0" y2="1"><stop stop-color="${story.accent}"/><stop offset="1" stop-color="#df8053"/></linearGradient>
      <radialGradient id="story-glow-${ticketIndex}"><stop stop-color="${story.accent}" stop-opacity=".9"/><stop offset="1" stop-color="${story.accent}" stop-opacity="0"/></radialGradient>
    </defs>
    <g class="film-shot film-shot-home">
      <rect width="640" height="360" fill="url(#${skyId})"/>
      <circle cx="494" cy="84" r="100" fill="url(#story-glow-${ticketIndex})"/>
      <circle cx="494" cy="84" r="28" fill="${story.accent}" opacity=".8"/>
      <path d="M0 267h640v93H0z" fill="#3d3031"/>
      <path d="M68 45h222v183H68z" fill="#49393a" stroke="#d7b887" stroke-width="8"/>
      <path d="M80 57h198v159H80z" fill="url(#story-window-${ticketIndex})"/>
      <path d="M179 57v159M80 137h198" stroke="#e9d4ad" stroke-width="7" opacity=".72"/>
      <path d="M0 247q180-40 350 0t290 0v20H0z" fill="#7f6752"/>
      <path d="M356 247h178l36 12H330z" fill="#b2744b"/><path d="M380 260v54m129-54v54" stroke="#40302c" stroke-width="10"/>
      ${storyPerson(424, 174, story, 'customer-person home-person')}
      ${storyPerson(548, 190, story.companion, 'companion-person home-companion')}
      <path d="M103 198q20-18 40 0m-20-20v40" stroke="#fff0c8" stroke-width="4" opacity=".55"/>
    </g>
    <g class="film-shot film-shot-street">
      <rect width="640" height="360" fill="url(#${skyId})"/>
      <circle cx="515" cy="75" r="118" fill="url(#story-glow-${ticketIndex})"/>
      <path d="M0 225h110V94h88v131h68V62h105v163h73V115h80v110h116v135H0z" fill="#40363c" opacity=".92"/>
      <path d="M0 276h640v84H0z" fill="#2b252b"/>
      <path d="M30 328h115m52 0h115m52 0h115m52 0h82" stroke="#e7c27d" stroke-width="5" stroke-dasharray="30 22" opacity=".65"/>
      <path d="M471 133v142m-20-122h40m-20-33v-20" stroke="#ddb678" stroke-width="7"/>
      <circle cx="471" cy="93" r="30" fill="${story.accent}" opacity=".75"/>
      ${storyPerson(250, 189, story, 'customer-person street-person')}
      ${storyPerson(328, 189, story.companion, 'companion-person street-companion')}
      <path d="M214 278q37-15 76 0" stroke="#dfa861" stroke-width="3" stroke-dasharray="6 9" fill="none" opacity=".7"/>
    </g>
    <g class="film-shot film-shot-table">
      <rect width="640" height="360" fill="#4c3335"/>
      <path d="M0 0h640v238H0z" fill="#68464a"/>
      <path d="M0 240h640v120H0z" fill="#392b2c"/>
      <path d="M76 45h186q24 0 24 24v112H76z" fill="#2f3037" stroke="#d2a976" stroke-width="8"/>
      <path d="M88 57h174v112H88z" fill="url(#story-window-${ticketIndex})" opacity=".88"/>
      <path d="M160 57v112m-72-55h174" stroke="#f3d9aa" stroke-width="6" opacity=".72"/>
      <circle cx="452" cy="74" r="80" fill="url(#story-glow-${ticketIndex})"/>
      <path d="M452 0v53" stroke="#d7b887" stroke-width="4"/><path d="M420 54h64l-12 38h-40z" fill="${story.accent}"/>
      <path d="M205 249h264l-30 20H235z" fill="#b9794f"/><path d="M239 269v66m197-66v66" stroke="#493235" stroke-width="11"/>
      <ellipse cx="338" cy="244" rx="77" ry="17" fill="#e5c28a"/><ellipse cx="338" cy="241" rx="64" ry="11" fill="#d35439"/>
      <circle cx="305" cy="238" r="7" fill="#f1d78c"/><circle cx="346" cy="237" r="7" fill="#f1d78c"/><circle cx="373" cy="245" r="7" fill="#5f7c4c"/>
      ${storyPerson(173, 191, story, 'customer-person table-person')}
      ${storyPerson(505, 191, story.companion, 'companion-person table-person')}
      <path d="M306 218q15-24 30 0m-11-3q15-24 30 0" stroke="#fff0c8" stroke-width="4" fill="none" opacity=".7"/>
    </g>
  </svg>`;
}

function storyPerson(
  x: number,
  y: number,
  colors: { readonly outfit: string; readonly skin: string; readonly hair: string },
  className: string,
): string {
  return `<g class="film-person ${className}" transform="translate(${x} ${y})">
    <path d="M-24 34q24-18 48 0l17 62h-82z" fill="${colors.outfit}"/>
    <path d="M-14 91h12v33h-12zm17 0h12v33H3z" fill="#342c31"/>
    <path d="M-24 43l-18 36m66-36 18 31" stroke="${colors.skin}" stroke-width="10" stroke-linecap="round"/>
    <ellipse cx="0" cy="0" rx="19" ry="23" fill="${colors.skin}"/>
    <path d="M-19-4q-3-25 20-25 24 0 19 29L7-12-5-7-15 2z" fill="${colors.hair}"/>
    <circle cx="-7" cy="2" r="2" fill="#34251e"/><circle cx="7" cy="2" r="2" fill="#34251e"/>
    <path d="M-5 12q5 4 10 0" stroke="#8d4e3b" stroke-width="2" fill="none" stroke-linecap="round"/>
  </g>`;
}

function renderLayer(
  ingredient: Ingredient,
  position: number,
  delaySlot: number,
): string {
  const delay = delaySlot * 70;

  if (ingredient.kind === 'sauce') {
    return `<circle class="layer sauce" cx="160" cy="160" r="126" fill="${ingredient.colour}" style="--delay:${delay}ms"/>`;
  }

  if (ingredient.kind === 'cheese') {
    const mottle = scatter(`${ingredient.id}-mottle`, 9)
      .map(
        (point) =>
          `<circle cx="${point.x}" cy="${point.y}" r="${point.r * 2.1}" fill="${shade(ingredient.colour, 1.06)}" opacity="0.65"/>`,
      )
      .join('');

    return `<g class="layer cheese" clip-path="url(#cheeseClip)" style="--delay:${delay}ms">
      <circle cx="160" cy="160" r="115" fill="${ingredient.colour}"/>
      ${mottle}
    </g>`;
  }

  // The position is part of the seed so the same topping chosen twice does not
  // land in exactly the same places.
  const pieces = scatter(`${ingredient.id}-${position}`, 11)
    .map(
      (point, index) =>
        `<circle cx="${point.x}" cy="${point.y}" r="${point.r}" fill="${ingredient.colour}" stroke="${shade(ingredient.colour, 0.72)}" stroke-width="1.5" style="--delay:${delay + index * 24}ms"/>`,
    )
    .join('');

  return `<g class="layer topping">${pieces}</g>`;
}

/**
 * Deterministic scatter: the same seed always lands in the same spots, so a
 * repainted state is pixel-identical. No Math.random anywhere.
 */
function scatter(
  seed: string,
  count: number,
): readonly { x: number; y: number; r: number }[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  const next = (): number => {
    hash ^= hash << 13;
    hash >>>= 0;
    hash ^= hash >> 17;
    hash ^= hash << 5;
    hash >>>= 0;
    return hash / 4294967296;
  };

  const points: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = next() * Math.PI * 2;
    const radius = Math.sqrt(next()) * 104;
    points.push({
      x: Math.round((160 + Math.cos(angle) * radius) * 10) / 10,
      y: Math.round((160 + Math.sin(angle) * radius) * 10) / 10,
      r: Math.round((7 + next() * 5) * 10) / 10,
    });
  }
  return points;
}

/** Multiplies a #rrggbb colour's channels, clamped. Used for edges and mottling. */
function shade(colour: string, factor: number): string {
  const value = colour.replace('#', '');
  const channels = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(value.slice(offset, offset + 2), 16);
    return Math.max(0, Math.min(255, Math.round(channel * factor)));
  });
  return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/* --------------------------------------------------------- verdict  */

function paintVerdict(shell: Shell, config: GameConfig, state: GameState): void {
  const verdict = state.verdict;

  if (verdict === null) {
    shell.verdict.hidden = true;
    shell.verdict.innerHTML = '';
    return;
  }

  if (!shell.verdict.hidden) return;

  const pips = config.questions
    .map((question, index) => {
      const given = state.answers[index];
      if (given === undefined) return '<span class="pip missed">○</span>';
      const missed = verdict.mistakes.some((mistake) => mistake.question === question.id);
      return missed
        ? '<span class="pip wrong">✕</span>'
        : '<span class="pip right">★</span>';
    })
    .join('');

  const misses = verdict.mistakes
    .map(
      (mistake) => `
        <li>
          <span class="miss-prompt">“${escapeHtml(mistake.prompt)}”</span>
          <span class="miss-detail">you put ${escapeHtml(labelOf(config, mistake.chosen))}, they wanted ${escapeHtml(labelOf(config, mistake.wanted))}</span>
        </li>`,
    )
    .join('');

  shell.verdict.className = `verdict-card ${verdict.passed ? 'pass' : 'fail'}`;
  shell.verdict.innerHTML = `
    <div class="verdict-head">
      <p class="stamp">${verdict.passed ? 'PASS' : 'FAIL'}</p>
      <div class="verdict-score">
        <p class="score-value">${verdict.score}<span>/${verdict.passMark}</span></p>
        <p class="score-note">${verdict.correctCount} of ${verdict.total} right · 5 points each</p>
      </div>
      <p class="pips" aria-label="${verdict.correctCount} of ${verdict.total} correct">${pips}</p>
    </div>
    <p class="headline">${escapeHtml(verdict.headline)}</p>
    ${misses === '' ? '' : `<ul class="misses">${misses}</ul>`}
  `;
  shell.verdict.hidden = false;
}

/* ---------------------------------------------------------- panels  */

function paintPanels(shell: Shell, config: GameConfig, state: GameState): void {
  const panels = panelsFor(config, state);
  const signature = panels
    .map((panel) => `${panel.id}:${panel.buttons.map((b) => b.label).join('|')}`)
    .join('//');

  if (shell.panels.dataset['signature'] !== signature) {
    shell.panels.innerHTML = panels.map(renderPanel).join('');
    shell.panels.dataset['signature'] = signature;
  }

  const placed = new Set<string>(state.layers.map((layer) => layer.ingredient));

  for (const panel of panels) {
    const scope = shell.panels.querySelector(`.panel-${panel.id}`);
    if (scope === null) continue;

    setText(scope, '.panel-title', panel.title);
    setText(scope, '.panel-subtitle', panel.subtitle);
    if (panel.prompt !== null) setText(scope, '.prompt', `“${panel.prompt}”`);

    const hintNode = scope.querySelector<HTMLElement>('.hint-reveal');
    if (hintNode !== null) {
      hintNode.hidden = panel.hintReveal === null;
      if (panel.hintReveal !== null) {
        setText(scope, '.hint-reveal', `Hint: it is ${panel.hintReveal}.`);
      }
    }

    const elements = scope.querySelectorAll<HTMLButtonElement>('button[data-action]');

    panel.buttons.forEach((entry, index) => {
      const element = elements[index];
      if (element === undefined) return;

      const spent =
        entry.action.type === 'place' && placed.has(entry.action.ingredient);

      element.classList.toggle('spent', spent);

      // A blocked button stays disabled even while the game is playable.
      if (spent) {
        element.dataset['blocked'] = 'spent';
      } else if (entry.disabled === true) {
        element.dataset['blocked'] = 'locked';
      } else {
        delete element.dataset['blocked'];
      }

      const hint = spent ? 'on the pizza' : entry.hint;
      setText(element, '.chip-hint', hint);
      if (element.title !== hint) element.title = hint;
    });
  }
}

function renderPanel(panel: Panel): string {
  const buttons = panel.buttons
    .map((entry) => {
      const payload = escapeHtml(JSON.stringify(entry.action));
      const ingredient =
        entry.action.type === 'place'
          ? ` data-ingredient="${escapeHtml(entry.action.ingredient)}"`
          : '';
      const chipClass = entry.action.type === 'request-hint' ? 'chip chip-hint-button' : 'chip';
      return `
        <button type="button" class="${chipClass}"
                data-action="${payload}"${ingredient}
                title="${escapeHtml(entry.hint)}">
          <span class="chip-label">${escapeHtml(entry.label)}</span>
          <span class="chip-hint">${escapeHtml(entry.hint)}</span>
        </button>`;
    })
    .join('');

  const prompt =
    panel.prompt === null
      ? ''
      : `<p class="prompt">“${escapeHtml(panel.prompt)}”</p>`;

  const hintReveal = `<p class="hint-reveal" hidden>${
    panel.hintReveal === null ? '' : escapeHtml(`Hint: it is ${panel.hintReveal}.`)
  }</p>`;

  return `
    <div class="panel panel-${panel.id}">
      <h2>
        <span class="panel-title">${escapeHtml(panel.title)}</span>
        <span class="panel-subtitle">${escapeHtml(panel.subtitle)}</span>
      </h2>
      ${prompt}
      ${hintReveal}
      <div class="chips">${buttons}</div>
    </div>
  `;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function describe(config: GameConfig, state: GameState): string {
  if (state.layers.length === 0) return 'An empty pizza base seen from above.';
  const names = state.layers.map((layer) => labelOf(config, layer.ingredient));
  return `A pizza seen from above with ${names.join(', ')}.`;
}

function button(id: string): HTMLButtonElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`missing button #${id}`);
  }
  return element;
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`missing element #${id}`);
  return element;
}

function setMeta(scope: HTMLElement, key: string, value: string): void {
  const node = scope.querySelector(`[data-meta="${key}"]`);
  if (node !== null && node.textContent !== value) node.textContent = value;
}

function setText(scope: Element, selector: string, value: string): void {
  const node = scope.querySelector(selector);
  if (node !== null && node.textContent !== value) node.textContent = value;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fullscreenIcon(): string {
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function characterAvatar(character: (typeof CHARACTERS)[number]): string {
  const hair = character.gender === 'girl'
    ? `<path d="M24 37c-2-20 8-29 24-29s26 11 24 30l-5 10H29z" fill="${character.hair}"/><circle cx="25" cy="42" r="8" fill="${character.hair}"/><circle cx="71" cy="42" r="8" fill="${character.hair}"/>`
    : `<path d="M27 39c-2-19 7-30 21-30 16 0 25 12 23 30l-7-5-3-10-10 5-12-2-6 12z" fill="${character.hair}"/>`;
  return `<svg viewBox="0 0 96 96" aria-hidden="true" focusable="false">
    <circle cx="48" cy="48" r="46" fill="${character.accent}"/>
    <path d="M17 91c2-17 13-27 31-27s29 10 31 27" fill="#fff1dc"/>
    ${hair}
    <ellipse cx="48" cy="43" rx="19" ry="22" fill="#d99a70"/>
    <path d="M32 29c1-14 8-19 16-19s15 5 16 19c-6-4-10-5-16-5s-10 1-16 5" fill="${character.hair}"/>
    <circle cx="41" cy="43" r="1.7" fill="#34251e"/><circle cx="55" cy="43" r="1.7" fill="#34251e"/>
    <path d="M43 53q5 4 10 0" fill="none" stroke="#8d4e3b" stroke-width="2" stroke-linecap="round"/>
    <path d="M35 21c-1-8 5-13 13-13s14 5 13 13z" fill="#fffaf0"/>
    <path d="M32 21h32v5H32z" fill="#e9dfce"/>
  </svg>`;
}
