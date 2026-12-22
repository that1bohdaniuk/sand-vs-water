// Integrate a height field (paper §4.1.2 Eq. 7, and §4.2.1 for sand), conservative upwind scheme.
@group(0) @binding(1) var<storage, read> h: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
// What the layer stands on above the ground: the sand under pure water, zero for water inside sand.
@group(0) @binding(3) var<storage, read> below: array<f32>;
@group(0) @binding(4) var<storage, read_write> hOut: array<f32>;

// How much of the layer in cell (x, y) can cross a face blocked up to `top`.
fn free(x: i32, y: i32, top: f32) -> f32 {
  let i = index(x, y);
  if (top <= NO_BARRIER) { return h[i]; }
  return passing(h[i], groundAt(x, y) + below[i], top);
}

// What crosses the east face of (x, y), carried at the depth of the cell it comes from.
fn fluxEast(x: i32, y: i32) -> f32 {
  if (x < 0 || x >= lastX() || !bothActive(vec2i(x, y), vec2i(x + 1, y))) { return 0.0; }
  let speed = vel[index(x, y)].x;
  let top = barrierTop(x, y, 0u);
  return max(speed, 0.0) * free(x, y, top) + min(speed, 0.0) * free(x + 1, y, top);
}

fn fluxSouth(x: i32, y: i32) -> f32 {
  if (y < 0 || y >= lastY() || !bothActive(vec2i(x, y), vec2i(x, y + 1))) { return 0.0; }
  let speed = vel[index(x, y)].y;
  let top = barrierTop(x, y, 1u);
  return max(speed, 0.0) * free(x, y, top) + min(speed, 0.0) * free(x, y + 1, top);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (outsideGrid(id)) { return; }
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
