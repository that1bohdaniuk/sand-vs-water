import type { Params } from './params';

/** Cohesion of sand at water saturation φ, in Pa: the piecewise line of paper §3.3.3, Figure 3. */
export function cohesion(phi: number, p: Params): number {
  if (phi < p.phi1) return p.cohesion0 + (phi * (p.cohesion1 - p.cohesion0)) / p.phi1;
  if (phi < p.phi2) return p.cohesion1 + ((phi - p.phi1) * (p.cohesion2 - p.cohesion1)) / (p.phi2 - p.phi1);
  if (phi <= p.phi3) return (p.cohesion2 * (p.phi3 - phi)) / (p.phi3 - p.phi2);
  return 0;
}
