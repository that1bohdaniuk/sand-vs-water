import { params } from '../sim/params';
import type { Simulator, StepTiming } from '../sim/simulator';
import type { Hand, Team, Vec2 } from './hand';

/** A hand, where its player points, and whether the button is held. */
export type Player = { hand: Hand; target: Vec2; held: boolean };

/**
 * Runs `steps` simulation steps. In each, every hand moves towards its target and uses its tool
 * once at its fingertip (hand k is the simulator's hand k), then the sandbox steps. Tools act per step, never per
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
      const before = hand.tip;
      hand.update(target, dt);
      // The tool works where the fingertip is, moving the way the fingertip moved this step.
      const moved = { x: (hand.tip.x - before.x) / dt, y: (hand.tip.y - before.y) / dt };
      simulator.applyTool(k, hand.tool, hand.tip, moved, held && allowed(hand.team));
    });
    simulator.step(timing?.());
  }
}
