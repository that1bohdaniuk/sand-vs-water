import { beforeEach, describe, expect, it } from 'vitest';
import type { Vec2 } from '../../src/game/hand';
import { plateEnds, Shovels, type ShovelWorld } from '../../src/game/shovel';
import { targetLayout } from '../../src/game/targets';
import { gameplay, gameplayDefaults } from '../../src/sim/params';

const dt = 1 / 60;
const still = { left: false, right: false, empty: true };

/** Four shovels in a world whose sand surface is 0.3 m up; `set` records the barriers standing. */
function world(over: Partial<ShovelWorld> = {}) {
  const set = new Map<number, { from: Vec2; to: Vec2; top: number }>();
  const shovels = new Shovels({
    surfaceHeightAt: () => 0.3,
    setBarrier: (id, from, to, top) => set.set(id, { from, to, top }),
    clearBarrier: (id) => set.delete(id),
    ...over,
  }, targetLayout());
  /** One step of hand 0 (sand) with these buttons and this fingertip. */
  const hand = (tip: Vec2, buttons: Partial<typeof still> = {}, team: 'sand' | 'water' = 'sand', k = 0) =>
    shovels.handle(k, team, { ...still, ...buttons }, tip);
  const pickUp = (id: number, k = 0) => { const p = { ...shovels.list[id].pos }; hand(p, { left: true }, 'sand', k); hand(p, {}, 'sand', k); };
  /** Presses right at `from`, drags to `to` and lets go. */
  const plant = (from: Vec2, to: Vec2 = from, k = 0) => {
    hand(from, {}, 'sand', k);
    for (const p of [from, to]) hand(p, { right: true }, 'sand', k);
    hand(to, {}, 'sand', k);
  };
  return { shovels, set, hand, pickUp, plant };
}

beforeEach(() => { Object.assign(gameplay, gameplayDefaults); });

