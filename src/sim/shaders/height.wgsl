// Integrate a height field (paper §4.1.2 Eq. 7, and §4.2.1 for sand), conservative upwind scheme.
@group(0) @binding(1) var<storage, read> h: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> hOut: array<f32>;

// What crosses the east face of (x, y), carried at the depth of the cell it comes from.
fn fluxEast(x: i32, y: i32) -> f32 {
  if (x < 0 || x >= last() || !bothActive(vec2i(x, y), vec2i(x + 1, y))) { return 0.0; }
  let speed = vel[index(x, y)].x;
  return max(speed, 0.0) * h[index(x, y)] + min(speed, 0.0) * h[index(x + 1, y)];
}

fn fluxSouth(x: i32, y: i32) -> f32 {
  if (y < 0 || y >= last() || !bothActive(vec2i(x, y), vec2i(x, y + 1))) { return 0.0; }
  let speed = vel[index(x, y)].y;
  return max(speed, 0.0) * h[index(x, y)] + min(speed, 0.0) * h[index(x, y + 1)];
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    hOut[c] = h[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  // Eq. 7 is printed with a plus sign. What flows out must be subtracted.
  let out = fluxEast(x, y) - fluxEast(x - 1, y) + fluxSouth(x, y) - fluxSouth(x, y - 1);
  // max() only removes rounding leftovers: the speed limit already keeps depth positive.
  hOut[index(x, y)] = max(h[index(x, y)] - P.dt / P.dx * out, 0.0);
}
