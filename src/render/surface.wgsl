// Ground and water as two height meshes with one vertex per cell.
struct View {
  eye: vec3f,
  sinE: f32,
  cosE: f32,
  tanHalf: f32,
  near: f32,
  far: f32,
  n: u32,
  dx: f32,
  dryDepth: f32,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> ground: array<f32>;
@group(0) @binding(2) var<storage, read> water: array<f32>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) depth: f32,
}

fn cell(x: i32, y: i32) -> u32 {
  let last = i32(view.n) - 1;
  return u32(clamp(y, 0, last)) * view.n + u32(clamp(x, 0, last));
}

fn level(x: i32, y: i32, wet: bool) -> f32 {
  let i = cell(x, y);
  return ground[i] + select(0.0, water[i], wet);
}

fn vertex(index: u32, wet: bool) -> Out {
  let x = i32(index % view.n);
  let y = i32(index / view.n);
  let depth = water[cell(x, y)];
  var height = level(x, y, wet);
  // Tuck dry water vertices just under the ground so they can't show through.
  if (wet && depth <= view.dryDepth) { height -= 0.01; }

  let world = vec3f((f32(x) + 0.5) * view.dx, height, (f32(y) + 0.5) * view.dx);
  let r = world - view.eye;
  let up = r.y * view.cosE - r.z * view.sinE;
  let forward = -r.y * view.sinE - r.z * view.cosE;

  var out: Out;
  out.position = vec4f(r.x / view.tanHalf, up / view.tanHalf,
    view.far / (view.far - view.near) * (forward - view.near), forward);
  out.normal = vec3f(level(x - 1, y, wet) - level(x + 1, y, wet), 2.0 * view.dx,
    level(x, y - 1, wet) - level(x, y + 1, wet));
  out.depth = depth;
  return out;
}

@vertex fn groundVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, false); }
@vertex fn waterVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, true); }

fn light(normal: vec3f) -> f32 {
  return 0.35 + 0.75 * max(dot(normalize(normal), normalize(vec3f(-0.5, 0.8, 0.3))), 0.0);
}

@fragment fn groundFragment(in: Out) -> @location(0) vec4f {
  return vec4f(vec3f(0.55, 0.45, 0.29) * light(in.normal), 1.0);
}

@fragment fn waterFragment(in: Out) -> @location(0) vec4f {
  if (in.depth < 0.001) { discard; }
  let deep = clamp(in.depth * 4.0, 0.0, 1.0);
  let colour = mix(vec3f(0.35, 0.68, 0.82), vec3f(0.07, 0.28, 0.55), deep) * light(in.normal);
  return vec4f(colour, mix(0.55, 0.88, deep));
}
