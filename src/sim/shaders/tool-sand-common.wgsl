// Shared by the tools that move sand (Carry and Trench). Sand moves with the water inside it.
@group(0) @binding(2) var<storage, read_write> hs: array<f32>;
@group(0) @binding(3) var<storage, read_write> hm: array<f32>;
@group(0) @binding(4) var<storage, read_write> deform: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> pack: array<f32>;

// Adds sand (and the water inside it) to a cell. The new sand is undeformed and unpacked, so the
// cell's deformation and packing become the height-weighted mix, as advection mixes them.
fn depositSand(i: u32, sand: f32, water: f32) {
  let old = hs[i];
  let total = old + sand;
  if (old > P.dryDepth) {
    deform[i] = (old * deform[i] + sand * UNDEFORMED) / total;
    pack[i] = old * pack[i] / total;
  } else {
    deform[i] = UNDEFORMED;
    pack[i] = 0.0;
  }
  hs[i] = total;
  hm[i] += water;
}

// Takes a share `f` of a cell's sand and of the water inside it; returns what it took (heights).
fn takeSand(i: u32, f: f32) -> vec2f {
  let sand = hs[i];
  let water = hm[i];
  hs[i] = sand - sand * f;
  hm[i] = water - water * f;
  if (hs[i] <= P.dryDepth) {
    deform[i] = UNDEFORMED;
    pack[i] = 0.0;
  }
  return vec2f(sand - hs[i], water - hm[i]);
}
