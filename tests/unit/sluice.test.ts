import { beforeEach, describe, expect, it } from 'vitest';
import type { Action } from '../../src/game/gesture';
import { sluiceLine } from '../../src/game/hud';
import { Round } from '../../src/game/round';
import { atGate, Sluice } from '../../src/game/sluice';
import { gameplay, gameplayDefaults } from '../../src/sim/params';

const dt = 1 / 60;
const dry = { fieldWetShare: 0, wellLiters: 0, houseDepth: 0 };
const hold = (s: Sluice, seconds: number) => { for (let k = 0; k < Math.round(seconds / dt); k++) s.hold(dt); };
const play = (round: Round, seconds: number) => { for (let k = 0; k < Math.round(seconds / dt); k++) round.update(dt, dry); };

beforeEach(() => { Object.assign(gameplay, gameplayDefaults); });

describe('Sluice', () => {
  it('opens after 1 s of holding', () => {
    const s = new Sluice();
    hold(s, 59 * dt);
    expect(s.state).toBe('closed');
    hold(s, dt);
    expect(s.state).toBe('open');
  });

  it('letting go at 0.9 s leaves it closed, and the next try starts from zero', () => {
    const s = new Sluice();
    hold(s, 0.9);
    s.release();
    hold(s, 0.9);
    expect(s.state).toBe('closed');
    hold(s, 0.1);
    expect(s.state).toBe('open');
  });

  it('stays open until it is reset, and then takes a full second again', () => {
    const s = new Sluice();
    hold(s, 1);
    s.release();
    expect(s.state).toBe('open');
    s.reset();
    expect([s.state, s.progress]).toEqual(['closed', 0]);
    hold(s, 0.9);
    expect(s.state).toBe('closed');
  });
});

describe('who opens it', () => {
  const at = (y: number, kind: Action['kind'] = 'shove'): Action => ({ kind, strength: 1, from: { x: 2, y }, to: { x: 2, y }, dir: { x: 0, y: 0 } });
  it('a water hand holding Shift + right at the gate, and nobody else', () => {
    expect(atGate('water', at(1.1), 1)).toBe(true);
    expect(atGate('water', at(0.8), 1)).toBe(true);
    expect(atGate('sand', at(1.1), 1)).toBe(false);
    expect(atGate('water', at(1.6), 1)).toBe(false);
    expect(atGate('water', at(1.1, 'pour'), 1)).toBe(false);
    expect(atGate('water', undefined, 1)).toBe(false);
  });
});

describe('the sluice in a round', () => {
  it('its spring runs through the flood only', () => {
    const round = new Round();
    expect(round.springRate()).toBe(0);
    play(round, 121);
    expect(round.springRate()).toBe(10);
    play(round, 180);
    expect(round.phase).toBe('result');
    expect(round.springRate()).toBe(0);
  });

  it('opens once per round, only in the flood, and is closed again in the next', () => {
    const round = new Round();
    const work = (seconds: number) => { let opened = 0; for (let k = 0; k < Math.round(seconds / dt); k++) if (round.workGate(true, dt)) opened++; return opened; };
    expect(work(2)).toBe(0);
    play(round, 150);
    expect(work(3)).toBe(1);
    expect(round.sluice.state).toBe('open');
    expect(round.sluiceOpenedAt).toBeCloseTo(30, 1);
    play(round, 150 + gameplay.resultTime);
    expect(round.number).toBe(2);
    expect(round.sluice.state).toBe('closed');
    expect(round.sluiceOpenedAt).toBeNull();
  });

  it('a round where nobody opens it ends as usual', () => {
    const round = new Round();
    play(round, 300.1);
    expect(round.winner).toBe('sand');
    expect(round.sluice.state).toBe('closed');
  });

  it('the HUD says how full the chamber is, how to open it, and that it is open', () => {
    const round = new Round();
    expect(sluiceLine(round, 0)).toBe('Sluice empty · its spring starts with the flood');
    play(round, 121);
    expect(sluiceLine(round, 0.42)).toBe('Sluice 42% full · water team: hold Shift + right at the gate to open it, once');
    for (let k = 0; k < 60; k++) round.workGate(true, dt);
    expect(sluiceLine(round, 0.42)).toBe('Sluice OPEN');
  });
});
