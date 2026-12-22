import { gameplay, strip } from '../sim/params';
import type { Team, Vec2 } from './hand';
import type { TargetLayout } from './targets';

/** A shovel's blade: its middle (metres), the direction it runs along (radians from x towards y), and what it is doing. */
export type Shovel = { id: number; pos: Vec2; angle: number; state: 'rack' | 'held' | 'planted' | 'fallen' };

/** What shovels need from the simulator: how high the sand is, and barriers. */
export type ShovelWorld = {
  surfaceHeightAt(at: Vec2): number | Promise<number>;
  setBarrier(id: number, from: Vec2, to: Vec2, top: number): void;
  clearBarrier(id: number): void;
};

export const shovelCount = 4;

/** Dragged less than this (metres) between pressing and letting go, planting is a tap. */
const tapLength = 0.1;
/** How quickly the drawn lean follows the load, seconds. */
const leanTime = 0.1;

/** The ends of a blade standing at `pos` along `angle`. */
export function plateEnds(pos: Vec2, angle: number): [Vec2, Vec2] {
  const [dx, dy] = [(Math.cos(angle) * gameplay.shovelWidth) / 2, (Math.sin(angle) * gameplay.shovelWidth) / 2];
  return [{ x: pos.x - dx, y: pos.y - dy }, { x: pos.x + dx, y: pos.y + dy }];
}

/** How far `p` is from the segment from `a` to `b`. */
function distanceTo(p: Vec2, [a, b]: [Vec2, Vec2]): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** The part of a segment over the sandbox; its middle must be. */
function clipped([a, b]: [Vec2, Vec2]): [Vec2, Vec2] {
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const pull = (end: Vec2) => {
    const share = (from: number, to: number, size: number) => (to < 0 ? from / (from - to) : to > size ? (size - from) / (to - from) : 1);
    const t = Math.min(share(middle.x, end.x, strip.width), share(middle.y, end.y, strip.length));
    return { x: middle.x + (end.x - middle.x) * t, y: middle.y + (end.y - middle.y) * t };
  };
  return [pull(a), pull(b)];
}

/**
 * The four shovels and how sand hands use them (design spec, "Shovel"): left near one with an empty
 * hand picks it up; right plants it where it was pressed, across the way it is dragged (a tap keeps
 * the last angle). Planted, it is a barrier in the simulator, and it falls after `shovelTipTime`
 * seconds in a row under more than `shovelLimit` newtons.
 */
export class Shovels {
  list: Shovel[] = [];
  /** How many fell since the last reset. */
  tipped = 0;
  /** Per shovel: load over the limit, smoothed for drawing (sign: the side it leans to), and seconds above it. */
  private readonly strains = new Array<number>(shovelCount).fill(0);
  private readonly over = new Array<number>(shovelCount).fill(0);
  /** How high the sand was where each was planted, metres. */
  private readonly bases = new Array<number>(shovelCount).fill(0);
  /** Which shovel each hand holds, its buttons on the step before, and where it is planting. */
  private held = new Map<number, number>();
  private was = new Map<number, { left: boolean; right: boolean }>();
  private planting = new Map<number, { at: Vec2; surface?: number; released: boolean }>();

  /** `chamber`: how far from the top the sluice's chamber reaches, metres; no shovel stands in it. */
  constructor(private readonly world: ShovelWorld, private readonly targets?: TargetLayout, private readonly chamber = 0) {
    this.reset();
  }

  /** Puts every shovel back in the rack, side by side. */
  reset(): void {
    this.list.forEach((s) => this.world.clearBarrier(s.id));
    this.list = Array.from({ length: shovelCount }, (_, id) => ({
      id, pos: { x: gameplay.rackX, y: gameplay.rackY + 0.2 * id }, angle: 0, state: 'rack',
    }));
    this.tipped = 0;
    this.strains.fill(0);
    this.over.fill(0);
    this.held.clear();
    this.planting.clear();
  }

  heldBy(hand: number): Shovel | undefined {
    const id = this.held.get(hand);
    return id === undefined ? undefined : this.list[id];
  }

  /** The load on a shovel as a share of what tips it, -1 to 1; the sign is the side of its blade it leans to. */
  strain(id: number): number {
    return this.strains[id];
  }

  /** The elevation a planted shovel stands on, metres. */
  base(id: number): number {
    return this.bases[id];
  }

