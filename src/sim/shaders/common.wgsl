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
