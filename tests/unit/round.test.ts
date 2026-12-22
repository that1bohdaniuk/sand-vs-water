import { describe, expect, it } from 'vitest';
import { Hand } from '../../src/game/hand';
import { advance, type Player } from '../../src/game/play';
import { Round } from '../../src/game/round';
import type { TargetSample } from '../../src/game/targets';
import { gameplay } from '../../src/sim/params';
import type { Simulator } from '../../src/sim/simulator';

const dt = 1 / 60;
const dry: TargetSample = { fieldWetShare: 0, wellLiters: 0, houseDepth: 0 };
/** Ruins one target (the well) or two (the house too, once 3 s have passed). */
const wellFull = { ...dry, wellLiters: 25 };
/** Runs the round for `seconds` with this on the targets. */
const play = (round: Round, seconds: number, sample = dry) => {
  for (let t = 0; t < Math.round(seconds / dt); t++) round.update(dt, sample);
};
/** Floods two targets until the round is decided. */
const waterWins = (round: Round) => play(round, 3.1, { ...wellFull, houseDepth: 0.1 });

describe('Round', () => {
  it('builds for 120 s, then floods for 180 s, then the sand team wins with no target ruined', () => {
    const round = new Round();
    expect([gameplay.buildTime, gameplay.floodTime]).toEqual([120, 180]);
    expect(round.phase).toBe('build');
    play(round, 119.9);
    expect(round.phase).toBe('build');
    expect(round.timeLeft).toBeCloseTo(0.1, 6);
    play(round, 0.2);
    expect(round.phase).toBe('flood');
    expect(round.timeLeft).toBeCloseTo(179.9, 6);
    play(round, 179.7);
    expect(round.phase).toBe('flood');
    play(round, 0.4);
    expect(round.phase).toBe('result');
    expect(round.winner).toBe('sand');
  });

  it('the sand team also wins with one target ruined', () => {
    const round = new Round();
    play(round, 121);
    play(round, 178.9, wellFull);
    expect(round.phase).toBe('flood');
    expect(round.targets.states.filter((t) => t.ruined)).toHaveLength(1);
    play(round, 0.2, wellFull);
    expect(round.winner).toBe('sand');
  });

  it('the water team wins the moment a second target is ruined', () => {
    const round = new Round();
    play(round, 121);
    play(round, 2.9, { ...wellFull, houseDepth: 0.1 });
    expect(round.phase).toBe('flood');
    play(round, 0.1, { ...wellFull, houseDepth: 0.1 });
    expect(round.phase).toBe('result');
    expect(round.winner).toBe('water');
  });

  it('targets take no damage before the flood, and are whole again next round', () => {
    const round = new Round();
    play(round, 60, { ...wellFull, houseDepth: 0.1 });
    expect(round.targets.states.some((t) => t.damage > 0)).toBe(false);
    play(round, 61);
    waterWins(round);
    play(round, gameplay.resultTime + 0.1);
    expect(round.phase).toBe('build');
    expect(round.targets.states.some((t) => t.damage > 0 || t.ruined)).toBe(false);
  });

  it('during the build only the sand team can use tools; nobody can once the round is decided', () => {
    const round = new Round();
    expect([round.toolsActive('sand'), round.toolsActive('water')]).toEqual([true, false]);
    play(round, 121);
    expect([round.toolsActive('sand'), round.toolsActive('water')]).toEqual([true, true]);
    waterWins(round);
    expect([round.toolsActive('sand'), round.toolsActive('water')]).toEqual([false, false]);
  });

  it('after the result the teams swap, the score counts, and the sandbox reloads', () => {
    const reloads: number[] = [];
    const round = new Round((r) => reloads.push(r.number));
    expect(round.sides).toEqual({ A: 'sand', B: 'water' });
    play(round, 121);
    waterWins(round);
    expect(round.score).toEqual({ A: 0, B: 1 });
    play(round, gameplay.resultTime - 0.3);
    expect(reloads).toEqual([]);
    play(round, 0.4);
    expect(reloads).toEqual([2]);
    expect(round.number).toBe(2);
    expect(round.sides).toEqual({ A: 'water', B: 'sand' });
    expect(round.phase).toBe('build');
    expect(round.winner).toBeUndefined();
    // The test ran a moment past the switch: the new build has already started counting down.
    expect(Math.abs(round.timeLeft - (gameplay.buildTime - 0.2))).toBeLessThan(0.15);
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
  it('is off through the build and pours in waves through the flood', () => {
    const round = new Round();
    expect(round.sourceRate()).toBe(0);
    play(round, 119);
    expect(round.sourceRate()).toBe(0);
    play(round, 11);
    expect(round.sourceRate()).toBe(30);
    play(round, 45);
    expect(round.sourceRate()).toBe(5);
    play(round, 90);
    expect(round.sourceRate()).toBe(50);
    play(round, 35.5);
    expect([round.phase, round.sourceRate()]).toEqual(['result', 0]);
  });
});
