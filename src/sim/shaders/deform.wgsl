// Evolve_Deformation_Gradient, second half (paper §4.2.2): F += Δt ∇v F, stored again as θ and P.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> deform: array<vec4f>;
@group(0) @binding(3) var<storage, read> vel: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> deformOut: array<vec4f>;

fn u(x: i32, y: i32) -> f32 {
  if (x < 0 || x >= last()) { return 0.0; }
  return vel[index(x, clamp(y, 0, last()))].x;
}

fn v(x: i32, y: i32) -> f32 {
  if (y < 0 || y >= last()) { return 0.0; }
  return vel[index(clamp(x, 0, last()), y)].y;
}

// Speeds averaged to the cell centre.
fn uCentre(x: i32, y: i32) -> f32 { return 0.5 * (u(x, y) + u(x - 1, y)); }
fn vCentre(x: i32, y: i32) -> f32 { return 0.5 * (v(x, y) + v(x, y - 1)); }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    deformOut[c] = deform[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  if (hs[i] <= P.dryDepth) {
    deformOut[i] = deform[i];
    return;
  }
  // Velocity gradient, row order: (∂u/∂x, ∂u/∂y, ∂v/∂x, ∂v/∂y).
  let grad = vec4f(
    (u(x, y) - u(x - 1, y)) / P.dx,
    (uCentre(x, y + 1) - uCentre(x, y - 1)) / (2.0 * P.dx),
    (vCentre(x + 1, y) - vCentre(x - 1, y)) / (2.0 * P.dx),
    (v(x, y) - v(x, y - 1)) / P.dx,
  );
  let f = deformationGradient(deform[i]);
  deformOut[i] = polar(f + P.dt * matMul(grad, f));
}
