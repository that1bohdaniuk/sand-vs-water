import { describe, expect, it } from 'vitest';
import { Hand, type Vec2 } from '../../src/game/hand';
import { advance, type Player } from '../../src/game/play';
import type { Simulator } from '../../src/sim/simulator';

/** A stand-in simulator that records where and what each step's tool did. */
function recorder() {
  const used: { tool: string; at: Vec2; held: boolean }[] = [];
  const sim = { applyTool: (_k: number, tool: string, at: Vec2, _dir: unknown, held: boolean) => used.push({ tool, at: { ...at }, held }), step: () => {} };
  return { sim: sim as unknown as Simulator, used };
}

describe('hands at play', () => {
  it('use their tool at the fingertip, not under the body', () => {
    const { sim, used } = recorder();
    const hand = new Hand('sand', { x: 2, y: 5 });
    advance(sim, [{ hand, target: { x: 2.4, y: 5.2 }, held: true }], 1);
    expect(used[0].at).toEqual({ x: 2.4, y: 5.2 });
  });

  it('hold a tool as long as the button is held: nothing is rationed', () => {
    const { sim, used } = recorder();
    const player: Player = { hand: new Hand('water', { x: 2, y: 5 }), target: { x: 2, y: 8 }, held: true };
    advance(sim, [player], 1200);
    expect(used.every((u) => u.held)).toBe(true);
  });

  it('until the brushes come, sand carries, and water fills at the tap and splashes elsewhere', () => {
    expect(new Hand('sand', { x: 2, y: 5 }).tool).toBe('carry');
    const water = new Hand('water', { x: 2, y: -0.5 });
    expect(water.tool).toBe('fill');
    water.update({ x: 2, y: 0.3 }, 1 / 60);
    expect(water.tool).toBe('splash');
  });
});
