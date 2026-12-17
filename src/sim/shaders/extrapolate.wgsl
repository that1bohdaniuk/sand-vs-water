// Boundary extrapolation of paper §4.3: cells and faces next to sand get the average of their
// sand-carrying neighbours in the 3x3 block around them, so advection near the surface has
// sensible values to sample. Anything farther away is reset (undeformed, still).
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
@group(0) @binding(3) var<storage, read> deform: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> velOut: array<vec2f>;
@group(0) @binding(5) var<storage, read_write> deformOut: array<vec4f>;

fn hasSand(x: i32, y: i32) -> bool {
  if (x < 0 || y < 0 || x > last() || y > last()) { return false; }
  return hs[index(x, y)] > P.dryDepth;
}

// A face carries sand if the cell on either side does. Wall faces never do.
fn faceTracked(x: i32, y: i32, axis: u32) -> bool {
  let far = vec2i(x, y) + across(axis);
  if (x < 0 || y < 0 || far.x > last() || far.y > last()) { return false; }
  return hasSand(x, y) || hasSand(far.x, far.y);
}

fn extrapolateFace(x: i32, y: i32, axis: u32) -> f32 {
  if (faceTracked(x, y, axis)) { return vel[index(x, y)][axis]; }
  var sum = 0.0;
  var count = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      if (faceTracked(x + i, y + j, axis)) {
        sum += vel[index(x + i, y + j)][axis];
        count += 1.0;
      }
    }
  }
  return select(0.0, sum / count, count > 0.0);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    velOut[c] = vel[c]; deformOut[c] = deform[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  velOut[i] = vec2f(extrapolateFace(x, y, 0u), extrapolateFace(x, y, 1u));

  if (hasSand(x, y)) {
    deformOut[i] = deform[i];
    return;
  }
  var sum = vec4f(0.0);
  var count = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var k = -1; k <= 1; k++) {
      if (hasSand(x + k, y + j)) {
        sum += deform[index(x + k, y + j)];
        count += 1.0;
      }
    }
  }
  deformOut[i] = select(UNDEFORMED, sum / count, count > 0.0);
}
