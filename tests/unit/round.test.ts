import { describe, expect, it } from 'vitest';
import { Hand } from '../../src/game/hand';
import { advance, type Player } from '../../src/game/play';
import { Round } from '../../src/game/round';
import { gameplay } from '../../src/sim/params';
import type { Simulator } from '../../src/sim/simulator';

const dt = 1 / 60;
/** Runs the round for `seconds` with `litres` past the far end. */
const play = (round: Round, seconds: number, litres = 0) => {
  for (let t = 0; t < Math.round(seconds / dt); t++) round.update(dt, litres);
};

describe('Round', () => {
  it('builds for 60 s, then floods for 180 s, then the sand team wins if too little got through', () => {
    const round = new Round();
    expect([gameplay.buildTime, gameplay.floodTime, gameplay.winLiters]).toEqual([60, 180, 50]);
    expect(round.phase).toBe('build');
    play(round, 59.9);
    expect(round.phase).toBe('build');
    expect(round.timeLeft).toBeCloseTo(0.1, 6);
    play(round, 0.2);
    expect(round.phase).toBe('flood');
    expect(round.timeLeft).toBeCloseTo(179.9, 6);
    play(round, 179.7, 49.9);
    expect(round.phase).toBe('flood');
    play(round, 0.4, 49.9);
    expect(round.phase).toBe('result');
    expect(round.winner).toBe('sand');
  });

  it('the water team wins the moment 50 L are past the far end', () => {
    const round = new Round();
    play(round, 61);
    round.update(dt, 49.99);
    expect(round.phase).toBe('flood');
    round.update(dt, 50);
    expect(round.phase).toBe('result');
    expect(round.winner).toBe('water');
  });

  it('during the build only the sand team can use tools; nobody can once the round is decided', () => {
    const round = new Round();
    expect([round.toolsActive('sand'), round.toolsActive('water')]).toEqual([true, false]);
    play(round, 61);
    expect([round.toolsActive('sand'), round.toolsActive('water')]).toEqual([true, true]);
    round.update(dt, 50);
    expect([round.toolsActive('sand'), round.toolsActive('water')]).toEqual([false, false]);
  });

  it('after the result the teams swap, the score counts, and the sandbox reloads', () => {
    const reloads: number[] = [];
    const round = new Round((r) => reloads.push(r.number));
    expect(round.sides).toEqual({ A: 'sand', B: 'water' });
    play(round, 61);
    round.update(dt, 50);
    expect(round.score).toEqual({ A: 0, B: 1 });
    play(round, gameplay.resultTime - 0.1, 50);
    expect(reloads).toEqual([]);
    play(round, 0.2, 50);
    expect(reloads).toEqual([2]);
    expect(round.number).toBe(2);
    expect(round.sides).toEqual({ A: 'water', B: 'sand' });
    expect(round.phase).toBe('build');
    expect(round.winner).toBeUndefined();
    // The test ran 0.1 s past the switch: the new build has already started counting down.
    expect(round.timeLeft).toBeCloseTo(gameplay.buildTime - 0.1, 1);
  });
});

describe('hands during the build', () => {
  it('a water hand holding a button during the build does nothing', () => {
    const used: string[] = [];
    const sim = { apply: (_k: number, _team: string, action: { kind: string }) => used.push(action.kind), step: () => {} };
    const round = new Round();
    const water: Player = { hand: new Hand('water', { x: 2, y: -0.5 }), target: { x: 2, y: -0.5 }, held: true };
    const sand: Player = { hand: new Hand('sand', { x: 2, y: 5 }), target: { x: 2, y: 5 }, held: true };
    advance(sim as unknown as Simulator, [sand, water], 1, undefined, (team) => round.toolsActive(team));
    expect(used).toEqual(['grab', 'idle']);
  });
});

describe('the source through a round', () => {
  it('pours 10 L/s through the build, then rises from 10 at the flood start to 15 at half time and 20 at the end', () => {
    const round = new Round();
    expect(round.sourceRate()).toBeCloseTo(10, 9);
    play(round, 30);
    expect(round.sourceRate()).toBeCloseTo(10, 9);
    play(round, 30.01);
    expect(round.phase).toBe('flood');
    expect(round.sourceRate()).toBeCloseTo(10, 1);
    play(round, 90);
    expect(round.sourceRate()).toBeCloseTo(15, 1);
    play(round, 89.9);
    expect(round.phase).toBe('flood');
    expect(round.sourceRate()).toBeCloseTo(20, 1);
  });
});
