import { gameplay } from '../sim/params';
import type { Load } from '../sim/simulator';
import type { ReportCode, Tool, ToolReport } from '../sim/tools';
import type { Hand } from './hand';

/** A line for the player: what their tool is doing (`ok`), or why it does nothing and what to do. */
export type Message = { text: string; ok: boolean };

/** How long a message stays up after the thing it describes, milliseconds. */
const showFor = 600;

const litres = (m3: number) => (1000 * m3).toFixed(1);

/** What a working tool is doing. */
function success(tool: Tool, code: ReportCode, amount: number, load: Load, hand: Hand): string {
  switch (tool) {
    case 'carry': return code === 'took'
      ? `Carry: digging, ${litres(load.sand)} of ${gameplay.sandCarry} L`
      : `Carry: dropping, ${litres(load.sand)} L left`;
    case 'shove': return 'Shove: pushing the sand along';
    case 'trench': return 'Trench: digging a channel';
    case 'pack': return `Pack: packing the sand, up to +${gameplay.packBonus} Pa`;
    case 'wet': return code === 'took' ? `Wet: scooped ${litres(load.water)} of ${gameplay.wetScoop} L` : 'Wet: soaking the sand';
    case 'fill': return `Fill: ${litres(load.water)} of ${gameplay.waterCarry} L`;
    case 'scoop': return `Scoop: holding ${litres(load.water)} of ${gameplay.waterCarry} L`;
    case 'push': return `Push: pushing the water, ${hand.pushLeft.toFixed(1)} s left`;
    case 'splash': return `Splash: threw ${litres(amount)} L`;
  }
}

/** Why a tool did nothing, and what to do instead. */
function problem(tool: Tool, code: ReportCode): string | null {
  const water = tool === 'scoop' || tool === 'wet';
  switch (code) {
    case 'nothingToTake': return water ? 'No standing water here to scoop' : 'No sand here to dig';
    case 'handFull':
      if (tool === 'carry') return `Hand full (${gameplay.sandCarry} L): let go, then hold again to drop it`;
      if (tool === 'wet') return 'Scoop full: let go, then hold over sand to wet it';
      return `Hand full (${gameplay.waterCarry} L)`;
    case 'nothingToGive':
      if (tool === 'carry') return 'All dropped: let go, then hold to dig again';
      if (tool === 'wet') return 'Water used up: let go, then scoop again';
      return 'Nothing to splash: fill up at the tap first';
    case 'offSand': return 'Off the sand: move over the sandbox';
    case 'notMoving': return `Move while holding to ${tool === 'trench' ? 'dig a channel' : tool}`;
    case 'nothingThere':
      if (tool === 'push') return 'No water here to push';
      if (tool === 'trench') return 'No sand here to dig';
      return `No sand here to ${tool}`;
    case 'alreadyDone': return 'Already packed as hard as it gets';
    case 'notAtTap': return 'Fill works only at the blue tap past the top end';
    case 'noRoom': return 'No room for the banks here';
    default: return null;
  }
}

/**
 * Turns the tool reports the GPU writes into one message for the player. A success stays up a
 * moment even if it lasted a single step (a Splash), and is not overwritten by a complaint during
 * that moment; a complaint shows only while the button is held.
 */
export class Feedback {
  private seen = 0;
  private shown: (Message & { until: number }) | null = null;

  /** `allowed`: whether the hand's team may use tools now (the round's phase). */
  update(now: number, hand: Hand, held: boolean, report: ToolReport | undefined, load: Load, allowed = true): Message | null {
    if (report && report.okCount > this.seen) {
      this.seen = report.okCount;
      if (report.okTool === hand.tool) {
        this.shown = { text: success(report.okTool, report.okCode, report.okAmount, load, hand), ok: true, until: now + showFor };
      }
    }
    if (held) {
      let complaint: string | null = null;
      if (!allowed) complaint = hand.team === 'water' ? 'The water team waits until the flood' : 'The round is over';
      else if (hand.tool === 'push' && hand.pushLeft <= 1e-9) complaint = 'No Push left this round';
      else if (report && report.tool === hand.tool) complaint = problem(report.tool, report.code);
      const successShowing = this.shown?.ok && now < this.shown.until;
      if (complaint && !successShowing) this.shown = { text: complaint, ok: false, until: now + showFor };
    }
    if (!this.shown || (now >= this.shown.until && !held)) return null;
    return { text: this.shown.text, ok: this.shown.ok };
  }
}
