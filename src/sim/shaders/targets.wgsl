// The three targets (src/game/targets.ts). `wellMain` runs every step: pure water in the well's
// cells leaves the sandbox and is counted. `measureMain` runs only when the game asks, about every
// 10 frames: how much of the field is under water, and how deep the water on the house is.
struct Targets {
  // Rectangles as (x0, y0, x1, y1), metres.
  field: vec4f,
  house: vec4f,
  // The well's centre and radius, and the depth (m) from which a cell of the field counts as wet.
  well: vec3f,
  wetDepth: f32,
  // The sluice's chamber, metres; empty without one.
  chamber: vec4f,
}

@group(0) @binding(1) var<uniform> T: Targets;
@group(0) @binding(2) var<storage, read_write> hw: array<f32>;
struct Measured {
  // Microlitres that ran into the well, as a 64-bit integer (see drain.wgsl): low word, high word.
  well: vec2u,
  fieldWetShare: f32,
  houseDepth: f32,
  chamberDepth: f32,
}
@group(0) @binding(3) var<storage, read_write> measured: Measured;

const THREADS = 256u;
var<workgroup> partial: array<vec4f, THREADS>;

// Leaves the sum of every thread's `v` in partial[0].
fn sum(k: u32, v: vec4f) {
  partial[k] = v;
  workgroupBarrier();
  for (var s = THREADS / 2u; s > 0u; s /= 2u) {
    if (k < s) { partial[k] += partial[k + s]; }
    workgroupBarrier();
  }
}

// The cells a rectangle in metres touches: lowest corner and size.
struct Box { low: vec2i, size: vec2i }

fn box(r: vec4f) -> Box {
  let low = max(vec2i(floor(r.xy / P.dx)), vec2i(0));
  let high = min(vec2i(floor(r.zw / P.dx)), vec2i(lastX(), lastY()));
  return Box(low, max(high - low + 1, vec2i(0)));
}

fn cellAt(b: Box, n: u32) -> vec2i {
  return b.low + vec2i(i32(n) % b.size.x, i32(n) / b.size.x);
}

fn centre(c: vec2i) -> vec2f {
  return (vec2f(c) + 0.5) * P.dx;
}

// How many cells of a rectangle there are for thread k, how many are at least T.wetDepth deep, and
// their depths added up.
fn over(k: u32, r: vec4f) -> vec3f {
  let b = box(r);
  var here = vec3f(0.0);
  for (var n = k; n < u32(b.size.x * b.size.y); n += THREADS) {
    let c = cellAt(b, n);
    let p = centre(c);
    if (all(p > r.xy) && all(p < r.zw)) {
      let depth = hw[index(c.x, c.y)];
      here += vec3f(1.0, select(0.0, 1.0, depth >= T.wetDepth), depth);
    }
  }
  return here;
}

@compute @workgroup_size(THREADS)
fn wellMain(@builtin(local_invocation_index) k: u32) {
  let b = box(vec4f(T.well.xy - T.well.z, T.well.xy + T.well.z));
  var taken = 0.0;
  for (var n = k; n < u32(b.size.x * b.size.y); n += THREADS) {
    let c = cellAt(b, n);
    if (distance(centre(c), T.well.xy) < T.well.z) {
      let i = index(c.x, c.y);
      taken += hw[i];
      hw[i] = 0.0;
    }
  }
  sum(k, vec4f(taken, 0.0, 0.0, 0.0));
  if (k == 0u) {
    // Depth times cell area is cubic metres; 1e9 microlitres per cubic metre.
    let low = measured.well.x + u32(round(partial[0].x * P.dx * P.dx * 1e9));
    if (low < measured.well.x) { measured.well.y += 1u; }
    measured.well.x = low;
  }
}

@compute @workgroup_size(THREADS)
fn measureMain(@builtin(local_invocation_index) k: u32) {
  sum(k, vec4f(over(k, T.field), 0.0));
  if (k == 0u) { measured.fieldWetShare = partial[0].y / max(partial[0].x, 1.0); }
  workgroupBarrier();
  sum(k, vec4f(over(k, T.house), 0.0));
  if (k == 0u) { measured.houseDepth = partial[0].z / max(partial[0].x, 1.0); }
  workgroupBarrier();
  sum(k, vec4f(over(k, T.chamber), 0.0));
  if (k == 0u) { measured.chamberDepth = partial[0].z / max(partial[0].x, 1.0); }
}
