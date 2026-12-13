/**
 * The job state machine at the engine boundary: every move is checked against
 * @grabber/domain's JOB_TRANSITIONS before it is allowed to touch a store.
 */
import { JOB_TRANSITIONS, TERMINAL_JOB_STATES, canTransition, type JobState } from '@grabber/domain';

export class TransitionError extends Error {
  readonly from: JobState;
  readonly to: JobState;

  constructor(from: JobState, to: JobState) {
    super(`Illegal job transition ${from} -> ${to}`);
    this.name = 'TransitionError';
    this.from = from;
    this.to = to;
  }
}

export function assertTransition(from: JobState, to: JobState): void {
  if (!canTransition(from, to)) throw new TransitionError(from, to);
}

export function isTerminal(state: JobState): boolean {
  return TERMINAL_JOB_STATES.includes(state);
}

export function legalTargets(from: JobState): readonly JobState[] {
  return JOB_TRANSITIONS[from];
}
