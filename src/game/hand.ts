import { gameplay, params } from '../sim/params';
import type { Tool } from '../sim/tools';

/** A point or direction on the sandbox in metres: x across, y along it from the tap end. */
export type Vec2 = { x: number; y: number };

export type Team = 'sand' | 'water';

/**
 * A player's floating hand: a body and a fingertip. Each step the body chases the pointer with
 * limited speed and acceleration, slowing down in time to stop on it. The fingertip is where the
 * hand works: within arm's reach (`gameplay.armReach`) of the body it is the pointer itself, so
 * fine work feels direct; further out it waits on the reach ring, on the line to the pointer, while
 * the body runs. Both stay over the sandbox, except that they can go up to `gameplay.tapZone`
 * beyond the top edge, where the tap is.
 */
export class Hand {
  /** The body. The camera follows it. */
  pos: Vec2;
  vel: Vec2 = { x: 0, y: 0 };
  /** The fingertip, where the hand works. */
  tip: Vec2;

  constructor(readonly team: Team, start: Vec2) {
    this.pos = { ...start };
    this.tip = { ...start };
  }

  /**
   * The old tool this hand uses until the soft brushes replace the tools (fluent controls plan,
   * Task 3): the sand hand carries sand, the water hand fills at the tap and splashes elsewhere.
   */
  get tool(): Tool {
    if (this.team === 'sand') return 'carry';
    return this.tip.y < 0 ? 'fill' : 'splash';
  }

  /** Moves the body one step towards `pointer`, then puts the fingertip as close to it as the arm reaches. */
  update(pointer: Vec2, dt: number): void {
    this.chase(pointer, dt);
    const reach = gameplay.armReach;
    let dx = pointer.x - this.pos.x;
    let dy = pointer.y - this.pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist > reach) {
      dx *= reach / dist;
      dy *= reach / dist;
      this.tip = { x: this.pos.x + dx, y: this.pos.y + dy };
    } else {
      // Exactly the pointer, without rounding through the body.
      this.tip = { x: pointer.x, y: pointer.y };
    }
    const [x, y] = inside(this.tip);
    this.tip = { x, y };
  }

  private chase(target: Vec2, dt: number): void {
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
    const [x, y] = inside(this.pos);
    if (x !== this.pos.x) this.vel.x = 0;
    if (y !== this.pos.y) this.vel.y = 0;
    this.pos.x = x;
    this.pos.y = y;
  }
}

/** The nearest point to `p` over the sandbox or the tap zone. */
function inside(p: Vec2): [number, number] {
  const width = params.gridWidth * params.cellSize;
  const length = params.gridHeight * params.cellSize;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return [clamp(p.x, 0, width), clamp(p.y, -gameplay.tapZone, length)];
}
