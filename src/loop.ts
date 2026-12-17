import { params } from './sim/params';

/** How many fixed steps fit into the elapsed time, capped after a hitch. */
export function stepsFor(elapsedMs: number): number {
  return Math.min(params.maxStepsPerFrame, Math.floor(elapsedMs / params.stepMs));
}
