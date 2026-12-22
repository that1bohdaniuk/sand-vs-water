/** The sandbox's size in metres, at every quality. Each side must be a multiple of 0.4 m (one 8-cell tile of 5 cm cells). */
export const strip = { width: 5.2, length: 30 };

/**
 * Simulation quality: the cell size and the water substeps that go with it. Halving the cells
 * needs twice the substeps: that keeps cellSize / substepSeconds() the same, and with it the
 * water's top speed (maxSpeed), the deepest stable water (maxStableDepth) and the stability of
 * the sand step (sandWaveCells).
 */
export const qualities = {
  standard: { cellSize: 0.05, waterSubsteps: 3 },
  high: { cellSize: 0.025, waterSubsteps: 6 },
};

export type Quality = keyof typeof qualities;

/** The parameters a quality sets: 104 x 600 cells at standard, 208 x 1200 at high. */
function qualityParams(quality: Quality) {
  const { cellSize, waterSubsteps } = qualities[quality];
  return {
    gridWidth: Math.round(strip.width / cellSize),
    gridHeight: Math.round(strip.length / cellSize),
    cellSize,
    waterSubsteps,
  };
}

const standard = qualityParams('standard');

/** All simulation constants live here. Lengths are metres, times are seconds unless named otherwise. */
export const params = {
  /**
   * Cells across the sandbox (x, east) and along it (y, south, away from the tap). Both are
   * multiples of the 8-cell tile. Set by the quality (see setQuality).
   * A simulator takes the size when it is created; changing it later needs a new simulator.
   */
  gridWidth: standard.gridWidth,
  gridHeight: standard.gridHeight,
  /** Width of one cell. Set by the quality. */
  cellSize: standard.cellSize,
  gravity: 9.81,
  /** Fixed time step in milliseconds, independent of the screen's refresh rate. */
  stepMs: 1000 / 60,
  /**
   * Water updates per step. Explicit gravity waves are stable only while sqrt(g·h)·Δt/Δx stays
   * below 1/√2, so this caps the water depth: about 4.1 m at both qualities (see maxStableDepth).
   * More substeps also allow faster flow (see maxSpeed). Set by the quality.
   */
  waterSubsteps: standard.waterSubsteps,
  /** T: sand updates per water update (paper §4.3, Algorithm 1). */
  sandSubsteps: 3,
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
  exchange: 1e5,
  /**
   * The paper's sand takes up pure water at once, up to its own height. Without that, pure water
   * soaks in at `infiltration` m/s, faster under deeper water, and can run over damp sand.
   */
  soakInstantly: true,
  /** How fast pure water soaks into sand that has room for it, m/s, under a thin film. */
  infiltration: 2e-5,
  /** Standing water this deep doubles the soak rate: deeper water presses in harder (Darcy). */
  infiltrationDepth: 0.01,
  /** c_d: how fast water spreads through sand, m²/s (paper §3.4.1). At most maxDiffusion(). */
  diffusion: 0.002,

  /** Sand stiffness, Pa. Kept low enough for the explicit sand step to stay stable (see sandWaveCells). */
  youngsModulus: 5e4,
  poissonRatio: 0.3,
  /**
   * Sand thinner than this carries no internal stress. The paper applies elastoplasticity to cells
   * "occupied by sand" without a threshold; films far thinner than a grain otherwise get violent
   * explicit forces and run away at the speed limit.
   */
  stressDepth: 0.001,
  /** c_f: friction between grains in the Drucker-Prager yield condition (paper §3.3.2). */
  internalFriction: 0.3,
  /** Cohesion c_c(φ) in Pa: c0 dry, rising to c1 at φ1 and c2 at φ2, gone at φ3 (paper §3.3.3, Figure 3). */
  cohesion0: 200,
  cohesion1: 3000,
  cohesion2: 4000,
  phi1: 0.2,
  phi2: 0.25,
  phi3: 0.33,

  /** Simulate only 8x8 tiles where something moves, plus a margin of one tile (design spec). */
  skipIdleTiles: true,
  /** A tile counts as moving while any speed in it is above this, m/s. */
  idleSpeed: 1e-3,
  /** Steps a tile keeps being simulated after it stops moving. */
  idleSteps: 60,

  /** Water or sand added per step while the mouse is held, in cubic metres. */
  pourPerStep: 0.02,
  /** Radius of the pour. */
  pourRadius: 0.4,
};

export type Params = typeof params;

/** The starting values, for scenes to reset to before applying their own. */
export const defaults: Readonly<Params> = { ...params };

