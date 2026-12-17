import { describe, expect, it } from 'vitest';
import { Feedback } from '../../src/game/feedback';
import { Hand } from '../../src/game/hand';
import { gameplay } from '../../src/sim/params';
import type { Load } from '../../src/sim/simulator';
import type { ToolReport } from '../../src/sim/tools';

const empty: Load = { sand: 0, sandWater: 0, water: 0 };
const report = (r: Partial<ToolReport>): ToolReport => ({
  tool: 'carry', code: 'idle', amount: 0, okCount: 0, okTool: 'carry', okCode: 'idle', okAmount: 0, ...r,
});

describe('tool messages', () => {
  it('says what a working tool did, in green', () => {
    const feedback = new Feedback();
    const hand = new Hand('sand', { x: 2, y: 5 });
    const m = feedback.update(0, hand, true, report({ code: 'took', okCount: 1, okCode: 'took' }), { ...empty, sand: 0.0015 });
    expect(m).toEqual({ text: `Carry: digging, 1.5 of ${gameplay.sandCarry} L`, ok: true });
  });

  it('says why a tool did nothing, in orange, and what to do instead', () => {
    const feedback = new Feedback();
    const hand = new Hand('water', { x: 2, y: 5 });
    const m = feedback.update(0, hand, true, report({ tool: 'fill', code: 'notAtTap' }), empty);
    expect(m).toEqual({ text: 'Fill works only at the blue tap past the top end', ok: false });
  });

  it('keeps a one-step success on screen a moment, then says what is wrong', () => {
    const feedback = new Feedback();
    const hand = new Hand('water', { x: 2, y: 5 });
    hand.tool = 'splash';
    const splashed = report({ tool: 'splash', code: 'nothingToGive', okCount: 1, okTool: 'splash', okCode: 'gave', okAmount: 0.005 });
    expect(feedback.update(0, hand, true, splashed, empty)).toEqual({ text: 'Splash: threw 5.0 L', ok: true });
    expect(feedback.update(500, hand, true, splashed, empty)).toEqual({ text: 'Splash: threw 5.0 L', ok: true });
    expect(feedback.update(1500, hand, true, splashed, empty)).toEqual({ text: 'Nothing to splash: fill up at the tap first', ok: false });
  });

  it('a Push with no time left says so', () => {
    const feedback = new Feedback();
    const hand = new Hand('water', { x: 2, y: 5 });
    hand.tool = 'push';
    hand.pushLeft = 0;
    expect(feedback.update(0, hand, true, report({ tool: 'push' }), empty)).toEqual({ text: 'No Push left this round', ok: false });
  });

  it('shows nothing once the button is let go and the last message has had its moment', () => {
    const feedback = new Feedback();
    const hand = new Hand('sand', { x: 2, y: 5 });
    feedback.update(0, hand, true, report({ code: 'nothingToTake' }), empty);
    expect(feedback.update(2000, hand, false, report({}), empty)).toBeNull();
  });

  it('a report from another tool than the one in hand is ignored', () => {
    const feedback = new Feedback();
    const hand = new Hand('sand', { x: 2, y: 5 });
    hand.tool = 'pack';
    expect(feedback.update(0, hand, true, report({ tool: 'carry', code: 'nothingToTake' }), empty)).toBeNull();
  });
});
