// Shared sand mechanics: deformation gradient F stored as rotation angle θ and symmetric stretch P
// (paper §4.2.2, rotation-strain form), Hencky elasticity (Klár et al. 2016) and Drucker-Prager
// yield with saturation-dependent cohesion (paper §3.3.2-3.3.3).
// 2x2 matrices are vec4f in row order: (row 0 col 0, row 0 col 1, row 1 col 0, row 1 col 1).
// A cell's deformation is vec4f(θ, Pxx, Pxy, Pyy).

const UNDEFORMED = vec4f(0.0, 1.0, 0.0, 1.0);

// atan2, but 0 when both inputs are 0: WGSL leaves atan2(0, 0) undefined and some GPUs give NaN.
fn angleOf(y: f32, x: f32) -> f32 {
  if (y == 0.0 && x == 0.0) { return 0.0; }
  return atan2(y, x);
}

fn matMul(a: vec4f, b: vec4f) -> vec4f {
  return vec4f(a.x * b.x + a.y * b.z, a.x * b.y + a.y * b.w, a.z * b.x + a.w * b.z, a.z * b.y + a.w * b.w);
}

fn rotation(angle: f32) -> vec4f {
  let c = cos(angle);
  let s = sin(angle);
  return vec4f(c, -s, s, c);
}

// F = R(θ) P.
fn deformationGradient(d: vec4f) -> vec4f {
  return matMul(rotation(d.x), vec4f(d.y, d.z, d.z, d.w));
}

// Closed-form 2x2 polar decomposition F = R(θ) P.
fn polar(f: vec4f) -> vec4f {
  let angle = angleOf(f.z - f.y, f.x + f.w);
  let p = matMul(rotation(-angle), f);
  return vec4f(angle, p.x, 0.5 * (p.y + p.z), p.w);
}

struct Stretch {
  // Principal stretches, largest first. Never below 1e-3, so their logarithm stays finite.
  values: vec2f,
  // Angle of the first principal direction.
  angle: f32,
}

fn principal(d: vec4f) -> Stretch {
  let mean = 0.5 * (d.y + d.w);
  let radius = length(vec2f(0.5 * (d.y - d.w), d.z));
  var s: Stretch;
  s.values = max(vec2f(mean + radius, mean - radius), vec2f(1e-3));
  s.angle = 0.5 * angleOf(2.0 * d.z, d.y - d.w);
  return s;
}

// Symmetric matrix with eigenvalues `values` along `angle`, as (xx, xy, yy).
fn fromPrincipal(values: vec2f, angle: f32) -> vec3f {
  let c = cos(angle);
  let s = sin(angle);
  return vec3f(values.x * c * c + values.y * s * s, (values.x - values.y) * c * s, values.x * s * s + values.y * c * c);
}

// Cohesion at saturation φ, in Pa (Figure 3). Same as src/sim/cohesion.ts.
fn cohesion(phi: f32) -> f32 {
  if (phi < P.phi1) { return P.cohesion0 + phi * (P.cohesion1 - P.cohesion0) / P.phi1; }
  if (phi < P.phi2) { return P.cohesion1 + (phi - P.phi1) * (P.cohesion2 - P.cohesion1) / (P.phi2 - P.phi1); }
  if (phi <= P.phi3) { return P.cohesion2 * (P.phi3 - phi) / (P.phi3 - P.phi2); }
  return 0.0;
}

// In 2D, tr(τ) = (2μ + 2λ) tr(ε) for Kirchhoff stress τ and Hencky strain ε.
fn bulk() -> f32 {
  return 2.0 * P.shear + 2.0 * P.lambda;
}

// Drucker-Prager with cohesion: c_f tr(σ) + ‖dev σ‖ - c_c, times J = det F. Admissible when ≤ 0.
// e holds the principal Hencky strains (log stretches).
fn yieldValue(e: vec2f, cohesionValue: f32) -> f32 {
  let t = e.x + e.y;
  let dev = e - vec2f(0.5 * t);
  return P.internalFriction * bulk() * t + 2.0 * P.shear * length(dev) - exp(t) * cohesionValue;
}

// Return mapping of Klár et al. 2016 in Hencky strain space: shrink the deviatoric strain at
// constant volume until the stress is on the yield surface, or go to the cone's tip when even
// zero shear is too much (sand pulled apart beyond what cohesion holds).
fn projectStrain(e: vec2f, cohesionValue: f32) -> vec2f {
  let f = yieldValue(e, cohesionValue);
  if (f <= 0.0) { return e; }
  let t = e.x + e.y;
  let dev = e - vec2f(0.5 * t);
  let devNorm = length(dev);
  let shrink = f / (2.0 * P.shear);
  if (shrink < devNorm) { return e - shrink * dev / devNorm; }
  // Tip: c_f bulk t = c_c exp(t). Fixed-point iteration converges fast because t is small.
  var tip = 0.0;
  if (P.internalFriction > 0.0) {
    for (var k = 0; k < 6; k++) { tip = cohesionValue * exp(tip) / (P.internalFriction * bulk()); }
  } else {
    tip = t;
  }
  return vec2f(0.5 * min(tip, t));
}
