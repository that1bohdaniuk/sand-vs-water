/** All simulation constants live here. Lengths are metres, times are seconds unless named otherwise. */
export const params = {
  /** Cells per side of the square grid. */
  grid: 256,
  /** Width of one cell. 256 cells make a 12.8 m sandbox. */
  cellSize: 0.05,
  gravity: 9.81,
  /** Fixed time step in milliseconds, independent of the screen's refresh rate. */
  stepMs: 1000 / 60,
  /** Water updates per step. Must be even. More allows faster flow. */
  waterSubsteps: 2,
  /** Most steps run in one frame, so a hitch can't snowball. */
  maxStepsPerFrame: 4,
  /** Cells shallower than this count as dry. */
  dryDepth: 1e-4,
  /** Water added per step while the mouse is held, in cubic metres. */
  pourPerStep: 0.02,
  /** Radius of the pour, in cells. */
  pourRadius: 8,
};

/**
 * The paper keeps the simulation stable by limiting speed. Up to a quarter cell per
 * substep, a cell can never send out more water than it holds, so none is created.
 */
export function maxSpeed(): number {
  return (0.25 * params.cellSize) / (params.stepMs / 1000 / params.waterSubsteps);
}
