// Integrate sand height (paper §4.2.1, Eq. 7) and carry the deformation with it: h·θ and h·P are
// advected with the same conservative upwind scheme (paper §4.2.2), then divided by the new height.
// The extra cohesion from patting and the clay in the sand travel with it the same way.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> vel: array<vec2f>;
@group(0) @binding(3) var<storage, read> deform: array<vec4f>;
@group(0) @binding(4) var<storage, read> pack: array<vec2f>;
@group(0) @binding(5) var<storage, read_write> hsOut: array<f32>;
@group(0) @binding(6) var<storage, read_write> deformOut: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> packOut: array<vec2f>;

// Height, height-weighted deformation, and height-weighted packing and clay crossing a face, taken
// from the upwind cell.
struct Carried {
  height: f32,
  deformation: vec4f,
  pack: vec2f,
}

const NOTHING = Carried(0.0, vec4f(0.0), vec2f(0.0));

// Across the face between cells a and b, blocked up to `top`: only the sand above it moves.
fn crossing(a: vec2i, b: vec2i, speed: f32, top: f32) -> Carried {
  let giver = select(b, a, speed > 0.0);
  let source = index(giver.x, giver.y);
  var c: Carried;
  var moving = hs[source];
  var share = 1.0;
  if (top > NO_BARRIER) {
    moving = passing(hs[source], groundAt(giver.x, giver.y), top);
    share = select(0.0, moving / hs[source], moving > 0.0);
  }
  c.height = speed * moving;
  c.deformation = c.height * deform[source];
  // Clay is a height itself, so it moves at the sand's speed.
  c.pack = vec2f(c.height * pack[source].x, speed * share * pack[source].y);
  return c;
}

fn east(x: i32, y: i32) -> Carried {
  if (x < 0 || x >= lastX() || !bothActive(vec2i(x, y), vec2i(x + 1, y))) { return NOTHING; }
  return crossing(vec2i(x, y), vec2i(x + 1, y), vel[index(x, y)].x, barrierTop(x, y, 0u));
}

fn south(x: i32, y: i32) -> Carried {
  if (y < 0 || y >= lastY() || !bothActive(vec2i(x, y), vec2i(x, y + 1))) { return NOTHING; }
  return crossing(vec2i(x, y), vec2i(x, y + 1), vel[index(x, y)].y, barrierTop(x, y, 1u));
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
  let packed = vec2f(hs[i] * pack[i].x, pack[i].y) - k * (e.pack - w.pack + s.pack - nth.pack);
  hsOut[i] = max(height, 0.0);
  // Where the sand is gone, so is its deformation and its packing.
  deformOut[i] = select(UNDEFORMED, carried / height, height > P.dryDepth);
  packOut[i] = vec2f(select(0.0, max(packed.x / height, 0.0), height > P.dryDepth), clamp(packed.y, 0.0, hsOut[i]));
}
