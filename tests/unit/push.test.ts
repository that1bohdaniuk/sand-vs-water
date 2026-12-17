import { describe, expect, it } from 'vitest';
import { Hand } from '../../src/game/hand';
import { advance, type Player } from '../../src/game/play';
import { gameplay } from '../../src/sim/params';
import type { Simulator } from '../../src/sim/simulator';
import { toolRadius } from '../../src/sim/tools';

/** A stand-in simulator that records what each step's tool did. */
function recorder() {
  const used: { tool: string; held: boolean }[] = [];
  const sim = { applyTool: (_k: number, tool: string, _at: unknown, _dir: unknown, held: boolean) => used.push({ tool, held }), step: () => {} };
  return { sim: sim as unknown as Simulator, used };
}

describe('Push has a time limit', () => {
  it('a hand can push for 5 s in all, then its push does nothing', () => {
    const { sim, used } = recorder();
    const hand = new Hand('water', { x: 2, y: 5 });
    hand.tool = 'push';
    const player: Player = { hand, target: { x: 2, y: 8 }, held: true };
    advance(sim, [player], 600);
    expect(gameplay.pushTime).toBe(5);
    expect(used.filter((u) => u.held).length).toBe(300);
    expect(hand.pushLeft).toBe(0);
  });

  it('only time spent pushing counts, and a new round gives it back', () => {
    const { sim } = recorder();
    const hand = new Hand('water', { x: 2, y: 5 });
    const player: Player = { hand, target: { x: 2, y: 5 }, held: true };
    advance(sim, [player], 120);
    expect(hand.pushLeft).toBe(5);
    hand.tool = 'push';
    advance(sim, [player], 120);
    player.held = false;
    advance(sim, [player], 120);
    expect(hand.pushLeft).toBeCloseTo(3, 9);
    hand.refill();
    expect(hand.pushLeft).toBe(5);
  });
});

describe('tool sizes', () => {
  it('Carry works on a small handful, the others on the whole ring', () => {
    expect(toolRadius('carry')).toBe(gameplay.carryRadius);
    expect(gameplay.carryRadius).toBeLessThan(gameplay.toolRadius);
    expect(toolRadius('pack')).toBe(gameplay.toolRadius);
  });
});
