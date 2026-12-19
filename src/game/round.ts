import { gameplay } from '../sim/params';
import type { Team } from './hand';

export type Phase = 'build' | 'flood' | 'result';

/** The two groups of players. Each plays one team per round; they swap after every round. */
export type Side = 'A' | 'B';

/**
 * One round after another (design spec, "How a round plays"): the sand team builds for
 * `buildTime`, then the water team attacks for `floodTime`. Water wins the moment `winLiters`
 * have crossed the far end; otherwise sand wins when the flood ends. The result shows for
 * `resultTime`, then the sides swap teams and the next round starts on a fresh sandbox
 * (`onNewRound`).
 */
export class Round {
  phase: Phase = 'build';
  timeLeft = gameplay.buildTime;
  winner?: Team;
  number = 1;
  sides: Record<Side, Team> = { A: 'sand', B: 'water' };
  score: Record<Side, number> = { A: 0, B: 0 };

  constructor(private readonly onNewRound?: (round: Round) => void) {}

  /** Whether a team's tools work now: water waits during the build, and nobody plays on after the result. */
  toolsActive(team: Team): boolean {
    if (this.phase === 'build') return team === 'sand';
    return this.phase === 'flood';
  }

  /**
   * Litres per second the source pours now: `sourceRate` through the build and the result, rising
   * in a straight line through the flood to `sourceRateEnd` at its end.
   */
  sourceRate(): number {
    if (this.phase !== 'flood') return gameplay.sourceRate;
    const done = Math.min(1, Math.max(0, 1 - this.timeLeft / gameplay.floodTime));
    return gameplay.sourceRate + (gameplay.sourceRateEnd - gameplay.sourceRate) * done;
  }

  /** Advances the clock by `dt` seconds, with `goalLiters` past the far end so far. */
  update(dt: number, goalLiters: number): void {
    if (this.phase === 'flood' && goalLiters >= gameplay.winLiters) {
      this.finish('water');
      return;
    }
    this.timeLeft -= dt;
    if (this.timeLeft > 1e-9) return;
    if (this.phase === 'build') {
      this.phase = 'flood';
      this.timeLeft += gameplay.floodTime;
    } else if (this.phase === 'flood') {
      this.finish('sand');
    } else {
      this.next();
    }
  }

  private finish(winner: Team): void {
    this.phase = 'result';
    this.winner = winner;
    this.timeLeft = gameplay.resultTime;
    const side = (Object.keys(this.sides) as Side[]).find((s) => this.sides[s] === winner)!;
    this.score[side] += 1;
  }

  private next(): void {
    this.number += 1;
    this.sides = { A: this.sides.B, B: this.sides.A };
    this.phase = 'build';
    this.winner = undefined;
    this.timeLeft = gameplay.buildTime;
    this.onNewRound?.(this);
  }
}
