import { describe, expect, it } from 'vitest';
import { phaseLine, targetLine } from '../../src/game/hud';
import { Round } from '../../src/game/round';

const dt = 1 / 60;
const dry = { fieldWetShare: 0, wellLiters: 0, houseDepth: 0 };
const play = (round: Round, seconds: number, sample = dry) => {
  for (let t = 0; t < Math.round(seconds / dt); t++) round.update(dt, sample);
};

describe('the HUD', () => {
  it('names the phase, the wave and the time to the next one', () => {
    const round = new Round();
    expect(phaseLine(round)).toBe('BUILD 2:00 · the sand team builds, the water team waits');
    play(round, 130.01);
    expect(phaseLine(round)).toBe('FLOOD 2:50 · wave 1 of 3, 30 L/s · wave 2 in 0:55');
    play(round, 45);
    expect(phaseLine(round)).toBe('FLOOD 2:05 · lull, 5 L/s · wave 2 in 0:10');
    play(round, 90);
    expect(phaseLine(round)).toBe('FLOOD 0:35 · last wave, 50 L/s');
  });

  it('shows each target: whole, going under, or ruined', () => {
    const round = new Round();
    play(round, 121);
    expect(targetLine(round)).toBe('Field ok · Well ok · House ok');
    play(round, 1.5, { fieldWetShare: 0.7, wellLiters: 12, houseDepth: 0 });
    expect(targetLine(round)).toBe('Field 50% · Well 60% · House ok');
    play(round, 1.6, { fieldWetShare: 0.7, wellLiters: 12, houseDepth: 0 });
    expect(targetLine(round)).toBe('Field RUINED · Well 60% · House ok');
  });

  it('names the winner', () => {
    const round = new Round();
    play(round, 121);
    play(round, 3.1, { fieldWetShare: 0.7, wellLiters: 30, houseDepth: 0 });
    expect(phaseLine(round)).toMatch(/^WATER TEAM WINS · next round in 0:(20|19), teams swap$/);
  });
});
