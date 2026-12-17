// Integrate sand height (paper §4.2.1, Eq. 7) and carry the deformation with it: h·θ and h·P are
// advected with the same conservative upwind scheme (paper §4.2.2), then divided by the new height.
// The Pack tool's extra cohesion travels with the sand the same way.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
@group(0) @binding(3) var<storage, read> deform: array<vec4f>;
@group(0) @binding(4) var<storage, read> pack: array<f32>;
@group(0) @binding(5) var<storage, read_write> hsOut: array<f32>;
@group(0) @binding(6) var<storage, read_write> deformOut: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> packOut: array<f32>;

// Height, height-weighted deformation and height-weighted packing crossing a face, taken from
// the upwind cell.
struct Carried {
  height: f32,
  deformation: vec4f,
  pack: f32,
}

const NOTHING = Carried(0.0, vec4f(0.0), 0.0);

fn crossing(a: u32, b: u32, speed: f32) -> Carried {
  let source = select(b, a, speed > 0.0);
  var c: Carried;
  c.height = speed * hs[source];
  c.deformation = c.height * deform[source];
  c.pack = c.height * pack[source];
  return c;
}

fn east(x: i32, y: i32) -> Carried {
  if (x < 0 || x >= lastX() || !bothActive(vec2i(x, y), vec2i(x + 1, y))) { return NOTHING; }
  return crossing(index(x, y), index(x + 1, y), vel[index(x, y)].x);
}

fn south(x: i32, y: i32) -> Carried {
  if (y < 0 || y >= lastY() || !bothActive(vec2i(x, y), vec2i(x, y + 1))) { return NOTHING; }
  return crossing(index(x, y), index(x, y + 1), vel[index(x, y)].y);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (outsideGrid(id)) { return; }
  // Idle tile: keep every value (the other buffer of each pair must match).
  if (!tileActive(i32(id.x), i32(id.y))) {
    let c = index(i32(id.x), i32(id.y));
    hsOut[c] = hs[c]; deformOut[c] = deform[c]; packOut[c] = pack[c];
    return;
  }
  let x = i32(id.x);
  let y = i32(id.y);
  let i = index(x, y);
  let e = east(x, y);
  let w = east(x - 1, y);
  let s = south(x, y);
  let nth = south(x, y - 1);
  let k = P.dt / P.dx;
  let height = hs[i] - k * (e.height - w.height + s.height - nth.height);
  let carried = hs[i] * deform[i] - k * (e.deformation - w.deformation + s.deformation - nth.deformation);
  let packed = hs[i] * pack[i] - k * (e.pack - w.pack + s.pack - nth.pack);
  hsOut[i] = max(height, 0.0);
  // Where the sand is gone, so is its deformation and its packing.
  deformOut[i] = select(UNDEFORMED, carried / height, height > P.dryDepth);
  packOut[i] = select(0.0, max(packed / height, 0.0), height > P.dryDepth);
}
