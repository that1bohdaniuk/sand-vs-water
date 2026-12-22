// Drag between sand and the water inside it (paper §3.4.2 and §4.2.3, a^s_M and its reaction).
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> hm: array<f32>;
@group(0) @binding(3) var<storage, read> velS: array<vec2f>;
@group(0) @binding(4) var<storage, read> velM: array<vec2f>;
// Clay in the sand, metres, in .y.
@group(0) @binding(5) var<storage, read> pack: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> velSOut: array<vec2f>;
@group(0) @binding(7) var<storage, read_write> velMOut: array<vec2f>;

// New (sand, mixed water) speeds on the face between cells a and b. The paper updates both
// explicitly, which overshoots once c_e Δt is large. This solves the same equations implicitly:
// identical for small c_e, still momentum-conserving, and never reverses the relative motion.
fn exchange(a: u32, b: u32, axis: u32) -> vec2f {
  let us = velS[a][axis];
  let um = velM[a][axis];
  let sand = 0.5 * (hs[a] + hs[b]);
  let mixed = 0.5 * (hm[a] + hm[b]);
  if (sand <= P.dryDepth || mixed <= P.dryDepth) { return vec2f(us, um); }
  let rate = mix(P.exchange, P.clayExchange, clayShare(pack[a].y + pack[b].y, hs[a] + hs[b]));
  let toSand = P.dt * rate * mixed / (P.sandDensity * sand);
  let toWater = P.dt * rate / P.waterDensity;
  let relative = (us - um) / (1.0 + toSand + toWater);
  return vec2f(us - toSand * relative, um + toWater * relative);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (outsideGrid(id)) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    velSOut[c] = velS[c]; velMOut[c] = velM[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  var east = vec2f(0.0);
  var south = vec2f(0.0);
  if (x < lastX()) { east = exchange(i, index(x + 1, y), 0u); }
  if (y < lastY()) { south = exchange(i, index(x, y + 1), 1u); }
  velSOut[i] = vec2f(east.x, south.x);
  velMOut[i] = vec2f(east.y, south.y);
}
