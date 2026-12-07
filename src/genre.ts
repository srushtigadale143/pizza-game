/**
 * genre.ts - the route this project implements.
 *
 * Pizza Maker: Order Ticket. The player lays the base by hand, then answers
 * four questions from the customer, each describing a topping rather than
 * naming it. The pizza bakes once the last question is answered.
 *
 * Two domain-action panels are exposed to the view: the pantry (place) during
 * the base, and the question (answer) during the quiz. The oven (bake) is
 * always available for sending it in early.
 */

import {
  currentQuestion,
  labelOf,
  type GameAction,
  type GameConfig,
  type GameState,
} from './models.js';

export const GENRE_ID = 'pizza-order-ticket' as const;

export const GENRE = {
  id: GENRE_ID,
  title: 'Pizza Maker',
  subtitle: 'Order Ticket',
  /** The endpoint that supplies the shift's configuration. */
  referenceEndpoint: '/api/orders/reference',
  /** The one legal way to learn an answer before the oven. */
  hintEndpoint: '/api/hint',
  /** Where a finished order is submitted for scoring. */
  bakeEndpoint: '/api/orders/bake',
  /** Where a recorded event is sent. */
  collectorEndpoint: '/api/events',
  summary:
    'Lay the sauce and the cheese, then work out what the customer is actually asking for. Five points a question, and only full marks leave the kitchen.',
} as const;

export type PanelId = 'pantry' | 'question' | 'ready' | 'oven';

export interface PanelButton {
  readonly action: GameAction;
  readonly label: string;
  readonly hint: string;
  /** True when the rules would reject this action in the current state. */
  readonly disabled?: boolean;
}

export interface Panel {
  readonly id: PanelId;
  readonly title: string;
  readonly subtitle: string;
  /** Shown above the buttons. The question prompt, during the quiz. */
  readonly prompt: string | null;
  /** The ingredient the spent hint named, only while its question is on the table. */
  readonly hintReveal: string | null;
  readonly buttons: readonly PanelButton[];
}

/**
 * Builds the domain-action panels for the state the player is actually in.
 * The view renders these; it never invents an action of its own.
 */
export function panelsFor(
  config: GameConfig,
  state: GameState,
): readonly Panel[] {
  return [actionPanel(config, state), ovenPanel(config, state)];
}

function actionPanel(config: GameConfig, state: GameState): Panel {
  const question = currentQuestion(config, state);

  if (question !== undefined) {
    const hintSpent = state.hint !== null;
    const hintPending = state.hintPending !== null;
    const hintButton: PanelButton = {
      action: { type: 'request-hint', question: question.id } as const,
      label: hintPending ? 'Hint…' : 'Hint',
      hint: hintSpent
        ? 'Already spent this shift.'
        : hintPending
          ? 'Asking the kitchen…'
          : 'Ask the kitchen for this answer. Once a shift.',
      disabled: hintSpent || hintPending,
    };

    return {
      id: 'question',
      title: `Question ${state.questionIndex + 1} of ${config.questions.length}`,
      subtitle: config.customer,
      prompt: question.prompt,
      hintReveal:
        state.hint !== null && state.hint.question === question.id
          ? labelOf(config, state.hint.ingredient)
          : null,
      buttons: [
        ...question.options.map((option) => ({
          action: { type: 'answer', question: question.id, option } as const,
          label: labelOf(config, option),
          hint: 'Put this one on.',
        })),
        hintButton,
      ],
    };
  }

  if (state.phase === 'ready' || state.phase === 'baking' || state.phase === 'baked') {
    return {
      id: 'ready',
      title: 'Order taken',
      subtitle: `${config.questions.length} of ${config.questions.length} answered`,
      prompt: readyPrompt(state.phase),
      hintReveal: null,
      buttons: [],
    };
  }

  const next = config.base[state.layers.length];

  return {
    id: 'pantry',
    title: 'Pantry',
    hintReveal: null,
    subtitle:
      next === undefined
        ? 'The base is laid'
        : `The ${labelOf(config, next).toLowerCase()} goes on next`,
    prompt: null,
    buttons: config.pantry.map((ingredient) => ({
      action: { type: 'place', ingredient: ingredient.id } as const,
      label: ingredient.label,
      hint: hintFor(ingredient.kind),
    })),
  };
}

function readyPrompt(phase: GameState['phase']): string {
  switch (phase) {
    case 'ready':
      return 'That is everything they asked for. Nothing is scored until it comes out of the oven.';
    case 'baking':
      return 'In the oven. Waiting to hear how it scored.';
    default:
      return 'The pizza has been served.';
  }
}

function ovenPanel(config: GameConfig, state: GameState): Panel {
  const total = config.questions.length;

  if (state.phase === 'baked') {
    return {
      id: 'oven',
      title: 'Oven',
      subtitle: 'Served',
      prompt: null,
      hintReveal: null,
      buttons: [
        {
          action: { type: 'bake' } as const,
          label: 'Bake the pizza',
          hint: 'This one is done. Try again, or take the next customer.',
          disabled: true,
        },
      ],
    };
  }

  if (state.phase === 'baking') {
    return {
      id: 'oven',
      title: 'Oven',
      subtitle: 'Baking…',
      prompt: null,
      hintReveal: null,
      buttons: [
        {
          action: { type: 'bake' } as const,
          label: 'Baking…',
          hint: 'Waiting to hear back from the oven.',
          disabled: true,
        },
      ],
    };
  }

  const ready = state.phase === 'ready';

  return {
    id: 'oven',
    title: 'Oven',
    subtitle: ready ? 'Everything is on' : `${total - state.answers.length} still to answer`,
    prompt: null,
    hintReveal: null,
    buttons: [
      {
        action: { type: 'bake' } as const,
        label: 'Bake the pizza',
        hint: ready
          ? 'Find out how the customer scores it.'
          : `Answer all ${total} questions first.`,
        disabled: !ready,
      },
    ],
  };
}

function hintFor(kind: 'sauce' | 'cheese' | 'topping'): string {
  switch (kind) {
    case 'sauce':
      return 'Spread this first.';
    case 'cheese':
      return 'Grate this straight after the sauce.';
    case 'topping':
      return 'The customer decides the toppings.';
  }
}
