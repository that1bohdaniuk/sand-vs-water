// Integrate water velocity (paper §4.1.3): semi-Lagrangian advection, then the pressure gradient.
@group(0) @binding(1) var<storage, read> ground: array<f32>;
@group(0) @binding(2) var<storage, read> h: array<f32>;
@group(0) @binding(3) var<storage, read> u: array<f32>;
@group(0) @binding(4) var<storage, read> v: array<f32>;
@group(0) @binding(5) var<storage, read_write> uOut: array<f32>;
@group(0) @binding(6) var<storage, read_write> vOut: array<f32>;

fn uAt(x: i32, y: i32) -> f32 {
  if (x < 0 || x >= i32(P.n) - 1) { return 0.0; }
  return u[index(x, clamp(y, 0, i32(P.n) - 1))];
}

fn vAt(x: i32, y: i32) -> f32 {
  if (y < 0 || y >= i32(P.n) - 1) { return 0.0; }
  return v[index(clamp(x, 0, i32(P.n) - 1), y)];
}

// Positions are in cells. u[x, y] lives at (x + 1, y + 0.5), v[x, y] at (x + 0.5, y + 1).
fn sampleU(p: vec2f) -> f32 {
  let q = p - vec2f(1.0, 0.5);
  let b = vec2i(floor(q));
  let f = q - floor(q);
  return mix(mix(uAt(b.x, b.y), uAt(b.x + 1, b.y), f.x), mix(uAt(b.x, b.y + 1), uAt(b.x + 1, b.y + 1), f.x), f.y);
}

fn sampleV(p: vec2f) -> f32 {
  let q = p - vec2f(0.5, 1.0);
  let b = vec2i(floor(q));
  let f = q - floor(q);
  return mix(mix(vAt(b.x, b.y), vAt(b.x + 1, b.y), f.x), mix(vAt(b.x, b.y + 1), vAt(b.x + 1, b.y + 1), f.x), f.y);
}

// New speed on the face between cells a and b (b is east or south of a).
fn faceSpeed(advected: f32, a: u32, b: u32) -> f32 {
  let wetA = h[a] > P.dryDepth;
  let wetB = h[b] > P.dryDepth;
  let levelA = ground[a] + h[a];
  let levelB = ground[b] + h[b];
  // Nothing moves between two dry cells, or against dry ground higher than the water.
  if (!wetA && !wetB) { return 0.0; }
  if (!wetB && levelA <= ground[b]) { return 0.0; }
  if (!wetA && levelB <= ground[a]) { return 0.0; }
  let speed = advected - P.dt * P.gravity * (levelB - levelA) / P.dx;
  return clamp(speed, -P.maxSpeed, P.maxSpeed);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  let cellsPerStep = P.dt / P.dx;

  var east = 0.0;
  if (x < i32(P.n) - 1) {
    let at = vec2f(f32(x) + 1.0, f32(y) + 0.5);
    let back = at - cellsPerStep * vec2f(u[i], sampleV(at));
    east = faceSpeed(sampleU(back), i, index(x + 1, y));
  }
  uOut[i] = east;

  var south = 0.0;
  if (y < i32(P.n) - 1) {
    let at = vec2f(f32(x) + 0.5, f32(y) + 1.0);
    let back = at - cellsPerStep * vec2f(sampleU(at), v[i]);
    south = faceSpeed(sampleV(back), i, index(x, y + 1));
  }
  vOut[i] = south;
}
