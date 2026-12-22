import { beforeEach, describe, expect, it } from 'vitest';
import { Round } from '../../src/game/round';
import { ClayUse, summarize, summaryLines, summaryText } from '../../src/game/summary';
import { gameplay, gameplayDefaults } from '../../src/sim/params';

const dt = 1 / 60;
const dry = { fieldWetShare: 0, wellLiters: 0, houseDepth: 0 };
const play = (round: Round, seconds: number, sample = dry) => { for (let k = 0; k < Math.round(seconds / dt); k++) round.update(dt, sample); };
const L = 0.001;
const hand = (clay: number) => ({ sand: 0.02, sandWater: 0, water: 0, clay: clay * L });

beforeEach(() => { Object.assign(gameplay, gameplayDefaults); });

/** A round the water team wins: the sluice opened after 40 s, the well ruined at about 50 s, the house 3 s of water later. */
function lost() {
  const round = new Round();
  play(round, 160);
  for (let k = 0; k < 60; k++) round.workGate(true, dt);
  play(round, 10);
  play(round, 20, { ...dry, wellLiters: 25 });
  play(round, 3.1, { ...dry, wellLiters: 25, houseDepth: 0.2 });
  return round;
}

describe('the round summary', () => {
  it('holds who won and how, with every time in seconds of flood', () => {
    const s = summarize(lost(), { difficulty: 'normal', quality: 'high', clayLitres: 12.34, shovelsTipped: 2 });
    expect(s).toEqual({
      round: 1, winner: 'water', difficulty: 'normal', quality: 'high',
      ruinedAt: { field: null, well: 50, house: 73 },
      clayLitres: 12.3, shovelsTipped: 2, sluiceOpenedAt: 40,
    });
  });

  it('a round nothing happened in has nulls and zeros', () => {
    const round = new Round();
    play(round, 300.1);
    const s = summarize(round, { difficulty: 'easy', quality: 'standard', clayLitres: 0, shovelsTipped: 0 });
    expect(s).toMatchObject({ winner: 'sand', ruinedAt: { field: null, well: null, house: null }, clayLitres: 0, shovelsTipped: 0, sluiceOpenedAt: null });
  });

  it('forgets the last round when the next one starts', () => {
    const round = lost();
    play(round, gameplay.resultTime);
    expect(round.number).toBe(2);
    expect(round.ruinedAt).toEqual({ field: null, well: null, house: null });
  });

  it('copies as one line of JSON per round', () => {
    const s = summarize(lost(), { difficulty: 'normal', quality: 'high', clayLitres: 0, shovelsTipped: 0 });
    const lines = summaryLines([s, { ...s, round: 2 }]).split('\n');
    expect(lines.map((l) => JSON.parse(l).round)).toEqual([1, 2]);
  });

  it('reads in plain words on the result screen', () => {
    expect(summaryText(summarize(lost(), { difficulty: 'normal', quality: 'high', clayLitres: 12.34, shovelsTipped: 1 }))).toEqual([
      'Field: saved', 'Well: ruined after 50 s', 'House: ruined after 73 s',
      'Clay dug: 12.3 L', 'Shovels tipped: 1', 'Sluice: opened after 40 s',
    ]);
  });
});

describe('ClayUse', () => {
  it('adds up what the hands take, not what they put back or throw', () => {
    const use = new ClayUse();
    for (const [a, b] of [[0, 0], [2, 0], [5, 1], [3, 1], [0, 1], [4, 1]]) use.update([hand(a), hand(b), hand(0), hand(0), hand(9)]);
    expect(use.litres).toBeCloseTo(10);
  });

  it('starts over with a new round', () => {
    const use = new ClayUse();
    use.update([hand(0)]);
    use.update([hand(3)]);
    use.reset();
    use.update([hand(0)]);
    expect(use.litres).toBe(0);
  });
});
