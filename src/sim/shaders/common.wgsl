struct Params {
  n: u32,
  dt: f32,
  dx: f32,
  gravity: f32,
  maxSpeed: f32,
  dryDepth: f32,
}

@group(0) @binding(0) var<uniform> P: Params;

fn index(x: i32, y: i32) -> u32 {
  return u32(y) * P.n + u32(x);
}
