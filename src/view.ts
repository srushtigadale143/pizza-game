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
import {
  labelOf,
  totalLayers,
  type GameAction,
  type GameConfig,
  type GameState,
  type Ingredient,
} from './models.js';
import { rowOutcomeFor } from './ticket.js';

export interface ViewHandles {
  readonly onAction: (action: GameAction) => void;
  readonly onStart: () => void;
  readonly onRestart: () => void;
  readonly onRetryLoad: () => void;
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
        <span class="label">Run</span>
        <code id="run-id">—</code>
      </div>
    </header>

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
        <button id="start" type="button" class="primary">Start the shift</button>
        <button id="restart" type="button" class="ghost">Try again</button>
        <button id="reload" type="button" class="ghost">Next customer</button>
      </div>
      <p id="telemetry" class="telemetry"></p>
    </footer>
  `;

  requireElement('start').addEventListener('click', handles.onStart);
  requireElement('restart').addEventListener('click', handles.onRestart);
  requireElement('reload').addEventListener('click', handles.onRetryLoad);

  const panels = requireElement('panels');
  panels.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>(
      'button[data-action]',
    );
    if (target === null || target.disabled) return;
    const action = JSON.parse(target.dataset['action'] ?? 'null') as GameAction | null;
    if (action !== null) handles.onAction(action);
  });

  return {
    root,
    ticket: requireElement('ticket'),
    pizza: requireElement('pizza'),
    panels,
    status: requireElement('status'),
    verdict: requireElement('verdict'),
    banner: requireElement('banner'),
    telemetry: requireElement('telemetry'),
  };
}

export function identify(shell: Shell, runId: string | null): void {
  void shell;
  requireElement('run-id').textContent = runId ?? '—';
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
    readonly canStart: boolean;
    readonly canRestart: boolean;
    readonly canRetry: boolean;
  },
): void {
  shell.panels
    .querySelectorAll<HTMLButtonElement>('button[data-action]')
    .forEach((element) => {
      element.disabled = !options.canPlay || element.dataset['blocked'] !== undefined;
    });

  button('start').hidden = !options.canStart;
  button('restart').hidden = !options.canRestart;
  button('reload').hidden = !options.canRetry;
}

/** The reload button doubles as a retry when a load has failed. */
export function reloadLabel(shell: Shell, label: string): void {
  void shell;
  button('reload').textContent = label;
}

/* ------------------------------------------------------------------ */
/* Loading and failure                                                 */
/* ------------------------------------------------------------------ */

export function paintLoading(shell: Shell): void {
  resetCaches(shell);
  shell.ticket.innerHTML = `<div class="skeleton"></div>`;
  shell.pizza.innerHTML = `<div class="loader" role="status"><span class="spinner" aria-hidden="true"></span><p>Calling the kitchen…</p></div>`;
  shell.panels.innerHTML = '';
  shell.verdict.hidden = true;
  banner(shell, 'Loading the shift…', 'neutral');
  text(shell, '');
  playable(shell, { canPlay: false, canStart: false, canRestart: false, canRetry: false });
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
    canStart: false,
    canRestart: keptSession,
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

export function paint(shell: Shell, config: GameConfig, state: GameState): void {
  requireElement('pizzeria').textContent = config.pizzeria;
  requireElement('tagline').textContent = `Order Ticket · ${config.customer}`;

  paintTicket(shell, config, state);
  paintPizza(shell, config, state);
  paintVerdict(shell, config, state);
  paintPanels(shell, config, state);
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

function paintPizza(shell: Shell, config: GameConfig, state: GameState): void {
  const baked = state.phase === 'baked';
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

  const layers = state.layers
    .map((layer) => {
      const ingredient = config.pantry.find((i) => i.id === layer.ingredient);
      return ingredient === undefined
        ? ''
        : renderLayer(ingredient, layer.position, layer.position);
    })
    .join('');

  shell.pizza.innerHTML = `
    <div class="pizza ${baked ? 'baked' : ''}">
      <svg viewBox="0 0 320 320" role="img" aria-label="${escapeHtml(describe(config, state))}">
        <defs>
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
        </defs>
        <circle cx="160" cy="160" r="150" fill="url(#crust)"/>
        <circle cx="160" cy="160" r="132" fill="url(#dough)"/>
        ${layers}
      </svg>
    </div>
  `;
  shell.pizza.dataset['layers'] = String(state.layers.length);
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
