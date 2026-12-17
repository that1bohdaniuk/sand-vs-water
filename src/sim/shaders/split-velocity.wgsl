// Momentum exchange between pure water and water inside sand (paper §4.1.2, M^{w→w̄}).
// Runs right before split-height moves water between the two, and reads the heights before the move.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> hw: array<f32>;
@group(0) @binding(3) var<storage, read> hm: array<f32>;
@group(0) @binding(4) var<storage, read> velW: array<vec2f>;
@group(0) @binding(5) var<storage, read> velM: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> velWOut: array<vec2f>;
@group(0) @binding(7) var<storage, read_write> velMOut: array<vec2f>;

// How much water becomes water inside sand in cell i (negative: it leaves the sand).
fn soaked(i: u32) -> f32 {
  return min(hw[i] + hm[i], hs[i]) - hm[i];
}

// New (pure, mixed) speeds on the face between cells a and b. Water that changes layer takes
// its speed with it, as in the paper's upwind formula; the receiving layer's speed becomes the
// depth-weighted average and the giving layer keeps its speed.
fn exchange(a: u32, b: u32, axis: u32) -> vec2f {
  let uw = velW[a][axis];
  let um = velM[a][axis];
  let moved = 0.5 * (soaked(a) + soaked(b));
  if (moved > 0.0) {
    let mixed = 0.5 * (hm[a] + hm[b]);
    let total = mixed + moved;
    return vec2f(uw, (mixed * um + moved * uw) / total);
  }
  let pure = 0.5 * (hw[a] + hw[b]);
  let total = pure - moved;
  if (total <= 0.0) { return vec2f(uw, um); }
  return vec2f((pure * uw - moved * um) / total, um);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    velWOut[c] = velW[c]; velMOut[c] = velM[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  var east = vec2f(0.0);
  var south = vec2f(0.0);
  if (x < last()) { east = exchange(i, index(x + 1, y), 0u); }
  if (y < last()) { south = exchange(i, index(x, y + 1), 1u); }
  velWOut[i] = vec2f(east.x, south.x);
  velMOut[i] = vec2f(east.y, south.y);
}