describe('shovels', () => {
  it('start as four in the rack on the left, clear of the targets, with no barrier', () => {
    const { shovels, set } = world();
    expect(shovels.list.map((s) => s.state)).toEqual(['rack', 'rack', 'rack', 'rack']);
    for (const s of shovels.list) {
      expect(s.pos.x).toBeLessThan(1);
      expect(s.pos.y).toBeGreaterThan(targetLayout().field.y1);
      expect(Math.abs(s.pos.y - 15)).toBeLessThan(1);
    }
    expect(set.size).toBe(0);
  });

  it('left near one with an empty hand picks up the nearest, and the hand does nothing else meanwhile', () => {
    const { shovels, hand } = world();
    const near = { x: shovels.list[2].pos.x, y: shovels.list[2].pos.y + 0.05 };
    expect(hand(near)).toBe(false);
    expect(hand(near, { left: true })).toBe(true);
    expect(shovels.list.map((s) => s.state)).toEqual(['rack', 'rack', 'held', 'rack']);
    expect(shovels.heldBy(0)?.id).toBe(2);
    hand({ x: 3, y: 12 }, { left: true });
    expect(shovels.list[2].pos).toEqual({ x: 3, y: 12 });
  });

  it('stay where they are for a full hand, a water hand, a hand too far away, or one that drags past', () => {
    const { shovels, hand } = world();
    const at = { ...shovels.list[0].pos };
    expect(hand(at, { left: true, empty: false })).toBe(false);
    hand(at);
    expect(hand(at, { left: true }, 'water')).toBe(false);
    hand(at);
    const far = { x: at.x, y: at.y - gameplay.shovelGrab - 0.02 };
    expect(hand(far, { left: true })).toBe(false);
    // Still holding the button from elsewhere.
    expect(hand(at, { left: true })).toBe(false);
    expect(shovels.list.every((s) => s.state === 'rack')).toBe(true);
  });

  it('right plants it where the press was, across the drag, 0.4 m above the sand there', () => {
    const { shovels, set, pickUp, plant } = world();
    pickUp(1);
    plant({ x: 2, y: 8 }, { x: 2.5, y: 8 });
    const s = shovels.list[1];
    expect(s.state).toBe('planted');
    expect(s.pos).toEqual({ x: 2, y: 8 });
    const { from, to, top } = set.get(1)!;
    expect(top).toBeCloseTo(0.7);
    expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeCloseTo(0.6);
    // Dragged along x, so the blade runs along y.
    expect(Math.abs(to.x - from.x)).toBeLessThan(1e-9);
    expect((from.y + to.y) / 2).toBeCloseTo(8);
    expect(shovels.heldBy(0)).toBeUndefined();
  });

  it('a tap keeps the last angle', () => {
    const { shovels, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 2, y: 8 }, { x: 2.3, y: 8.3 });
    const angle = shovels.list[0].angle;
    expect(Math.abs(Math.sin(angle - 3 * Math.PI / 4))).toBeLessThan(1e-9);
    pickUp(0);
    plant({ x: 3, y: 9 });
    expect(shovels.list[0].angle).toBe(angle);
    expect(shovels.list[0].state).toBe('planted');
  });

  it('picking a planted one up takes its barrier away', () => {
    const { shovels, set, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 2, y: 8 });
    expect(set.has(0)).toBe(true);
    pickUp(0);
    expect(set.has(0)).toBe(false);
    expect(shovels.list[0].state).toBe('held');
  });

  it('planting outside the grid, on another shovel or on a target leaves it in the hand', () => {
    const { shovels, set, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 2, y: 8 });
    pickUp(1);
    const { house } = targetLayout();
    for (const spot of [{ x: 2, y: -0.5 }, { x: 2.1, y: 8 }, { x: (house.x0 + house.x1) / 2, y: (house.y0 + house.y1) / 2 }]) {
      plant(spot);
      expect(shovels.list[1].state).toBe('held');
    }
    expect([...set.keys()]).toEqual([0]);
    // End to end is fine: that is how a wall gets longer.
    plant({ x: 2.6, y: 8 });
    expect(shovels.list[1].state).toBe('planted');
  });

  it('a blade reaching past the side stays inside it', () => {
    const { set, shovels, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 0.1, y: 8 });
    expect(shovels.list[0].state).toBe('planted');
    expect(set.get(0)!.from.x).toBeGreaterThanOrEqual(0);
  });

  it('waits for the height of the sand when it takes a moment, and is held until then', async () => {
    let answer = (_h: number) => {};
    const { shovels, set, pickUp, plant } = world({ surfaceHeightAt: () => new Promise<number>((done) => { answer = done; }) });
    pickUp(0);
    plant({ x: 2, y: 8 });
    expect(shovels.list[0].state).toBe('held');
    answer(0.2);
    await Promise.resolve();
    await Promise.resolve();
    expect(shovels.list[0].state).toBe('planted');
    expect(set.get(0)!.top).toBeCloseTo(0.6);
  });

  it('two hands can carry two shovels', () => {
    const { shovels, pickUp } = world();
    pickUp(0, 0);
    pickUp(1, 1);
    expect([shovels.heldBy(0)?.id, shovels.heldBy(1)?.id]).toEqual([0, 1]);
  });

  it('falls after half a second in a row above the limit, and can be picked up again', () => {
    const { shovels, set, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 2, y: 8 });
    const push = (force: number, seconds: number) => { for (let t = 0; t < seconds - 1e-9; t += dt) shovels.update([force, 0, 0, 0], dt); };
    push(-300, 0.4);
    push(200, 0.1);
    push(-300, 0.4);
    expect(shovels.list[0].state).toBe('planted');
    push(-300, 0.15);
    expect(shovels.list[0].state).toBe('fallen');
    expect(shovels.tipped).toBe(1);
    expect(set.has(0)).toBe(false);
    pickUp(0);
    expect(shovels.heldBy(0)?.id).toBe(0);
  });

  it('leans further the closer the push is to the limit', () => {
    const { shovels, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 2, y: 8 });
    const lean = [0, 100, 200, 249].map((n) => { for (let k = 0; k < 120; k++) shovels.update([n, 0, 0, 0], dt); return shovels.strain(0); });
    expect(lean[0]).toBe(0);
    expect(lean[1]).toBeGreaterThan(0.3);
    expect(lean[2]).toBeGreaterThan(lean[1]);
    expect(lean[3]).toBeGreaterThan(0.95);
  });

  it('reset puts all of them back in the rack', () => {
    const { shovels, set, pickUp, plant } = world();
    pickUp(0);
    plant({ x: 2, y: 8 });
    pickUp(1);
    shovels.reset();
    expect(shovels.list.every((s) => s.state === 'rack')).toBe(true);
    expect(set.size).toBe(0);
    expect(shovels.heldBy(0)).toBeUndefined();
  });
});

describe('plateEnds', () => {
  it('spans the blade about its middle at its angle', () => {
    const [a, b] = plateEnds({ x: 1, y: 2 }, Math.PI / 6);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(0.6);
    expect(Math.atan2(b.y - a.y, b.x - a.x)).toBeCloseTo(Math.PI / 6);
    expect([(a.x + b.x) / 2, (a.y + b.y) / 2]).toEqual([expect.closeTo(1), expect.closeTo(2)]);
  });
});
