import { gameplay, params } from '../sim/params';

/** A point or direction on the sandbox in metres: x across, y along it from the tap end. */
export type Vec2 = { x: number; y: number };

export type Team = 'sand' | 'water';

/**
 * A player's floating hand. Each step it chases its target (the pointer) with limited speed and
 * acceleration, slowing down in time to stop on the target. It stays over the sandbox, except that
 * it can go up to `gameplay.tapZone` beyond the top edge, where the tap is.
 */
export class Hand {
  pos: Vec2;
  vel: Vec2 = { x: 0, y: 0 };

  constructor(readonly team: Team, start: Vec2) {
    this.pos = { ...start };
  }

  update(target: Vec2, dt: number): void {
    const maxSpeed = gameplay.handMaxSpeed;
    const accel = gameplay.handAcceleration;
    const dx = target.x - this.pos.x;
    const dy = target.y - this.pos.y;
    const dist = Math.hypot(dx, dy);
    // The fastest speed from which the hand can still stop on the target. Braking at `accel` in
    // steps of dt covers v²/(2a) + v·dt/2, one half step more than braking continuously would.
    const half = (accel * dt) / 2;
    const stoppable = Math.sqrt(half * half + 2 * accel * dist) - half;
    const want = dist > 1e-9 ? Math.min(maxSpeed, stoppable, dist / dt) / dist : 0;
    let ax = dx * want - this.vel.x;
    let ay = dy * want - this.vel.y;
    const change = Math.hypot(ax, ay);
    if (change > accel * dt) {
      ax *= (accel * dt) / change;
      ay *= (accel * dt) / change;
    }
    this.vel.x += ax;
    this.vel.y += ay;
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.keepInside();
  }

  /** Stops the hand at the sides, the far end and the far side of the tap zone. */
  private keepInside(): void {
    const width = params.gridWidth * params.cellSize;
    const length = params.gridHeight * params.cellSize;
    const clamp = (v: number, lo: number, hi: number, axis: 'x' | 'y') => {
      if (v < lo || v > hi) this.vel[axis] = 0;
      return Math.min(hi, Math.max(lo, v));
    };
    this.pos.x = clamp(this.pos.x, 0, width, 'x');
    this.pos.y = clamp(this.pos.y, -gameplay.tapZone, length, 'y');
  }
}
