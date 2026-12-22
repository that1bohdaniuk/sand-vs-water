// Sand-ground friction (paper §4.2.4): slow the sand down, never past standing still.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> hm: array<f32>;
@group(0) @binding(3) var<storage, read> vel: array<vec2f>;
// Clay in the sand, metres, in .y.
@group(0) @binding(4) var<storage, read> pack: array<vec2f>;
@group(0) @binding(5) var<storage, read_write> velOut: array<vec2f>;

fn uAt(x: i32, y: i32) -> f32 {
  if (x < 0 || x >= lastX() || y < 0 || y > lastY()) { return 0.0; }
  return vel[index(x, y)].x;
}

fn vAt(x: i32, y: i32) -> f32 {
  if (y < 0 || y >= lastY() || x < 0 || x > lastX()) { return 0.0; }
  return vel[index(x, y)].y;
}

// `along` is the face's own speed, `side` the other component averaged onto the face.
fn slowed(a: u32, b: u32, along: f32, side: f32) -> f32 {
  let sand = 0.5 * (hs[a] + hs[b]);
  if (sand <= P.dryDepth) { return 0.0; }
  let mixed = 0.5 * (hm[a] + hm[b]);
  // Water in the sand lifts it (buoyancy), which lowers the friction.
  let weight = max(P.sandDensity * sand - P.waterDensity * mixed, 0.0) / (P.sandDensity * sand);
  let speed = length(vec2f(along, side));
  if (speed == 0.0) { return 0.0; }
  let mu = mix(P.friction, P.clayFriction, clayShare(pack[a].y + pack[b].y, hs[a] + hs[b]));
  return along * max((speed - P.dt * mu * P.gravity * weight) / speed, 0.0);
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
  var out = vec2f(0.0);
  if (x < lastX()) {
    let side = 0.25 * (vAt(x, y) + vAt(x + 1, y) + vAt(x, y - 1) + vAt(x + 1, y - 1));
    out.x = slowed(i, index(x + 1, y), vel[i].x, side);
  }
  if (y < lastY()) {
    let side = 0.25 * (uAt(x, y) + uAt(x - 1, y) + uAt(x, y + 1) + uAt(x - 1, y + 1));
    out.y = slowed(i, index(x, y + 1), vel[i].y, side);
  }
  velOut[i] = out;
}
