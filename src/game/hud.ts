import { gameplay } from '../sim/params';
import type { Round } from './round';
import { waveAt } from './targets';

const clock = (time: number) => {
  const seconds = Math.ceil(Math.max(0, time));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** The round's phase and clock; in the flood also the wave, how hard it pours and when the next one comes. */
export function phaseLine(round: Round): string {
  const time = clock(round.timeLeft);
  if (round.phase === 'build') return `BUILD ${time} · the sand team builds, the water team waits`;
  if (round.phase === 'result') return `${round.winner === 'water' ? 'WATER' : 'SAND'} TEAM WINS · next round in ${time}, teams swap`;
  const { wave, lull, untilNext } = waveAt(round.floodTime!);
  const now = lull ? 'lull' : untilNext === null ? 'last wave' : `wave ${wave} of 3`;
  const next = untilNext === null ? '' : ` · wave ${wave + 1} in ${clock(untilNext)}`;
  return `FLOOD ${time} · ${now}, ${Math.round(round.sourceRate())} L/s${next}`;
}

/** Each target: ok, how far it is on its way to ruin, or ruined. */
export function targetLine(round: Round): string {
  const names = { field: 'Field', well: 'Well', house: 'House' };
  return round.targets.states
    .map((t) => `${names[t.kind]} ${t.ruined ? 'RUINED' : t.damage > 0 ? `${Math.min(99, Math.round(100 * t.damage))}%` : 'ok'}`)
    .join(' · ');
}

/** The sluice: how full its chamber is (0 to 1) and how to open it, or that it is open. */
export function sluiceLine(round: Round, full: number): string {
  if (round.sluice.state === 'open') return 'Sluice OPEN';
  if (round.phase === 'build') return 'Sluice empty · its spring starts with the flood';
  return `Sluice ${Math.round(100 * Math.min(1, full))}% full · water team: hold Shift + right at the gate to open it, once`;
}

/** The rules in a few lines, for the start screen. */
export function rules(): string[] {
  const g = gameplay;
  return [
    `Sand team: ${g.buildTime} s to build, then save the field, the well and the house for ${g.floodTime} s.`,
    `Water team: three waves come from the top. Steer them, and ruin ${g.ruinedToWin} of the 3 targets to win.`,
    'The two red patches are clay: slow to dig, but it holds water back far better than sand and never washes soft.',
    'Four shovels stand in the rack on the left, below the field. Left picks one up, dragging with right plants it. It stops sand and water, until the load tips it.',
    'At the top a sluice fills through the flood. The water team can open its gate once: the later, the bigger the wave.',
  ];
}
