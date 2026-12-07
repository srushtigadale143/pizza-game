/**
 * ticket.ts - what one row of the order ticket should show.
 *
 * Pure presentation logic, pulled out of view.ts: given a question, what the
 * player chose for it (if anything) and the verdict (if the pizza has
 * baked), decide the row's status and its note. No DOM anywhere here - view.ts
 * only ever paints whatever this returns.
 *
 * Same rule as everywhere else in this game: a status never says whether an
 * answer was right until a verdict exists.
 */

import {
  labelOf,
  type ChosenAnswer,
  type GameConfig,
  type Question,
  type Verdict,
} from './models.js';

/**
 * todo: not answered yet, no verdict.
 * answered: answered, no verdict - deliberately silent on whether it was right.
 * done: answered, verdict exists, and it was right.
 * missed: either never answered, or answered and verdict exists and it was wrong.
 */
export type RowStatus = 'todo' | 'answered' | 'done' | 'missed';

export interface RowOutcome {
  readonly status: RowStatus;
  /** What the row should say. Empty for an unanswered question before the bake. */
  readonly note: string;
}

export function rowOutcomeFor(
  config: GameConfig,
  question: Question,
  given: ChosenAnswer | undefined,
  verdict: Verdict | null,
): RowOutcome {
  if (verdict === null) {
    return given === undefined
      ? { status: 'todo', note: '' }
      : { status: 'answered', note: labelOf(config, given.chosen) };
  }

  if (given === undefined) {
    return { status: 'missed', note: 'never asked' };
  }

  const mistake = verdict.mistakes.find((candidate) => candidate.question === question.id);
  if (mistake === undefined) {
    return { status: 'done', note: labelOf(config, given.chosen) };
  }

  return {
    status: 'missed',
    note: `${labelOf(config, given.chosen)} → wanted ${labelOf(config, mistake.wanted)}`,
  };
}
