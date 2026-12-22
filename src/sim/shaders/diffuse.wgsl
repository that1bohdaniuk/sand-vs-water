// Water spreading through sand (paper §4.1.1): explicit diffusion of hwMixed and its momentum.
@group(0) @binding(1) var<storage, read> h: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
@group(0) @binding(3) var<storage, read> hs: array<f32>;
// Clay in the sand, metres, in .y.
@group(0) @binding(4) var<storage, read> pack: array<vec2f>;
@group(0) @binding(5) var<storage, read_write> hOut: array<f32>;
@group(0) @binding(6) var<storage, read_write> velOut: array<vec2f>;

// c_d Δt / Δx². The CPU keeps it at most 1/4, so every new value is a weighted average.
fn rate() -> f32 {
  return P.diffusion * P.dt / (P.dx * P.dx);
}

// How easily water seeps between two neighbours: 1 through sand, down to P.claySeepage through clay,
// not at all past a barrier. `p` is the west or north one, whose face lies between them.
fn seepage(p: vec2i, q: vec2i) -> f32 {
  if (barrierTop(p.x, p.y, select(1u, 0u, q.x > p.x)) > NO_BARRIER) { return 0.0; }
  let a = index(p.x, p.y);
  let b = index(q.x, q.y);
  return mix(1.0, P.claySeepage, clayShare(pack[a].y + pack[b].y, hs[a] + hs[b]));
}

// Depth and momentum (depth · speed) on a face, or `fallback` beyond the walls (Neumann boundary).
fn face(x: i32, y: i32, axis: u32, fallback: vec2f) -> vec2f {
  let far = vec2i(x, y) + across(axis);
  if (x < 0 || y < 0 || far.x > lastX() || far.y > lastY() || !bothActive(vec2i(x, y), far)) { return fallback; }
  let i = index(x, y);
  let depth = 0.5 * (h[i] + h[index(far.x, far.y)]);
  return vec2f(depth, depth * vel[i][axis]);
}

// Momentum diffuses with the water that carries it: the new speed is momentum over depth,
// both diffused the same way. The paper's printed velocity update divides by h without
// accounting for h's own change. See the ledger ruling for Task 3.
fn diffuseFace(x: i32, y: i32, axis: u32) -> f32 {
  let far = vec2i(x, y) + across(axis);
  if (far.x > lastX() || far.y > lastY()) { return 0.0; }
  let c = face(x, y, axis, vec2f(0.0));
  let o = across(1u - axis);
  let sum = face(far.x, far.y, axis, c) + face(x - across(axis).x, y - across(axis).y, axis, c)
    + face(x + o.x, y + o.y, axis, c) + face(x - o.x, y - o.y, axis, c);
  let next = c + rate() * seepage(vec2i(x, y), far) * (sum - 4.0 * c);
  if (next.x <= 0.0) { return vel[index(x, y)][axis]; }
  return next.y / next.x;
}

// The depth in the neighbour (x, y) of cell c, and how easily water seeps between them, in .x (their
// product) and .y. A neighbour beyond a wall or in an idle tile is the cell itself, so nothing crosses.
fn neighbour(c: vec2i, x: i32, y: i32) -> vec2f {
  if (x < 0 || y < 0 || x > lastX() || y > lastY() || !tileActive(x, y)) { return vec2f(h[index(c.x, c.y)], 1.0); }
  let n = vec2i(x, y);
  let s = seepage(min(c, n), max(c, n));
  return vec2f(s * h[index(x, y)], s);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (outsideGrid(id)) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    hOut[c] = h[c]; velOut[c] = vel[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  let c = vec2i(x, y);
  let sum = neighbour(c, x + 1, y) + neighbour(c, x - 1, y) + neighbour(c, x, y + 1) + neighbour(c, x, y - 1);
  hOut[i] = h[i] + rate() * (sum.x - sum.y * h[i]);
  velOut[i] = vec2f(diffuseFace(x, y, 0u), diffuseFace(x, y, 1u));
}
