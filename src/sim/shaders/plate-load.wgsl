// The load on each shovel, newtons, one workgroup per shovel; runs only when the game asks. Only
// what stands above the surface it was planted in counts: the ground holds its foot on both sides
// alike. Water and sand push from one side; whatever stands on the other side holds against them.
struct Plate {
  // Across the blade: loads along it are positive.
  normal: vec2f,
  // The surface it was planted in and its top, elevations in metres.
  base: f32,
  top: f32,
  count: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
  // The faces it blocks: cell index * 2, plus 1 for the south face.
  faces: array<u32, 120>,
}

@group(0) @binding(1) var<storage, read> plates: array<Plate, 4>;
@group(0) @binding(2) var<storage, read> ground: array<f32>;
@group(0) @binding(3) var<storage, read> hs: array<f32>;
@group(0) @binding(4) var<storage, read> hw: array<f32>;
@group(0) @binding(5) var<storage, read> hm: array<f32>;
@group(0) @binding(6) var<storage, read> velW: array<vec2f>;
@group(0) @binding(7) var<storage, read_write> loads: array<f32, 4>;

// Earth pressure of loose sand with a friction angle of 30 degrees: how hard it pushes by itself,
// and how hard it can push back, as shares of its weight.
const PUSHES = 1.0 / 3.0;
const HOLDS = 3.0;

// Newtons per metre of blade on one side of a face: how hard cell i pushes (x) and can hold (y).
// `speed` is how fast its pure water runs at the blade.
fn side(i: u32, base: f32, height: f32, speed: f32) -> vec2f {
  // Tops of the sand and of the water on it, above the base.
  let sandTop = ground[i] + hs[i] - base;
  let waterTop = sandTop + hw[i];
  let sand = clamp(sandTop, 0.0, height);
  let water = max(waterTop, 0.0);
  let over = max(waterTop - height, 0.0);
  let pond = max(water - sand, 0.0);
  // The pond on the sand: pressure grows from its surface down, up to the blade's top.
  var pressure = 0.5 * max(pond * pond - over * over, 0.0);
  // Through sand full of water the pressure keeps growing down to the base; damp sand carries none.
  let full = smoothstep(0.8, 1.0, hm[i] / max(hs[i], P.dryDepth));
  pressure += full * 0.5 * (water * water - pond * pond);
  let still = P.waterDensity * P.gravity * pressure;
  let grains = 0.5 * P.sandDensity * P.gravity * sand * sand;
  let moving = P.waterDensity * max(pond - over, 0.0) * max(speed, 0.0) * max(speed, 0.0);
  return vec2f(still + PUSHES * grains + moving, still + HOLDS * grains);
}

@compute @workgroup_size(1)
fn main(@builtin(workgroup_id) id: vec3u) {
  let k = id.x;
  let base = plates[k].base;
  let height = plates[k].top - base;
  var before = vec2f(0.0);
  var behind = vec2f(0.0);
  for (var n = 0u; n < plates[k].count; n++) {
    let a = plates[k].faces[n] / 2u;
    let axis = plates[k].faces[n] % 2u;
    let step = select(1u, P.width, axis == 1u);
    let b = a + step;
    // Speeds towards the blade through each cell's far side. The far side of a cell on the edge is a wall.
    let atEdge = select(a % P.width == 0u, a < P.width, axis == 1u);
    let speedA = select(velW[a - select(step, 0u, atEdge)][axis], 0.0, atEdge);
    let fromA = side(a, base, height, speedA);
    let fromB = side(b, base, height, -velW[b][axis]);
    // The staircase of faces adds up to the blade's own length, seen from each axis.
    let across = plates[k].normal[axis];
    let share = abs(across) * P.dx;
    before += share * select(fromB, fromA, across > 0.0);
    behind += share * select(fromA, fromB, across > 0.0);
  }
  loads[k] = max(before.x - behind.y, 0.0) - max(behind.x - before.y, 0.0);
}
