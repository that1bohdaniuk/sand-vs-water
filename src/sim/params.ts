/** All simulation constants live here. Lengths are metres, times are seconds unless named otherwise. */
export const params = {
  /** Cells per side of the square grid. */
  grid: 256,
  /** Width of one cell. 256 cells make a 12.8 m sandbox. */
  cellSize: 0.05,
  gravity: 9.81,
  /** Fixed time step in milliseconds, independent of the screen's refresh rate. */
  stepMs: 1000 / 60,
  /** Water updates per step. More allows faster flow. */
  waterSubsteps: 2,
  /** Most steps run in one frame, so a hitch can't snowball. */
  maxStepsPerFrame: 4,
  /** Cells shallower than this count as dry. */
  dryDepth: 1e-4,

  waterDensity: 1000,
  /** Mass density of sand, kg/m³. */
  sandDensity: 1600,
  /** μ: sand-ground friction coefficient (paper §3.3.1). Dry sand settles at slopes up to μ. */
  friction: 0.6,
  /** c_e: how strongly water inside sand drags the sand along, kg/(m³·s) (paper §3.4.2). */
  exchange: 2000,
  /** c_d: how fast water spreads through sand, m²/s (paper §3.4.1). At most maxDiffusion(). */
  diffusion: 0.01,

  /** Water or sand added per step while the mouse is held, in cubic metres. */
  pourPerStep: 0.02,
  /** Radius of the pour, in cells. */
  pourRadius: 8,
};

/** Time per substep in seconds. */
export function substepSeconds(): number {
  return params.stepMs / 1000 / params.waterSubsteps;
}

/**
 * The paper keeps the simulation stable by limiting speed. Up to a quarter cell per
 * substep, a cell can never send out more than it holds, so nothing is created.
 */
export function maxSpeed(): number {
  return (0.25 * params.cellSize) / substepSeconds();
}

/** Above this, the explicit seepage step of paper §4.1.1 creates water from nothing. */
export function maxDiffusion(): number {
  return (0.25 * params.cellSize ** 2) / substepSeconds();
}
