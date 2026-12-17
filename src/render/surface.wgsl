// Ground, sand and water as three height meshes with one vertex per cell.
struct View {
  eye: vec3f,
  sinE: f32,
  cosE: f32,
  tanHalf: f32,
  near: f32,
  far: f32,
  width: u32,
  height: u32,
  dx: f32,
  dryDepth: f32,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> ground: array<f32>;
@group(0) @binding(2) var<storage, read> sand: array<f32>;
@group(0) @binding(3) var<storage, read> mixed: array<f32>;
@group(0) @binding(4) var<storage, read> water: array<f32>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  // How thick this layer is here, in metres.
  @location(1) thickness: f32,
  // Share of the sand's height that is soaked with water, 0 to 1.
  @location(2) wetness: f32,
}

fn cell(x: i32, y: i32) -> u32 {
  return u32(clamp(y, 0, i32(view.height) - 1)) * view.width + u32(clamp(x, 0, i32(view.width) - 1));
}

// Top of layer 0 (ground), 1 (sand) or 2 (pure water). Water inside sand sits within the sand.
fn surface(x: i32, y: i32, layer: u32) -> f32 {
  let i = cell(x, y);
  var top = ground[i];
  if (layer >= 1u) { top += sand[i]; }
  if (layer >= 2u) { top += water[i]; }
  return top;
}

fn vertex(index: u32, layer: u32) -> Out {
  let x = i32(index % view.width);
  let y = i32(index / view.width);
  let i = cell(x, y);
  var thickness = 1.0;
  if (layer == 1u) { thickness = sand[i]; }
  if (layer == 2u) { thickness = water[i]; }
  var height = surface(x, y, layer);
  // Tuck empty vertices just under the layer below so they can't show through.
  if (layer > 0u && thickness <= view.dryDepth) { height -= 0.01; }

  let world = vec3f((f32(x) + 0.5) * view.dx, height, (f32(y) + 0.5) * view.dx);
  let r = world - view.eye;
  let up = r.y * view.cosE - r.z * view.sinE;
  let forward = -r.y * view.sinE - r.z * view.cosE;

  var out: Out;
  out.position = vec4f(r.x / view.tanHalf, up / view.tanHalf,
    view.far / (view.far - view.near) * (forward - view.near), forward);
  out.normal = vec3f(surface(x - 1, y, layer) - surface(x + 1, y, layer), 2.0 * view.dx,
    surface(x, y - 1, layer) - surface(x, y + 1, layer));
  out.thickness = thickness;
  out.wetness = select(0.0, clamp(mixed[i] / sand[i], 0.0, 1.0), sand[i] > view.dryDepth);
  return out;
}

@vertex fn groundVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, 0u); }
@vertex fn sandVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, 1u); }
@vertex fn waterVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, 2u); }

fn light(normal: vec3f) -> f32 {
  return 0.35 + 0.75 * max(dot(normalize(normal), normalize(vec3f(-0.5, 0.8, 0.3))), 0.0);
}

@fragment fn groundFragment(in: Out) -> @location(0) vec4f {
  return vec4f(vec3f(0.42, 0.4, 0.36) * light(in.normal), 1.0);
}

@fragment fn sandFragment(in: Out) -> @location(0) vec4f {
  if (in.thickness < 0.0005) { discard; }
  let colour = mix(vec3f(0.88, 0.76, 0.53), vec3f(0.5, 0.39, 0.25), in.wetness);
  return vec4f(colour * light(in.normal), 1.0);
}

@fragment fn waterFragment(in: Out) -> @location(0) vec4f {
  if (in.thickness < 0.001) { discard; }
  let deep = clamp(in.thickness * 4.0, 0.0, 1.0);
  let colour = mix(vec3f(0.35, 0.68, 0.82), vec3f(0.07, 0.28, 0.55), deep) * light(in.normal);
  return vec4f(colour, mix(0.55, 0.88, deep));
}
