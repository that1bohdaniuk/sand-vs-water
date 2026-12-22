// Project_Deformation_Gradient (paper §3.3.2): keep the sand's stress inside the Drucker-Prager
// cone, whose size depends on how wet the sand is. Then compute the depth-integrated Cauchy
// stress hs·σ that Evolve_Deformation_Gradient turns into the internal force.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> hw: array<f32>;
@group(0) @binding(3) var<storage, read> hm: array<f32>;
@group(0) @binding(4) var<storage, read> deform: array<vec4f>;
// Extra cohesion from patting (Pa), and the clay in the sand (m).
@group(0) @binding(5) var<storage, read> pack: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> deformOut: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> stressOut: array<vec4f>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (outsideGrid(id)) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    deformOut[c] = deform[c];
    return;
  }
  let i = index(i32(id.x), i32(id.y));
  let d = deform[i];
  if (hs[i] <= P.dryDepth) {
    deformOut[i] = d;
    stressOut[i] = vec4f(0.0);
    return;
  }

  // Saturation φ: share of water in the column (paper §3.3.2).
  let water = hw[i] + hm[i];
  let phi = water / (water + hs[i]);
  let stretch = principal(d);
  let strain = projectStrain(log(stretch.values), cohesion(phi) + pack[i].x + P.clayCohesion * clayShare(pack[i].y, hs[i]));
  let values = exp(strain);
  let p = fromPrincipal(values, stretch.angle);
  deformOut[i] = vec4f(d.x, p.x, p.y, p.z);

  // Hencky elasticity: Kirchhoff stress τ = 2μ ε + λ tr(ε) I in the principal frame U = R(θ) V.
  let tau = 2.0 * P.shear * strain + vec2f(P.lambda * (strain.x + strain.y));
  let sigma = fromPrincipal(tau / (values.x * values.y), d.x + stretch.angle);
  stressOut[i] = vec4f(hs[i] * sigma, 0.0);
}
