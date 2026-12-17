struct Params {
  n: u32,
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
}

@group(0) @binding(0) var<uniform> P: Params;

fn last() -> i32 {
  return i32(P.n) - 1;
}

fn index(x: i32, y: i32) -> u32 {
  return u32(y) * P.n + u32(x);
}

// The nearest cell inside the grid.
fn clampedIndex(x: i32, y: i32) -> u32 {
  return index(clamp(x, 0, last()), clamp(y, 0, last()));
}

// One step towards the east face's neighbour (axis 0) or the south face's (axis 1).
fn across(axis: u32) -> vec2i {
  return select(vec2i(0, 1), vec2i(1, 0), axis == 0u);
}

// 1 for each 8x8 tile simulated this step (see activity.wgsl).
@group(1) @binding(0) var<storage, read> activeTiles: array<u32>;

fn tileActive(x: i32, y: i32) -> bool {
  return activeTiles[u32(y / 8) * (P.n / 8u) + u32(x / 8)] != 0u;
}

// Whether something may cross between cells a and b. Idle tiles change nothing, so their border
// with simulated tiles acts as a wall and nothing appears or vanishes there.
fn bothActive(a: vec2i, b: vec2i) -> bool {
  return tileActive(a.x, a.y) && tileActive(b.x, b.y);
}
