// Evolve_Deformation_Gradient, first half (paper §3.3.2, §4.2.2): v += Δt a_I with
// a_I = ∇·(hs σ) / (ρs hs), evaluated on each face.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> stress: array<vec4f>;
@group(0) @binding(3) var<storage, read> vel: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> velOut: array<vec2f>;

// hs·σ of a cell as (xx, xy, yy), with the nearest cell standing in beyond the walls.
fn s(x: i32, y: i32) -> vec3f {
  return stress[clampedIndex(x, y)].xyz;
}

// Whether a barrier holds all the sand on both sides of a face still.
fn blocked(a: vec2i, b: vec2i, axis: u32) -> bool {
  let top = barrierTop(a.x, a.y, axis);
  if (top <= NO_BARRIER) { return false; }
  return groundAt(a.x, a.y) + hs[index(a.x, a.y)] <= top && groundAt(b.x, b.y) + hs[index(b.x, b.y)] <= top;
}

fn accelerate(speed: f32, force: f32, a: u32, b: u32) -> f32 {
  let sand = 0.5 * (hs[a] + hs[b]);
  // Films thinner than stressDepth carry no stress (see params.ts).
  if (sand <= P.stressDepth) { return speed; }
  return clamp(speed + P.dt * force / (P.sandDensity * sand), -P.maxSpeed, P.maxSpeed);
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
  if (x < lastX() && !blocked(vec2i(x, y), vec2i(x + 1, y), 0u)) {
    let fx = (s(x + 1, y).x - s(x, y).x) / P.dx
      + (s(x, y + 1).y - s(x, y - 1).y + s(x + 1, y + 1).y - s(x + 1, y - 1).y) / (4.0 * P.dx);
    out.x = accelerate(vel[i].x, fx, i, index(x + 1, y));
  }
  if (y < lastY() && !blocked(vec2i(x, y), vec2i(x, y + 1), 1u)) {
    let fy = (s(x, y + 1).z - s(x, y).z) / P.dx
      + (s(x + 1, y).y - s(x - 1, y).y + s(x + 1, y + 1).y - s(x - 1, y + 1).y) / (4.0 * P.dx);
    out.y = accelerate(vel[i].y, fy, i, index(x, y + 1));
  }
  velOut[i] = out;
}
