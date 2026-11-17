/**
 * telemetry.ts - the single instrumented game event.
 *
 * One helper call per dispatched action, carrying the run id, the sequence
 * number, the action, whether it was accepted, and the before/after snapshot.
 * A collector failure is reported, never allowed to undo the action.
 */

import type { GameAction, GameState, RunId } from './models.js';

export interface StateSnapshot {
  readonly phase: GameState['phase'];
  readonly layers: number;
  readonly answered: number;
  readonly sequence: number;
}

export interface GameEvent {
  readonly name: 'pizza.action';
  readonly runId: RunId;
  readonly sequence: number;
  readonly action: GameAction;
  readonly acceptance: 'accepted' | 'rejected';
  /** The effect or rejection reason. Never says whether an answer was right. */
  readonly outcome: string;
  readonly before: StateSnapshot;
  readonly after: StateSnapshot;
  readonly at: string;
}

export interface DeliveryResult {
  readonly delivered: boolean;
  readonly detail: string;
}

export function snapshot(state: GameState): StateSnapshot {
  return {
    phase: state.phase,
    layers: state.layers.length,
    answered: state.answers.length,
    sequence: state.sequence,
  };
}

export async function recordEvent(
  endpoint: string,
  event: GameEvent,
  fetchImpl: typeof fetch = fetch,
): Promise<DeliveryResult> {
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });

    if (!response.ok) {
      return {
        delivered: false,
        detail: `collector answered ${response.status}`,
      };
    }

    return { delivered: true, detail: `run ${event.runId} seq ${event.sequence}` };
  } catch (error) {
    return {
      delivered: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
