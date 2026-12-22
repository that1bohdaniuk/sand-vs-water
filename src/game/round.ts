import { gameplay } from '../sim/params';
import type { Team } from './hand';
import { Sluice } from './sluice';
import { sourceRate, Targets, type TargetSample, type TargetState } from './targets';

export type Phase = 'build' | 'flood' | 'result';

/** The two groups of players. Each plays one team per round; they swap after every round. */
export type Side = 'A' | 'B';

/**
 * One round after another (design spec, "How a round plays"): the sand team builds for
 * `buildTime`, then the water team attacks for `floodTime`. Water wins the moment `ruinedToWin`
 * of the three targets are ruined; otherwise sand wins when the flood ends. The result shows for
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
  targets = new Targets();
  readonly sluice = new Sluice();
  /** Seconds into the flood when the sluice was opened, or null. */
  sluiceOpenedAt: number | null = null;
  /** Seconds into the flood when each target was ruined, or null. */
  ruinedAt: Record<TargetState['kind'], number | null> = { field: null, well: null, house: null };

  constructor(private readonly onNewRound?: (round: Round) => void) {}

  /** Whether a team's tools work now: water waits during the build, and nobody plays on after the result. */
  toolsActive(team: Team): boolean {
    if (this.phase === 'build') return team === 'sand';
    return this.phase === 'flood';
  }

  /** Seconds since the flood began, or null outside it. */
  get floodTime(): number | null {
    return this.phase === 'flood' ? Math.max(0, gameplay.floodTime - this.timeLeft) : null;
  }

  /** Litres per second the source pours now: the flood's waves, and nothing outside the flood. */
  sourceRate(): number {
    return this.floodTime === null ? 0 : sourceRate(this.floodTime);
  }

  /** Litres per second the sluice's spring adds to its chamber now. */
  springRate(): number {
    return this.phase === 'flood' ? gameplay.springRate : 0;
  }

  /** One step of someone working the sluice's gate, or nobody. True the moment it opens; it only does in the flood. */
  workGate(held: boolean, dt: number): boolean {
    if (this.sluice.state === 'open') return false;
    if (!held || this.floodTime === null) {
      this.sluice.release();
      return false;
    }
    this.sluice.hold(dt);
    if (this.sluice.progress < 1) return false;
    this.sluiceOpenedAt = this.floodTime;
    return true;
  }

  /** Advances the clock by `dt` seconds, with this measured on the targets. */
  update(dt: number, sample: TargetSample): void {
    if (this.phase === 'flood') {
      for (const t of this.targets.update(sample, dt)) if (t.ruined) this.ruinedAt[t.kind] ??= this.floodTime;
      if (this.targets.ruined >= gameplay.ruinedToWin) {
        this.finish('water');
        return;
      }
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
    this.targets = new Targets();
    this.sluice.reset();
    this.sluiceOpenedAt = null;
    this.ruinedAt = { field: null, well: null, house: null };
    this.timeLeft = gameplay.buildTime;
    this.onNewRound?.(this);
  }
}
