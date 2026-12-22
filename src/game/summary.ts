import type { Quality } from '../sim/params';
import type { Load } from '../sim/simulator';
import type { Team } from './hand';
import type { Round } from './round';
import type { TargetState } from './targets';

/** How a round went, for judging the balance. Times are seconds into the flood; null means it never happened. */
export type RoundSummary = {
  round: number;
  winner: Team;
  difficulty: string;
  quality: Quality;
  ruinedAt: Record<TargetState['kind'], number | null>;
  /** Clay the sand team dug up, litres. */
  clayLitres: number;
  shovelsTipped: number;
  sluiceOpenedAt: number | null;
};

const tenth = (v: number) => Math.round(10 * v) / 10;
const seconds = (v: number | null) => (v === null ? null : Math.round(v));

/** Sums up a round that has a winner. */
export function summarize(
  round: Round,
  { difficulty, quality, clayLitres, shovelsTipped }: Pick<RoundSummary, 'difficulty' | 'quality' | 'clayLitres' | 'shovelsTipped'>,
): RoundSummary {
  const { field, well, house } = round.ruinedAt;
  return {
    round: round.number,
    winner: round.winner!,
    difficulty,
    quality,
    ruinedAt: { field: seconds(field), well: seconds(well), house: seconds(house) },
    clayLitres: tenth(clayLitres),
    shovelsTipped,
    sluiceOpenedAt: seconds(round.sluiceOpenedAt),
  };
}

/** One line of JSON per round, to paste somewhere. */
export const summaryLines = (summaries: RoundSummary[]) => summaries.map((s) => JSON.stringify(s)).join('\n');

/** The summary in plain words, a line for each thing. */
export function summaryText(s: RoundSummary): string[] {
  const target = (name: string, at: number | null) => `${name}: ${at === null ? 'saved' : `ruined after ${at} s`}`;
  return [
    target('Field', s.ruinedAt.field), target('Well', s.ruinedAt.well), target('House', s.ruinedAt.house),
    `Clay dug: ${s.clayLitres} L`,
    `Shovels tipped: ${s.shovelsTipped}`,
    `Sluice: ${s.sluiceOpenedAt === null ? 'never opened' : `opened after ${s.sluiceOpenedAt} s`}`,
  ];
}

/** Adds up the clay hands take, from what they hold each time it is read. */
export class ClayUse {
  litres = 0;
  private last: number[] = [];

  update(loads: Load[]): void {
    // The first four are the hands, the rest balls in the air.
    loads.slice(0, 4).forEach((l, k) => {
      const clay = 1000 * (l.clay ?? 0);
      this.litres += Math.max(0, clay - (this.last[k] ?? clay));
      this.last[k] = clay;
    });
  }

  reset(): void {
    this.litres = 0;
    this.last = [];
  }
}
