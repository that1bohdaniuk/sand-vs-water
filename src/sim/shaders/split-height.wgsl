// Corrector of paper §4.1.2: water inside sand fills the sand up to its height, the rest is pure water.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> hw: array<f32>;
@group(0) @binding(3) var<storage, read> hm: array<f32>;
@group(0) @binding(4) var<storage, read_write> hwOut: array<f32>;
@group(0) @binding(5) var<storage, read_write> hmOut: array<f32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= P.n || id.y >= P.n) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    hwOut[c] = hw[c]; hmOut[c] = hm[c];
    return;
  }
  let i = index(i32(id.x), i32(id.y));
  let total = hw[i] + hm[i];
  let mixed = min(total, hs[i]);
  hmOut[i] = mixed;
  // The paper only states hwMixed. Pure water is the rest, so no water appears or vanishes.
  hwOut[i] = total - mixed;
}
