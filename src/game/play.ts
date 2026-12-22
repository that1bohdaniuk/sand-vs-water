import { params } from '../sim/params';
import type { Simulator, StepTiming } from '../sim/simulator';
import { Gesture, type Action } from './gesture';
import type { Hand, Team, Vec2 } from './hand';
import type { Shovels } from './shovel';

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
 * the buttons into an action, and the simulator applies that action with the hand's brush (hand k
 * is the simulator's hand k); then the sandbox steps. Everything acts per step, never per frame, so a slow
 * frame that runs two steps does exactly what two fast frames do.
 */
export function advance(
  simulator: Simulator,
  players: Player[],
  steps: number,
  timing?: () => StepTiming | undefined,
  /** Whether a team's tools work now (the round's phase); all do without it. */
  allowed: (team: Team) => boolean = () => true,
  /** The shovels: a hand busy with one moves no sand. */
  shovels?: Shovels,
): void {
  const dt = params.stepMs / 1000;
  for (let s = 0; s < steps; s++) {
    players.forEach((player, k) => {
      const { hand, target } = player;
      hand.update(target, dt);
      const busy = shovels && allowed(hand.team)
        && shovels.handle(k, hand.team, { left: player.held, right: player.right ?? false, empty: !player.holding }, hand.tip);
      player.gesture ??= new Gesture();
      const action = player.gesture.update(
        { left: !busy && player.held, right: !busy && (player.right ?? false), shift: player.shift ?? false, pointer: target, holding: player.holding },
        hand.tip, dt);
      player.action = action;
      // Outside its team's phase a hand still moves, but its actions do nothing.
      simulator.apply(k, hand.team, allowed(hand.team) ? action : { ...action, kind: 'idle', strength: 0 });
    });
    simulator.step(timing?.());
  }
}