/**
 * Switches to a quality, now and in the defaults that scenes reset to. Simulators and scenes made
 * before it keep their old grid, so call it before making them.
 */
export function setQuality(quality: Quality): void {
  Object.assign(params, qualityParams(quality));
  Object.assign(defaults, qualityParams(quality));
}

/**
 * Cells per 5 cm: 1 at standard, 2 at high. Scenes laid out in 5 cm cells multiply lengths by it,
 * so they keep their size in metres at every quality.
 */
export const cellsPer5cm = (): number => 0.05 / params.cellSize;

/** Where the centre of cell `c` is, counted in 5 cm cells (cell c itself at standard). */
export const in5cmCells = (c: number): number => (c + 0.5) / cellsPer5cm() - 0.5;

/**
 * Every gameplay number, as opposed to physics constants. All are starting values to tune in
 * playtests; the debug panel shows them. Scene layout values take effect when the scene (re)loads.
 */
export const gameplay = {
  /** Depth of the sand bed that covers the whole sandbox at the start, metres. */
  bedDepth: 0.25,
  /**
   * Starting saturation φ = water / (water + sand) of the bed: wet, as after rain, and at the
   * stickiest point of the cohesion curve (φ2). Above φ3 = 0.33 sand loses all cohesion.
   */
  startSaturation: 0.25,
  /** How far the ground falls from the top row to the far row, metres, per difficulty. */
  dropEasy: 0.1,
  dropNormal: 0.3,
  dropHard: 0.6,
  /**
   * The sluice's chamber: the top `chamberLength` metres of the strip, behind a gate that stands
   * `gateHeight` metres above the bed. Through the flood a spring at its side adds `springRate`
   * L/s. A water hand opens the gate by working it for `gateHoldTime` seconds.
   */
  chamberLength: 1,
  gateHeight: 0.35,
  springRate: 10,
  gateHoldTime: 1,
  /**
   * The basin below the gate: a sand rim across the strip `basinLength` further down,
   * `rimHeight` above the bed, holding a lake that starts `basinFreeboard` below the rim's crest.
   * The flow suits the 5.2 m strip: a wider strip has a bigger lake and needs more.
   * Through the flood a source pours into it in waves (wave*Rate below), so left alone it spills.
   */
  basinLength: 2.5,
  rimHeight: 0.2,
  basinFreeboard: 0.05,
  /** Top speed of a hand, m/s: a running 10-12 year old. */
  handMaxSpeed: 4.5,
  /** How fast a hand speeds up or slows down, m/s². */
  handAcceleration: 15,
  /** How far the fingertip reaches from the hand's body, metres. Within it the tip is the pointer. */
  armReach: 0.6,
  /** Seconds of holding a button for the flow to ramp from 10% to full. */
  flowRampTime: 1,
  /** Speed of the smoothed stroke above which a held button drags (carve, draw), m/s. */
  dragSpeed: 0.2,
  /** Length of the "lazy mouse" string that smooths strokes, metres. */
  strokeSmoothing: 0.15,
  /** A release throws if the pointer moved faster than `flickSpeed` m/s over the last `flickWindow` s. */
  flickSpeed: 3,
  flickWindow: 0.1,
  /** How far beyond the top edge a hand can go, metres: the tap is there. */
  tapZone: 1,
  /** Radius of a hand's brush, metres, and where its soft edge starts (share of the radius). */
  brushRadius: 0.3,
  brushFalloff: 0.4,
  /** The round: sand builds, then water floods; water wins by ruining this many of the three targets. */
  buildTime: 120,
  floodTime: 180,
  ruinedToWin: 2,
  /** The flood's three waves: seconds each lasts, seconds of lull after each but the last, and the source's rates, L/s. */
  waveTime: 50,
  lullTime: 15,
  wave1Rate: 30,
  wave2Rate: 40,
  wave3Rate: 50,
  lullRate: 5,
  /**
   * Field: size across and along the strip and its middle's distance from the top, metres, against
   * the left side. Ruined when more than `fieldShare` of it is under `fieldDepth` metres of water
   * for `targetHold` seconds.
   */
  fieldWidth: 2,
  fieldLength: 1.5,
  fieldY: 14,
  fieldDepth: 0.03,
  fieldShare: 0.5,
  /** Well: width, distance from the top and from the right side, metres. Ruined once `wellLimit` litres ran into it. */
  wellWidth: 0.4,
  wellY: 21,
  wellFromSide: 1,
  wellLimit: 20,
  /** House: size and distance from the top, metres, in the middle. Ruined when the mean depth on it is above `houseDepth` metres for `targetHold` seconds. */
  houseSize: 0.8,
  houseY: 28,
  houseDepth: 0.05,
  targetHold: 3,
  /** Seconds the result shows before the teams swap and the next round starts: time to read it and copy the summary. */
  resultTime: 20,
  /** Sand a hand holds, litres, and how fast it grabs, pours and carves sand at full strength, L/s. */
  sandCarry: 30,
  sandRate: 30,
  /** Water a water hand holds, and the sand team's hand, litres; how fast hands take and pour water, L/s. */
  waterCarry: 50,
  sandTeamWater: 5,
  waterRate: 25,
  /** Draw: width of the ridge it builds, metres. Carve: width of the bank on each side of the channel, metres. */
  ridgeWidth: 0.4,
  bankWidth: 0.15,
  /** Pat: share of the gap to the target height closed per second at full strength. */
  patRate: 4,
  /** Extra cohesion pat gives the sand, Pa, and how long a press at full strength takes to give all of it, s. */
  packBonus: 3000,
  packTime: 0.5,
  /**
   * Clay: what a cell of pure clay has instead of sand's values (a mix lies in between): cohesion it
   * adds at any wetness, Pa; how strongly water inside drags it, kg/(m³·s); friction with the ground;
   * and the share of sand's seepage. Hands dig and pour it at `clayPace` of the speed of sand.
   */
  clayCohesion: 6000,
  clayExchange: 1e6,
  clayFriction: 1,
  claySeepage: 0.1,
  clayPace: 1 / 3,
  /** The two clay patches: size, distance from their side (right, then left) to their edge, and from the top, metres. */
  claySize: 0.4,
  clayFromSide: 0.3,
  clayY1: 10,
  clayY2: 20,
  /**
   * Shovels: the blade's width and how far its top stands above the sand where it is planted, metres.
   * It falls after `shovelTipTime` seconds in a row under more than `shovelLimit` newtons. A hand
   * within `shovelGrab` metres of one picks it up. The rack: the first shovel's middle, metres.
   */
  shovelWidth: 0.6,
  shovelHeight: 0.4,
  shovelLimit: 250,
  shovelTipTime: 0.5,
  shovelGrab: 0.15,
  rackX: 0.4,
  rackY: 15.1,
  /** Throw: how far the ball lands at full strength, metres, and how long it flies, seconds (sets the water's speed). */
  throwRange: 3,
  throwFlight: 0.4,
  /** The ghost ridge: metres between the points it keeps along a stroke (it keeps the last 16 segments). */
  ghostSpacing: 0.15,
  /** Loudness of the hands' sounds, 0 (off) to 1. M mutes and unmutes. */
  soundVolume: 0.5,
  /**
   * Share of the view's height, at the top and at the bottom, where the pointer scrolls the camera.
   * In the middle rectangle between the two bands the camera stays still.
   */
  cameraPanZone: 0.15,
  /** Scrolling speed with the pointer at the very edge, m/s: as fast as a hand runs. */
  cameraPanSpeed: 4.5,
  /** The camera's centre stays this far from the ends and sides of the strip, metres. */
  cameraEndMargin: 1.5,
  /** Metres from the camera to the point it looks at, and how steeply it looks down, degrees. */
  cameraDistance: 7,
  cameraTilt: 45,
};

export type Gameplay = typeof gameplay;

export const gameplayDefaults: Readonly<Gameplay> = { ...gameplay };

/** Deepest water the explicit water step handles without ringing, in metres. */
export function maxStableDepth(): number {
  return (params.cellSize / substepSeconds()) ** 2 / (2 * params.gravity);
}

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

export function sandSubstepSeconds(): number {
  return substepSeconds() / params.sandSubsteps;
}

/** Lamé parameters of the sand: shear modulus μ and λ. */
export function lame(): { shear: number; lambda: number } {
  const E = params.youngsModulus;
  const nu = params.poissonRatio;
  return { shear: E / (2 * (1 + nu)), lambda: (E * nu) / ((1 + nu) * (1 - 2 * nu)) };
}

/** Cells an elastic wave in the sand crosses per sand substep. Above about 0.7 the sand step blows up. */
export function sandWaveCells(): number {
  const { shear, lambda } = lame();
  return (Math.sqrt((2 * shear + lambda) / params.sandDensity) * sandSubstepSeconds()) / params.cellSize;
}
