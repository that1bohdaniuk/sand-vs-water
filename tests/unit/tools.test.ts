import { describe, expect, it } from 'vitest';
import { Hand, teamTools } from '../../src/game/hand';

describe('tools in hand', () => {
  it('starts with the first tool of its team', () => {
    expect(new Hand('sand', { x: 0, y: 0 }).tool).toBe('carry');
    expect(new Hand('water', { x: 0, y: 0 }).tool).toBe('fill');
  });

  it('the water hand has only Fill, Scoop, Push and Splash', () => {
    expect(teamTools.water).toEqual(['fill', 'scoop', 'push', 'splash']);
    const hand = new Hand('water', { x: 0, y: 0 });
    for (const tool of ['carry', 'shove', 'trench', 'pack', 'wet'] as const) {
      hand.tool = tool;
      expect(hand.tool).toBe('fill');
    }
    hand.selectTool(5);
    expect(hand.tool).toBe('fill');
  });

  it('number keys choose by position and the wheel wraps around', () => {
    const hand = new Hand('sand', { x: 0, y: 0 });
    hand.selectTool(3);
    expect(hand.tool).toBe('trench');
    hand.cycleTool(3);
    expect(hand.tool).toBe('carry');
    hand.cycleTool(-1);
    expect(hand.tool).toBe('wet');
  });
});
