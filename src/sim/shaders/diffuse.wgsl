// Water spreading through sand (paper §4.1.1): explicit diffusion of hwMixed and its momentum.
@group(0) @binding(1) var<storage, read> h: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> hOut: array<f32>;
@group(0) @binding(4) var<storage, read_write> velOut: array<vec2f>;

// c_d Δt / Δx². The CPU keeps it at most 1/4, so every new value is a weighted average.
fn rate() -> f32 {
  return P.diffusion * P.dt / (P.dx * P.dx);
}

// Depth and momentum (depth · speed) on a face, or `fallback` beyond the walls (Neumann boundary).
fn face(x: i32, y: i32, axis: u32, fallback: vec2f) -> vec2f {
  let far = vec2i(x, y) + across(axis);
  if (x < 0 || y < 0 || far.x > last() || far.y > last() || !bothActive(vec2i(x, y), far)) { return fallback; }
  let i = index(x, y);
  let depth = 0.5 * (h[i] + h[index(far.x, far.y)]);
  return vec2f(depth, depth * vel[i][axis]);
}

// Momentum diffuses with the water that carries it: the new speed is momentum over depth,
// both diffused the same way. The paper's printed velocity update divides by h without
// accounting for h's own change. See the ledger ruling for Task 3.
fn diffuseFace(x: i32, y: i32, axis: u32) -> f32 {
  let far = vec2i(x, y) + across(axis);
  if (far.x > last() || far.y > last()) { return 0.0; }
  let c = face(x, y, axis, vec2f(0.0));
  let o = across(1u - axis);
  let sum = face(far.x, far.y, axis, c) + face(x - across(axis).x, y - across(axis).y, axis, c)
    + face(x + o.x, y + o.y, axis, c) + face(x - o.x, y - o.y, axis, c);
  let next = c + rate() * (sum - 4.0 * c);
  if (next.x <= 0.0) { return vel[index(x, y)][axis]; }
  return next.y / next.x;
}

fn neighbour(x: i32, y: i32, fallback: f32) -> f32 {
  if (x < 0 || y < 0 || x > last() || y > last() || !tileActive(x, y)) { return fallback; }
  return h[index(x, y)];
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    hOut[c] = h[c]; velOut[c] = vel[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  // Neighbours beyond a wall or in an idle tile are the cell itself, so nothing crosses there.
  let sum = neighbour(x + 1, y, h[i]) + neighbour(x - 1, y, h[i]) + neighbour(x, y + 1, h[i]) + neighbour(x, y - 1, h[i]);
  hOut[i] = h[i] + rate() * (sum - 4.0 * h[i]);
  velOut[i] = vec2f(diffuseFace(x, y, 0u), diffuseFace(x, y, 1u));
}
