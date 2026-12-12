/**
 * present.ts - pure, DOM-free view-decision helpers.
 *
 * Kept separate from app.ts, which calls boot() (DOM side effects) at
 * import time, so none of this can be unit tested the way rules.ts is:
 * by importing the compiled module directly and asserting on its return
 * values, no browser required.
 */

export type Tone = 'neutral' | 'good' | 'bad' | 'warn';

/**
 * Chooses how an action's outcome should read to the player. A rejection
 * is always bad; an accepted-but-empty-handed hint (unavailable, whether
 * from an invalid reply or a timeout) or a failed bake that had to fall
 * back is a shrug, not a win, so neither is painted the same colour as a
 * real success.
 */
export function toneFor(outcome: {
  readonly status: 'accepted' | 'rejected';
  readonly effect: string | null;
}): Tone {
  if (outcome.status === 'rejected') return 'bad';
  if (outcome.effect === 'hint-unavailable' || outcome.effect === 'bake-retry') return 'warn';
  return 'good';
}
