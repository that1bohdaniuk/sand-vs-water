import { describe, expect, it } from 'vitest';
import { Gesture, type Action, type Input } from '../../src/game/gesture';
import type { Vec2 } from '../../src/game/hand';
import { gameplay, params } from '../../src/sim/params';

const dt = params.stepMs / 1000;
const none = { left: false, right: false, shift: false };

/** Feeds `steps` steps with the tip (and the pointer, unless given) at `at(k)`, returning the actions. */
function run(g: Gesture, steps: number, buttons: Partial<Input>, at: (k: number) => Vec2, pointer?: (k: number) => Vec2): Action[] {
  const out: Action[] = [];
  for (let k = 0; k < steps; k++) {
    const tip = at(k);
    out.push(g.update({ ...none, ...buttons, pointer: pointer?.(k) ?? tip }, tip, dt));
  }
  return out;
}
const still = () => ({ x: 2, y: 5 });
/** Moving along y at `speed` m/s from y = 5, counting from step `from`. */
const moving = (speed: number, from = 0) => (k: number) => ({ x: 2, y: 5 + speed * (k + from) * dt });

describe('gesture strength', () => {
  it('ramps from 0.1 to 1.0 over 1.0 s of holding and drops to 0 on release', () => {
    expect(gameplay.flowRampTime).toBe(1);
    const g = new Gesture();
    const held = run(g, 90, { left: true }, still);
    expect(held[0].strength).toBeCloseTo(0.1, 6);
    expect(held[30].strength).toBeCloseTo(0.1 + 0.9 * (30 * dt), 6);
    expect(held[59].strength).toBeLessThan(1);
    expect(held[60].strength).toBeCloseTo(1, 6);
    expect(held[89].strength).toBe(1);
    for (let k = 1; k < held.length; k++) expect(held[k].strength).toBeGreaterThanOrEqual(held[k - 1].strength);
    const released = run(g, 1, {}, still)[0];
    expect(released.kind).toBe('idle');
    expect(released.strength).toBe(0);
  });
});

describe('what the buttons do', () => {
  it('left with the tip still grabs, left while dragging carves', () => {
    expect(gameplay.dragSpeed).toBe(0.2);
    const g = new Gesture();
    expect(run(g, 10, { left: true }, still).map((a) => a.kind)).toEqual(Array(10).fill('grab'));
    const g2 = new Gesture();
    // The smoothed stroke starts moving once the tip is 0.15 m ahead; from then on it carves.
    const kinds = run(g2, 120, { left: true }, moving(1)).map((a) => a.kind);
    expect(kinds.slice(-60)).toEqual(Array(60).fill('carve'));
    // Dragging slower than 0.2 m/s still counts as standing still.
    const g3 = new Gesture();
    expect(run(g3, 200, { left: true }, moving(0.1)).every((a) => a.kind === 'grab')).toBe(true);
  });

  it('right with the tip still pours, right while dragging draws', () => {
    const g = new Gesture();
    expect(run(g, 10, { right: true }, still).every((a) => a.kind === 'pour')).toBe(true);
    const g2 = new Gesture();
    expect(run(g2, 120, { right: true }, moving(1)).slice(-60).every((a) => a.kind === 'draw')).toBe(true);
  });

  it('Shift + left pats toward the height sampled when the stroke started, Shift + right shoves', () => {
    let height = 0.3;
    const g = new Gesture(() => height);
    const first = run(g, 1, { left: true, shift: true }, still)[0];
    expect(first.kind).toBe('pat');
    expect(first.targetHeight).toBe(0.3);
    height = 0.9; // The ground changes under the stroke; the target does not.
    const later = run(g, 120, { left: true, shift: true }, moving(1));
    expect(later.every((a) => a.kind === 'pat' && a.targetHeight === 0.3)).toBe(true);
    run(g, 1, {}, still);
    // A new stroke samples again.
    expect(run(g, 1, { left: true, shift: true }, still)[0].targetHeight).toBe(0.9);
    run(g, 1, {}, still);
    expect(run(g, 5, { right: true, shift: true }, still).every((a) => a.kind === 'shove')).toBe(true);
  });

  it('pat takes the height when an async sample arrives, and ignores a sample that comes after the stroke', async () => {
    let resolve: (h: number) => void = () => {};
    const g = new Gesture(() => new Promise<number>((r) => (resolve = r)));
    expect(run(g, 1, { left: true, shift: true }, still)[0].targetHeight).toBeUndefined();
    resolve(0.42);
    await Promise.resolve();
    expect(run(g, 1, { left: true, shift: true }, still)[0].targetHeight).toBe(0.42);
    run(g, 1, {}, still);
    run(g, 1, { left: true, shift: true }, still);
    const late = resolve;
    run(g, 1, {}, still);
    late(5);
    await Promise.resolve();
    expect(run(g, 1, { left: true, shift: true }, still)[0].targetHeight).toBeUndefined();
  });

  it('Shift pressed mid-stroke does not change the stroke', () => {
    const g = new Gesture();
    run(g, 5, { left: true }, still);
    expect(run(g, 5, { left: true, shift: true }, still).every((a) => a.kind === 'grab')).toBe(true);
  });
});

