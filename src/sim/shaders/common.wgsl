struct Params {
  // Cells across (x) and along (y) the grid. Cell (x, y) is at y * width + x.
  width: u32,
  height: u32,
  dt: f32,
  dx: f32,
  gravity: f32,
  maxSpeed: f32,
  dryDepth: f32,
  friction: f32,
  exchange: f32,
  diffusion: f32,
  waterDensity: f32,
  sandDensity: f32,
  internalFriction: f32,
  cohesion0: f32,
  cohesion1: f32,
  cohesion2: f32,
  phi1: f32,
  phi2: f32,
  phi3: f32,
  shear: f32,
  lambda: f32,
  stressDepth: f32,
  idleSpeed: f32,
  idleSteps: f32,
  skipIdleTiles: f32,
  infiltration: f32,
  infiltrationDepth: f32,
  soakInstantly: f32,
  // What pure clay has instead of sand's values: cohesion it adds, exchange, friction, and the share
  // of sand's seepage.
  clayCohesion: f32,
  clayExchange: f32,
  clayFriction: f32,
  claySeepage: f32,
}

@group(0) @binding(0) var<uniform> P: Params;

// The last column and the last row.
fn lastX() -> i32 {
  return i32(P.width) - 1;
}

fn lastY() -> i32 {
  return i32(P.height) - 1;
}

// Whether a thread of a one-thread-per-cell dispatch has a cell (dispatches round up to whole workgroups).
fn outsideGrid(id: vec3u) -> bool {
  return id.x >= P.width || id.y >= P.height;
}

fn index(x: i32, y: i32) -> u32 {
  return u32(y) * P.width + u32(x);
}

// The nearest cell inside the grid.
fn clampedIndex(x: i32, y: i32) -> u32 {
  return index(clamp(x, 0, lastX()), clamp(y, 0, lastY()));
}

// One step towards the east face's neighbour (axis 0) or the south face's (axis 1).
fn across(axis: u32) -> vec2i {
  return select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
}

// The share of some sand (its height) that is clay, 0 to 1.
fn clayShare(clay: f32, sand: f32) -> f32 {
  return select(0.0, clamp(clay / sand, 0.0, 1.0), clay > 0.0 && sand > P.dryDepth);
}

// Water inside sand after pure water soaks in. The paper fills sand up to its own height at once
// (§4.1.2, `soakInstantly`). Otherwise pure water soaks in at `infiltration` metres per second
// (zero during sand substeps), faster under deeper water, so it can run over wet sand before the
// sand takes it up. Water that no longer fits in the sand leaves it at once either way.
fn soaked(hs: f32, hw: f32, hm: f32) -> f32 {
  let full = min(hw + hm, hs);
  if (P.soakInstantly != 0.0) { return full; }
  let rate = P.infiltration * (1.0 + hw / P.infiltrationDepth);
  return min(full, hm + rate * P.dt);
}

// Whether pure water in a cell is still soaking into the sand under it.
fn soaking(hs: f32, hw: f32, hm: f32) -> bool {
  return P.soakInstantly == 0.0 && hw > P.dryDepth && hm < hs - P.dryDepth;
}

// 1 for each 8x8 tile simulated this step (see activity.wgsl).
@group(1) @binding(0) var<storage, read> activeTiles: array<u32>;

fn tileActive(x: i32, y: i32) -> bool {
  return activeTiles[u32(y / 8) * (P.width / 8u) + u32(x / 8)] != 0u;
}

// Barriers standing in the sandbox (shovels, the sluice's gate): the elevation in metres up to which
// each cell's east face (x) and south face (y) is blocked, from bedrock up; NO_BARRIER where nothing
// stands. The ground's height is in z, for passes that don't bind it.
@group(1) @binding(1) var barrier: texture_2d<f32>;
const NO_BARRIER = -1000.0;

fn barrierTop(x: i32, y: i32, axis: u32) -> f32 {
  return textureLoad(barrier, vec2i(x, y), 0)[axis];
}

fn groundAt(x: i32, y: i32) -> f32 {
  return textureLoad(barrier, vec2i(x, y), 0).z;
}

// How much of a layer `h` deep standing at `bottom` is above a barrier's top, and so can cross it.
fn passing(h: f32, bottom: f32, top: f32) -> f32 {
  return clamp(bottom + h - top, 0.0, h);
}

// Whether something may cross between cells a and b. Idle tiles change nothing, so their border
// with simulated tiles acts as a wall and nothing appears or vanishes there.
fn bothActive(a: vec2i, b: vec2i) -> bool {
  return tileActive(a.x, a.y) && tileActive(b.x, b.y);
}
