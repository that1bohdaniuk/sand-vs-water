// Integrate a layer's velocity: semi-Lagrangian advection, then the pressure gradient.
// Pure water and water inside sand follow paper §4.1.3 (Eq. 3, 4), sand follows §4.2.3 (Eq. 6).

// 0 pure water, 1 water inside sand, 2 sand.
override layer: u32;

@group(0) @binding(1) var<storage, read> ground: array<f32>;
// What the layer rests on above the ground: water inside sand under pure water, else zero.
@group(0) @binding(2) var<storage, read> below: array<f32>;
@group(0) @binding(3) var<storage, read> h: array<f32>;
// Pure water pressing on the layer from above: zero for pure water itself.
@group(0) @binding(4) var<storage, read> above: array<f32>;
@group(0) @binding(5) var<storage, read> vel: array<vec2f>;
// The sand, which pure water stands on when soaking is limited (see soaked in common.wgsl).
@group(0) @binding(6) var<storage, read> sand: array<f32>;
@group(0) @binding(7) var<storage, read_write> velOut: array<vec2f>;

// Pure water weighs on sand by the ratio of densities (Eq. 6).
fn aboveWeight() -> f32 {
  switch layer {
    case 0u: { return 0.0; }
    case 1u: { return 1.0; }
    default: { return P.waterDensity / P.sandDensity; }
  }
}

// With the paper's instant soaking, pure water only exists over sand that is full of water, so it
// stands on the water inside the sand. With limited soaking it can lie on sand that still has room,
// and then it stands on the sand's surface: otherwise it would flow through walls.
fn bottom(i: u32) -> f32 {
  if (layer == 0u && P.soakInstantly == 0.0) { return ground[i] + sand[i]; }
  return ground[i] + below[i];
}
fn top(i: u32) -> f32 { return bottom(i) + h[i]; }
// The height whose slope drives the layer: H + hw + hwMixed for water, H + hs + ρw/ρs·hw for sand.
fn level(i: u32) -> f32 { return top(i) + aboveWeight() * above[i]; }

fn uAt(x: i32, y: i32) -> f32 {
  if (x < 0 || x >= lastX()) { return 0.0; }
  return vel[index(x, clamp(y, 0, lastY()))].x;
}

fn vAt(x: i32, y: i32) -> f32 {
  if (y < 0 || y >= lastY()) { return 0.0; }
  return vel[index(clamp(x, 0, lastX()), y)].y;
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

// New speed on the face between cells a and b (b is east or south of a), blocked up to `barrier`.
fn faceSpeed(advected: f32, a: u32, b: u32, barrier: f32) -> f32 {
  let wetA = h[a] > P.dryDepth;
  let wetB = h[b] > P.dryDepth;
  // Nothing moves where the layer is absent on both sides, or against higher ground on the empty side.
  if (!wetA && !wetB) { return 0.0; }
  if (!wetB && top(a) <= bottom(b)) { return 0.0; }
  if (!wetA && top(b) <= bottom(a)) { return 0.0; }
  // Below a barrier's top nothing moves; above it, only what stands higher drives the flow.
  if (top(a) <= barrier && top(b) <= barrier) { return 0.0; }
  let speed = advected - P.dt * P.gravity * (max(level(b), barrier) - max(level(a), barrier)) / P.dx;
  return clamp(speed, -P.maxSpeed, P.maxSpeed);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (outsideGrid(id)) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    velOut[c] = vel[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  let cellsPerStep = P.dt / P.dx;

  var out = vec2f(0.0);
  if (x < lastX()) {
    let at = vec2f(f32(x) + 1.0, f32(y) + 0.5);
    let back = at - cellsPerStep * vec2f(vel[i].x, sampleV(at));
    out.x = faceSpeed(sampleU(back), i, index(x + 1, y), barrierTop(x, y, 0u));
  }
  if (y < lastY()) {
    let at = vec2f(f32(x) + 0.5, f32(y) + 1.0);
    let back = at - cellsPerStep * vec2f(sampleU(at), vel[i].y);
    out.y = faceSpeed(sampleV(back), i, index(x, y + 1), barrierTop(x, y, 1u));
  }
  velOut[i] = out;
}
