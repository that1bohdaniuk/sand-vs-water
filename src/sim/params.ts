/** All simulation constants live here. */
export const params = {
  /** Cells per side of the square grid. */
  grid: 256,
  /** Fixed time step in milliseconds, independent of the screen's refresh rate. */
  stepMs: 1000 / 60,
  /** Most steps run in one frame, so a hitch can't snowball. */
  maxStepsPerFrame: 4,
};
