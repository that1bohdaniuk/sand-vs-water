import { params } from '../sim/params';
import type { Simulator, StepTiming } from '../sim/simulator';
import type { Hand, Team, Vec2 } from './hand';

/** A hand, where its player points, and whether the button is held. */
export type Player = { hand: Hand; target: Vec2; held: boolean };

/**
 * Runs `steps` simulation steps. In each, every hand moves towards its target and uses its tool
 * once (hand k is the simulator's hand k), then the sandbox steps. Tools act per step, never per
 * frame, so a slow frame that runs two steps does exactly what two fast frames do.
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
    players.forEach(({ hand, target, held }, k) => {
      hand.update(target, dt);
      // Push is rationed: holding it uses up the hand's Push time, and when that is gone it does nothing.
      let using = held && allowed(hand.team);
      if (using && hand.tool === 'push') {
        // Rounding leaves a hair of time after the last full step: that counts as used up.
        using = hand.pushLeft > 1e-9;
        hand.pushLeft = Math.max(0, hand.pushLeft - dt);
      }
      simulator.applyTool(k, hand.tool, hand.pos, hand.vel, using);
    });
    simulator.step(timing?.());
  }
}