  /**
   * One step of a hand: its buttons, whether it is empty, and its fingertip. Returns whether the
   * hand is busy with a shovel, so that its buttons must not move sand too.
   */
  handle(hand: number, team: Team, input: { left: boolean; right: boolean; empty: boolean }, tip: Vec2): boolean {
    const before = this.was.get(hand) ?? { left: false, right: false };
    this.was.set(hand, { left: input.left, right: input.right });
    if (team !== 'sand') return false;
    const mine = this.heldBy(hand);
    if (!mine) {
      if (!input.left || before.left || input.right || !input.empty) return false;
      const near = this.nearest(tip);
      if (!near) return false;
      this.lift(near.id);
      near.state = 'held';
      near.pos = { ...tip };
      this.held.set(hand, near.id);
      return true;
    }
    if (input.right && !before.right) this.press(hand, tip);
    const plan = this.planting.get(hand);
    if (!plan) {
      mine.pos = { ...tip };
      return true;
    }
    if (plan.released) return true;
    // Dragging turns the blade across the way.
    mine.pos = { ...plan.at };
    const [dx, dy] = [tip.x - plan.at.x, tip.y - plan.at.y];
    if (Math.hypot(dx, dy) >= tapLength) mine.angle = Math.atan2(dy, dx) + Math.PI / 2;
    if (!input.right) {
      plan.released = true;
      this.finish(hand);
    }
    return true;
  }

  /** Stands shovel `id` at `pos` along `angle`, its top `shovelHeight` above `surface`. False if it can't stand there. */
  plant(id: number, pos: Vec2, angle: number, surface: number): boolean {
    if (!this.fits(id, pos, angle)) return false;
    const shovel = this.list[id];
    Object.assign(shovel, { pos: { ...pos }, angle, state: 'planted' });
    this.strains[id] = 0;
    this.over[id] = 0;
    this.bases[id] = surface;
    const [from, to] = clipped(plateEnds(pos, angle));
    this.world.setBarrier(id, from, to, surface + gameplay.shovelHeight);
    return true;
  }

  /** Takes shovel `id` out of the ground; it lies where it was. */
  lift(id: number): void {
    if (this.list[id].state === 'planted') this.world.clearBarrier(id);
    this.list[id].state = 'fallen';
    this.strains[id] = 0;
    this.over[id] = 0;
  }

  /** Advances by `dt` seconds with these loads on the shovels (newtons, signed). Returns the ones that fell. */
  update(loads: number[], dt: number): Shovel[] {
    return this.list.filter((s) => {
      if (s.state !== 'planted') return false;
      const share = (loads[s.id] ?? 0) / gameplay.shovelLimit;
      this.over[s.id] = Math.abs(share) > 1 ? this.over[s.id] + dt : 0;
      const shown = Math.min(1, Math.max(-1, share));
      this.strains[s.id] += (shown - this.strains[s.id]) * Math.min(1, dt / leanTime);
      if (this.over[s.id] < gameplay.shovelTipTime - 1e-9) return false;
      this.lift(s.id);
      // It lies on the side it was pushed to.
      this.strains[s.id] = Math.sign(share);
      this.tipped++;
      return true;
    });
  }

  private nearest(tip: Vec2): Shovel | undefined {
    const free = this.list
      .filter((s) => s.state !== 'held')
      .map((s) => ({ s, d: distanceTo(tip, plateEnds(s.pos, s.angle)) }))
      .filter(({ d }) => d <= gameplay.shovelGrab);
    return free.sort((a, b) => a.d - b.d)[0]?.s;
  }

  /** The hand presses to plant here: asks how high the sand is, which can take a moment. */
  private press(hand: number, tip: Vec2): void {
    const plan: { at: Vec2; surface?: number; released: boolean } = { at: { ...tip }, released: false };
    this.planting.set(hand, plan);
    const height = this.world.surfaceHeightAt({ ...tip });
    if (typeof height === 'number') plan.surface = height;
    else height.then((h) => { if (this.planting.get(hand) === plan) { plan.surface = h; this.finish(hand); } }, () => this.planting.delete(hand));
  }

  /** Plants once the button is up and the height is known. Where it can't stand, it stays in the hand. */
  private finish(hand: number): void {
    const plan = this.planting.get(hand);
    const mine = this.heldBy(hand);
    if (!plan || !mine || !plan.released || plan.surface === undefined) return;
    this.planting.delete(hand);
    if (this.plant(mine.id, plan.at, mine.angle, plan.surface)) this.held.delete(hand);
  }

  /** Whether a blade can stand there: over the sandbox, not on another planted one, not on a target or in the chamber. */
  private fits(id: number, pos: Vec2, angle: number): boolean {
    if (pos.x < 0 || pos.x > strip.width || pos.y < 0 || pos.y > strip.length) return false;
    const mine = plateEnds(pos, angle);
    if (Math.min(mine[0].y, mine[1].y) < this.chamber) return false;
    for (const s of this.list) {
      if (s.id === id || s.state !== 'planted') continue;
      // End to end or crossing at the tips is fine; one's middle on the other is not.
      if (Math.min(distanceTo(pos, plateEnds(s.pos, s.angle)), distanceTo(s.pos, mine)) < gameplay.shovelGrab) return false;
    }
    if (!this.targets) return true;
    const { field, house, well } = this.targets;
    for (let k = 0; k <= 12; k++) {
      const p = { x: mine[0].x + ((mine[1].x - mine[0].x) * k) / 12, y: mine[0].y + ((mine[1].y - mine[0].y) * k) / 12 };
      if ([field, house].some((r) => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1)) return false;
      if (Math.hypot(p.x - well.x, p.y - well.y) < well.radius) return false;
    }
    return true;
  }
}
