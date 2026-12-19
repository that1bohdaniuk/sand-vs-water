import { describe, expect, it } from 'vitest';
import { Hand, type Vec2 } from '../../src/game/hand';
import { gameplay, params } from '../../src/sim/params';

const dt = params.stepMs / 1000;
const width = params.gridWidth * params.cellSize;
const length = params.gridHeight * params.cellSize;
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (h: Hand) => Math.hypot(h.vel.x, h.vel.y);

describe('Hand', () => {
  it('crosses the 30 m sandbox from rest in 6.5 to 7.5 s', () => {
    const hand = new Hand('water', { x: width / 2, y: 0 });
    const target = { x: width / 2, y: length };
    let t = 0;
    while (distance(hand.pos, target) > 0.3 && t < 20) {
      hand.update(target, dt);
      t += dt;
    }
    expect(t).toBeGreaterThanOrEqual(6.5);
    expect(t).toBeLessThanOrEqual(7.5);
  });

  it('never moves faster than 4.5 m/s, even chasing a target that jumps around', () => {
    const hand = new Hand('sand', { x: 1, y: 1 });
    let fastest = 0;
    for (let k = 0; k < 2000; k++) {
      const target = k % 200 < 100 ? { x: 5, y: 28 } : { x: 0, y: 2 };
      hand.update(target, dt);
      fastest = Math.max(fastest, speed(hand));
    }
    expect(gameplay.handMaxSpeed).toBe(4.5);
    expect(fastest).toBeLessThanOrEqual(4.5 + 1e-9);
    expect(fastest).toBeGreaterThan(4.4);
  });

  it('never accelerates faster than 15 m/s²', () => {
    const hand = new Hand('sand', { x: 1, y: 1 });
    let worst = 0;
    for (let k = 0; k < 1000; k++) {
      const before = { ...hand.vel };
      hand.update(k % 100 < 50 ? { x: 5, y: 20 } : { x: 0, y: 0 }, dt);
      worst = Math.max(worst, Math.hypot(hand.vel.x - before.x, hand.vel.y - before.y) / dt);
    }
    expect(gameplay.handAcceleration).toBe(15);
    expect(worst).toBeLessThanOrEqual(15 + 1e-6);
  });

  it('stops within 0.3 m of a still target without overshooting or oscillating', () => {
    for (const start of [0.5, 3, 12]) {
      const hand = new Hand('sand', { x: 2, y: 5 });
      const target = { x: 2, y: 5 + start };
      let arrived = -1;
      let furthestPast = 0;
      let worstAfter = 0;
      for (let k = 0; k < 600; k++) {
        hand.update(target, dt);
        furthestPast = Math.max(furthestPast, hand.pos.y - target.y);
        const d = distance(hand.pos, target);
        if (arrived < 0 && d <= 0.3) arrived = k;
        if (arrived >= 0) worstAfter = Math.max(worstAfter, d);
      }
      expect(arrived).toBeGreaterThanOrEqual(0);
      expect(worstAfter).toBeLessThanOrEqual(0.3);
      expect(furthestPast).toBeLessThan(0.01);
      expect(speed(hand)).toBeLessThan(1e-3);
      expect(distance(hand.pos, target)).toBeLessThan(0.01);
    }
  });

  it('can enter the tap zone 1 m beyond the top edge but no further', () => {
    const hand = new Hand('water', { x: 2, y: 3 });
    for (let k = 0; k < 600; k++) hand.update({ x: 2, y: -10 }, dt);
    expect(gameplay.tapZone).toBe(1);
    expect(hand.pos.y).toBeCloseTo(-1, 9);
    expect(hand.vel.y).toBe(0);
  });

  it('stays inside the sides and the far end', () => {
    const hand = new Hand('sand', { x: 2, y: 3 });
    for (const target of [{ x: -5, y: 10 }, { x: 20, y: 10 }, { x: 2, y: 50 }]) {
      for (let k = 0; k < 900; k++) {
        hand.update(target, dt);
        expect(hand.pos.x).toBeGreaterThanOrEqual(0);
        expect(hand.pos.x).toBeLessThanOrEqual(width);
        expect(hand.pos.y).toBeLessThanOrEqual(length);
      }
    }
    expect(hand.pos.y).toBeCloseTo(length, 9);
  });

  it('stays put, with no NaN, when the target is where it already is', () => {
    const hand = new Hand('sand', { x: 2, y: 3 });
    for (let k = 0; k < 10; k++) hand.update({ x: 2, y: 3 }, dt);
    expect(hand.pos).toEqual({ x: 2, y: 3 });
    expect(hand.vel).toEqual({ x: 0, y: 0 });
  });
});

describe('fingertip', () => {
  const reach = () => gameplay.armReach;

  it('reaches 0.6 m from the body', () => {
    expect(gameplay.armReach).toBe(0.6);
  });

  it('is the pointer exactly when the pointer is within reach of a still body', () => {
    for (const pointer of [{ x: 2, y: 5 }, { x: 2.3, y: 5.2 }, { x: 1.6, y: 4.7 }, { x: 2, y: 5.59 }]) {
      const hand = new Hand('sand', { x: 2, y: 5 });
      hand.update(pointer, dt);
      expect(hand.tip).toEqual(pointer);
      // And it keeps following, step after step, while the body settles.
      for (let k = 0; k < 30; k++) {
        hand.update(pointer, dt);
        expect(hand.tip).toEqual(pointer);
      }
    }
  });

  it('waits at the reach ring on the line towards a far pointer while the body runs', () => {
    const hand = new Hand('sand', { x: 2, y: 5 });
    const pointer = { x: 5, y: 9 }; // 5 m away
    for (let k = 0; k < 20; k++) {
      hand.update(pointer, dt);
      const ax = hand.tip.x - hand.pos.x;
      const ay = hand.tip.y - hand.pos.y;
      expect(Math.hypot(ax, ay)).toBeCloseTo(reach(), 9);
      // Parallel to the line from the body to the pointer, and pointing at it.
      const bx = pointer.x - hand.pos.x;
      const by = pointer.y - hand.pos.y;
      expect(Math.abs(ax * by - ay * bx)).toBeLessThan(1e-9);
      expect(ax * bx + ay * by).toBeGreaterThan(0);
    }
  });

  it('never leaves the sandbox or the tap zone, even with the pointer far outside', () => {
    const hand = new Hand('water', { x: 0.2, y: 0.2 });
    for (const pointer of [{ x: -5, y: 3 }, { x: 3, y: -5 }, { x: 40, y: 3 }, { x: 3, y: 80 }, { x: -3, y: -3 }]) {
      for (let k = 0; k < 900; k++) {
        hand.update(pointer, dt);
        expect(hand.tip.x).toBeGreaterThanOrEqual(0);
        expect(hand.tip.x).toBeLessThanOrEqual(width);
        expect(hand.tip.y).toBeGreaterThanOrEqual(-gameplay.tapZone);
        expect(hand.tip.y).toBeLessThanOrEqual(length);
      }
    }
  });

  it('still caps the body at 4.5 m/s while the tip leads', () => {
    const hand = new Hand('sand', { x: 1, y: 1 });
    let fastest = 0;
    for (let k = 0; k < 600; k++) {
      hand.update({ x: 5, y: 28 }, dt);
      fastest = Math.max(fastest, speed(hand));
    }
    expect(fastest).toBeLessThanOrEqual(4.5 + 1e-9);
  });

  it('starts on the body', () => {
    const hand = new Hand('sand', { x: 2, y: 3 });
    expect(hand.tip).toEqual({ x: 2, y: 3 });
  });
});
