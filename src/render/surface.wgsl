// Ground, sand and water as three height meshes with one vertex per cell, a marker under each
// hand, and a minimap of the whole strip.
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
  handCount: u32,
  _pad3: f32,
  // How far the hands can go beyond the top edge, metres. The minimap shows it.
  tapZone: f32,
  // What the camera sees, in metres (y at the top and bottom, x at the sides), outlined on the minimap.
  viewTop: f32,
  viewBottom: f32,
  viewLeft: f32,
  viewRight: f32,
  _pad2: f32,
  // Per hand: x and y in metres, team (0 sand, 1 water, plus 2 for the hand the player controls),
  // and its tool's reach in metres.
  hands: array<vec4f, 4>,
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

fn teamColour(team: f32) -> vec3f {
  let water = (u32(team) & 1u) == 1u;
  return select(vec3f(1.0, 0.55, 0.1), vec3f(0.35, 0.95, 1.0), water);
}

fn selected(team: f32) -> bool {
  return team > 1.5;
}

// Height of the top surface (ground, sand and pure water) at a point in metres.
fn surfaceAt(p: vec2f) -> f32 {
  return surface(i32(floor(p.x / view.dx)), i32(floor(p.y / view.dx)), 2u);
}

struct Marker {
  @builtin(position) position: vec4f,
  // Position relative to the hand, in marker radii.
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) team: f32,
}

fn clip(world: vec3f) -> vec4f {
  let r = world - view.eye;
  let up = r.y * view.cosE - r.z * view.sinE;
  let forward = -r.y * view.sinE - r.z * view.cosE;
  return vec4f(r.x / view.tanHalf, up / view.tanHalf, view.far / (view.far - view.near) * (forward - view.near), forward);
}

// A square lying on the surface under each hand (one instance per hand), drawn as a ring.
@vertex fn markerVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Marker {
  let corners = array(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let hand = view.hands[k];
  let c = corners[v];
  let at = hand.xy + c * hand.w;
  var out: Marker;
  out.position = clip(vec3f(at.x, surfaceAt(hand.xy) + 0.02, at.y));
  out.local = c;
  out.team = hand.z;
  return out;
}

@fragment fn markerFragment(in: Marker) -> @location(0) vec4f {
  let d = length(in.local);
  if (d > 1.0 || (d < 0.75 && d > 0.2)) { discard; }
  // A dark edge keeps the ring readable on sand and water alike. The hand you play has a white
  // edge; the others are dimmer.
  let edge = d > 0.92 || (d > 0.75 && d < 0.8);
  let mine = selected(in.team);
  let colour = select(0.55 * teamColour(in.team), teamColour(in.team), mine);
  return vec4f(select(colour, select(vec3f(0.08), vec3f(1.0), mine), edge), 1.0);
}

struct Map {
  @builtin(position) position: vec4f,
  // 0..1 across the minimap, y = 0 at the top (beyond the tap end).
  @location(0) uv: vec2f,
}

// One triangle covering the minimap's viewport.
@vertex fn mapVertex(@builtin(vertex_index) v: u32) -> Map {
  let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
  var out: Map;
  out.position = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  out.uv = vec2f(p.x, 1.0 - p.y);
  return out;
}

// The whole strip from above: sand darker where wet, water blue, hands as dots.
@fragment fn mapFragment(in: Map) -> @location(0) vec4f {
  let length = f32(view.height) * view.dx;
  let at = vec2f(in.uv.x * f32(view.width) * view.dx, mix(-view.tapZone, length, in.uv.y));
  // Beyond the top edge: the tap, blue as in the view.
  var colour = vec3f(0.16, 0.42, 0.72);
  if (at.y >= 0.0) {
    let i = cell(i32(floor(at.x / view.dx)), i32(floor(at.y / view.dx)));
    colour = vec3f(0.42, 0.4, 0.36);
    if (sand[i] > view.dryDepth) {
      colour = mix(vec3f(0.88, 0.76, 0.53), vec3f(0.5, 0.39, 0.25), clamp(mixed[i] / sand[i], 0.0, 1.0));
    }
    if (water[i] > 0.001) {
      colour = mix(colour, vec3f(0.1, 0.35, 0.75), clamp(0.5 + water[i] * 10.0, 0.0, 0.95));
    }
  }
  // What the camera sees: a light frame.
  let line = 0.12;
  let inY = at.y > view.viewTop - line && at.y < view.viewBottom + line;
  let inX = at.x > view.viewLeft - line && at.x < view.viewRight + line;
  let across = (abs(at.y - view.viewTop) < line || abs(at.y - view.viewBottom) < line) && inX;
  let along = (abs(at.x - view.viewLeft) < line || abs(at.x - view.viewRight) < line) && inY;
  if (across || along) { colour = mix(colour, vec3f(1.0), 0.7); }
  for (var k = 0u; k < view.handCount; k++) {
    let d = distance(at, view.hands[k].xy);
    // The hand you play is outlined in white.
    let outline = select(vec3f(0.05), vec3f(1.0), selected(view.hands[k].z));
    if (d < 0.45) { colour = select(teamColour(view.hands[k].z), outline, d > 0.33); }
  }
  return vec4f(colour, 1.0);
}

// The tap: a blue strip across the top end, beyond the sand, where water hands fill up.
@vertex fn tapVertex(@builtin(vertex_index) v: u32) -> Marker {
  let corners = array(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
  let c = corners[v];
  let width = f32(view.width) * view.dx;
  let at = vec2f(c.x * width, -view.tapZone * c.y);
  var out: Marker;
  out.position = clip(vec3f(at.x, surfaceAt(vec2f(width / 2.0, 0.0)), at.y));
  out.local = vec2f(c.x * width, c.y * view.tapZone);
  out.team = 1.0;
  return out;
}

@fragment fn tapFragment(in: Marker) -> @location(0) vec4f {
  // Diagonal stripes, so it reads as a place rather than as water.
  let stripe = fract((in.local.x + in.local.y) * 2.5) < 0.5;
  return vec4f(select(vec3f(0.16, 0.42, 0.72), vec3f(0.22, 0.52, 0.85), stripe), 1.0);
}
