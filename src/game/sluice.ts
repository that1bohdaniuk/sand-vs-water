import { gameplay } from '../sim/params';
import type { Action } from './gesture';
import type { Team } from './hand';

/**
 * The sluice's gate (design spec, "Sluice"): it opens after `gameplay.gateHoldTime` seconds of
 * holding without letting go, and then stays open until `reset`.
 */
export class Sluice {
  state: 'closed' | 'open' = 'closed';
  private held = 0;

  /** How far this try has come, 0 to 1. */
  get progress(): number {
    return this.state === 'open' ? 1 : Math.min(1, this.held / gameplay.gateHoldTime);
  }

  /** Someone worked the gate for `dt` seconds. */
  hold(dt: number): void {
    if (this.state === 'open') return;
    this.held += dt;
    if (this.held >= gameplay.gateHoldTime - 1e-9) this.state = 'open';
  }

  /** Nobody works it now: the next try starts over. */
  release(): void {
    this.held = 0;
  }

  reset(): void {
    this.state = 'closed';
    this.held = 0;
  }
}

/** Whether a hand works a gate across the strip at `gateY` metres: a water hand shoving (Shift + right) within its brush of it. */
export function atGate(team: Team, action: Action | undefined, gateY: number): boolean {
  return team === 'water' && action?.kind === 'shove' && Math.abs(action.to.y - gateY) <= gameplay.brushRadius;
}