describe('throwing', () => {
  it('a fast flick, then release, throws exactly once along the flick', () => {
    expect(gameplay.flickSpeed).toBe(3);
    const g = new Gesture();
    run(g, 30, { left: true, holding: true }, still);
    // Flick sideways at 5 m/s for 0.1 s, then let go.
    const flick = (k: number) => ({ x: 2 + 5 * (k + 1) * dt, y: 5 });
    run(g, 6, { left: true, holding: true }, (k) => flick(k));
    const release = run(g, 1, { holding: true }, () => flick(6))[0];
    expect(release.kind).toBe('throw');
    expect(release.dir.x).toBeCloseTo(1, 6);
    expect(release.dir.y).toBeCloseTo(0, 6);
    expect(release.strength).toBeGreaterThan(0);
    expect(run(g, 30, { holding: true }, () => flick(6)).every((a) => a.kind === 'idle')).toBe(true);
  });

  it('a slow release, or a flick with nothing in hand, does not throw', () => {
    const g = new Gesture();
    run(g, 30, { left: true, holding: true }, moving(2));
    expect(run(g, 1, { holding: true }, moving(2, 30))[0].kind).toBe('idle');
    const g2 = new Gesture();
    run(g2, 6, { left: true, holding: false }, moving(6));
    expect(run(g2, 1, { holding: false }, moving(6, 6))[0].kind).toBe('idle');
  });

  it('only the last 0.1 s counts: a flick that stopped before the release does not throw', () => {
    const g = new Gesture();
    run(g, 6, { left: true, holding: true }, moving(6));
    run(g, 12, { left: true, holding: true }, () => moving(6)(6));
    expect(run(g, 1, { holding: true }, () => moving(6)(6))[0].kind).toBe('idle');
  });

  it('the flick is the pointer, not the tip: running with a still pointer never throws', () => {
    const g = new Gesture();
    run(g, 30, { left: true, holding: true }, moving(4.5), () => ({ x: 2, y: 9 }));
    expect(run(g, 1, { holding: true }, moving(4.5, 30), () => ({ x: 2, y: 9 }))[0].kind).toBe('idle');
  });
});

describe('the smoothed stroke', () => {
  it('covers the whole path: each step starts where the last one ended', () => {
    const g = new Gesture();
    const path = (k: number) => ({ x: 2 + Math.sin(k / 10), y: 5 + 3 * k * dt });
    const actions = run(g, 120, { right: true }, path);
    for (let k = 1; k < actions.length; k++) expect(actions[k].from).toEqual(actions[k - 1].to);
    // A very fast drag: the segment still joins up, with no gap.
    const fast = run(g, 5, { right: true }, (k) => ({ x: 2, y: 9 + 2 * k }));
    expect(fast[0].from).toEqual(actions[actions.length - 1].to);
    for (let k = 1; k < fast.length; k++) expect(fast[k].from).toEqual(fast[k - 1].to);
  });

  it('lags the raw tip by at most 0.15 m', () => {
    expect(gameplay.strokeSmoothing).toBe(0.15);
    const g = new Gesture();
    const path = (k: number) => ({ x: 2 + 0.5 * Math.sin(k / 7), y: 5 + 2 * k * dt });
    run(g, 300, { left: true }, path).forEach((a, k) => {
      expect(Math.hypot(a.to.x - path(k).x, a.to.y - path(k).y)).toBeLessThanOrEqual(0.15 + 1e-9);
    });
  });

  it('removes zig-zag jitter from a straight drag', () => {
    const g = new Gesture();
    const jitter = (k: number) => ({ x: 2 + (k % 2 ? 0.02 : -0.02) + 0.01 * Math.sin(k * 1.7), y: 5 + 1.5 * k * dt });
    // The stroke starts on the tip, 2 cm off the line; once it has run a little it holds the line.
    const actions = run(g, 240, { right: true }, jitter).slice(60);
    const worst = Math.max(...actions.map((a) => Math.abs(a.to.x - 2)));
    expect(worst).toBeLessThan(0.01);
  });

  it('dir points along the stroke and is a unit vector while dragging', () => {
    const g = new Gesture();
    const last = run(g, 60, { right: true }, moving(1)).pop()!;
    expect(last.dir.x).toBeCloseTo(0, 9);
    expect(last.dir.y).toBeCloseTo(1, 9);
  });

  it('starts at the tip when a stroke starts, wherever the last one ended', () => {
    const g = new Gesture();
    run(g, 60, { right: true }, moving(1));
    run(g, 1, {}, still);
    const first = run(g, 1, { right: true }, () => ({ x: 4, y: 12 }))[0];
    expect(first.from).toEqual({ x: 4, y: 12 });
    expect(first.to).toEqual({ x: 4, y: 12 });
  });
});

describe('both buttons', () => {
  it('the later press wins until it is released, then the earlier one starts a fresh stroke', () => {
    const g = new Gesture();
    run(g, 30, { left: true }, still);
    const both = run(g, 10, { left: true, right: true }, still);
    expect(both.every((a) => a.kind === 'pour')).toBe(true);
    expect(both[0].strength).toBeCloseTo(0.1, 6);
    const back = run(g, 1, { left: true }, still)[0];
    expect(back.kind).toBe('grab');
    expect(back.strength).toBeCloseTo(0.1, 6);
    // Pressed on the same step, left and right: right goes second, it wins (a fixed, predictable order).
    const g2 = new Gesture();
    expect(run(g2, 1, { left: true, right: true }, still)[0].kind).toBe('pour');
  });

  it('releasing the later button while the earlier is still held never throws the earlier stroke', () => {
    const g = new Gesture();
    run(g, 10, { left: true, holding: true }, still);
    run(g, 6, { left: true, right: true, holding: true }, moving(6));
    expect(run(g, 1, { left: true, holding: true }, moving(6, 6))[0].kind).not.toBe('throw');
  });
});
