import { describe, expect, it } from 'vitest';
import type { Action } from '../../src/game/gesture';
import { Hand } from '../../src/game/hand';
import { advance, type Player } from '../../src/game/play';
import type { Simulator } from '../../src/sim/simulator';

/** A stand-in simulator that records each step's action. */
function recorder() {
  const used: { team: string; action: Action }[] = [];
  const sim = { apply: (_k: number, team: string, action: Action) => used.push({ team, action: structuredClone(action) }), step: () => {} };
  return { sim: sim as unknown as Simulator, used };
}

describe('hands at play', () => {
  it('act at the fingertip, not under the body', () => {
    const { sim, used } = recorder();
    const hand = new Hand('sand', { x: 2, y: 5 });
    advance(sim, [{ hand, target: { x: 2.4, y: 5.2 }, held: true }], 1);
    expect(used[0].action.to).toEqual({ x: 2.4, y: 5.2 });
    expect(used[0].team).toBe('sand');
  });

  it('hold a button as long as they like: nothing is rationed', () => {
    const { sim, used } = recorder();
    const player: Player = { hand: new Hand('water', { x: 2, y: 5 }), target: { x: 2, y: 8 }, held: true };
    advance(sim, [player], 1200);
    expect(used.every((u) => u.action.kind !== 'idle')).toBe(true);
  });
});

describe('gestures at play', () => {
  it('each step records the gesture and hands it to the simulator', () => {
    const { sim, used } = recorder();
    const player: Player = { hand: new Hand('sand', { x: 2, y: 5 }), target: { x: 2, y: 5 }, held: true };
    advance(sim, [player], 1);
    expect(player.action?.kind).toBe('grab');
    expect(used.pop()?.action.kind).toBe('grab');
    player.held = false;
    player.right = true;
    advance(sim, [player], 1);
    expect(used.pop()?.action.kind).toBe('pour');
    player.right = false;
    advance(sim, [player], 1);
    player.held = true;
    player.shift = true;
    advance(sim, [player], 1);
    expect(used.pop()?.action.kind).toBe('pat');
  });

  it('the flick is measured on the pointer the hand chases', () => {
    const { sim, used } = recorder();
    const player: Player = { hand: new Hand('water', { x: 2, y: 5 }), target: { x: 2, y: 5 }, held: true, holding: true };
    advance(sim, [player], 30);
    for (let k = 1; k <= 6; k++) {
      player.target = { x: 2 + 0.1 * k, y: 5 };
      advance(sim, [player], 1);
    }
    player.held = false;
    advance(sim, [player], 1);
    expect(used.pop()?.action.kind).toBe('throw');
    expect(player.action?.dir.x).toBeCloseTo(1, 6);
  });
});
