import { params } from '../sim/params';
import type { Simulator, StepTiming } from '../sim/simulator';
import { Gesture, type Action } from './gesture';
import type { Hand, Team, Vec2 } from './hand';

/**
 * A hand, where its player points, and the buttons: `held` is the left button, `right` the right
 * one, `shift` the Shift key. `holding`: whether the hand carries anything (for throws). Each step
 * fills in `action`, what the gesture came to; `gesture` is made on the first step if not given.
 */
export type Player = {
  hand: Hand;
  target: Vec2;
  held: boolean;
  right?: boolean;
  shift?: boolean;
  holding?: boolean;
  gesture?: Gesture;
  action?: Action;
};

/**
 * Runs `steps` simulation steps. In each, every hand moves towards its target, its gesture turns
 * the buttons into an action, and it uses its tool once at its fingertip (hand k is the
 * simulator's hand k); then the sandbox steps. Everything acts per step, never per frame, so a slow
 * frame that runs two steps does exactly what two fast frames do.
 */
export function advance(
  simulator: Simulator,
  players: Player[],
  steps: number,
  timing?: () => StepTiming | undefined,
  /** Whether a team's tools work now (the round's phase); all do without it. */
  allowed: (team: Team) => boolean = () => true,
): void {
  const dt = params.stepMs / 1000;
  for (let s = 0; s < steps; s++) {
    players.forEach((player, k) => {
      const { hand, target } = player;
      const before = hand.tip;
      hand.update(target, dt);
      player.gesture ??= new Gesture();
      const action = player.gesture.update(
        { left: player.held, right: player.right ?? false, shift: player.shift ?? false, pointer: target, holding: player.holding },
        hand.tip, dt);
      player.action = action;
      // Until the soft brushes come (fluent controls plan, Task 3), only a plain left stroke uses
      // the hand's old tool, at the fingertip, moving the way the fingertip moved this step.
      const using = (action.kind === 'grab' || action.kind === 'carve') && allowed(hand.team);
      const moved = { x: (hand.tip.x - before.x) / dt, y: (hand.tip.y - before.y) / dt };
      simulator.applyTool(k, hand.tool, hand.tip, moved, using);
    });
    simulator.step(timing?.());
  }
}
