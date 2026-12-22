// Ground, sand and water as three height meshes with one vertex per cell, markers for each hand
// (a soft ring at arm's reach around its body, and a ring the size of its brush at its fingertip),
// each hand's ball (a sphere of what it holds, trickling while it pours), thrown balls in flight,
// a faint ghost of the ridge a pour will build, and a minimap of the whole strip.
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
  // Per hand: the body's x and y in metres, team (0 sand, 1 water, plus 2 for the hand the player
  // controls), and the arm's reach in metres.
  hands: array<vec4f, 4>,
  // Per hand: the fingertip's x and y in metres, its brush's radius in metres, and the share of its
  // ball's sand that is clay.
  tips: array<vec4f, 4>,
  // Per hand's ball: radius in metres (0 when empty), share of sand, wetness of that sand, and how
  // strongly it pours (0 to 1) plus 2 when full.
  balls: array<vec4f, 4>,
  // Seconds since the page loaded, ghost segments, the ghost's half width in metres, balls in flight.
  time: f32,
  ghostCount: f32,
  ghostHalfWidth: f32,
  flightCount: f32,
  // The ghost: segments along the ground (start x, y, end x, y in metres).
  ghost: array<vec4f, 16>,
  // 1 when the ghost is water, 0 for sand.
  ghostWater: f32,
  _pad4: f32,
  _pad5: f32,
  _pad6: f32,
  // Balls in flight: x and y in metres, height above the ground under them, radius; and their
  // share of sand, its wetness and its share of clay.
  flights: array<vec4f, 4>,
  flightLooks: array<vec4f, 4>,
  // The targets (metres): rectangles as (x0, y0, x1, y1), the well's centre and radius, and their
  // damage (field, well, house) from 0 to 1, ruined. All zero without targets.
  field: vec4f,
  house: vec4f,
  well: vec4f,
  damage: vec4f,
  // The shovels: the blade's middle (metres), the way it runs (radians), and 0 in the rack, 1 held,
  // 2 planted, 3 fallen, -1 for none; and the elevation it is planted on, its load over what tips
  // it (signed), half its width and how far it stands up, metres.
  shovels: array<vec4f, 4>,
  shovelLooks: array<vec4f, 4>,
  // The sluice's gate: metres from the top, the bed's elevation there, its height above it, how full
  // the chamber is; how far a hand has worked it, seconds since it opened (-1 closed), 1 if there is one.
  gate: vec4f,
  gateLooks: vec4f,
}

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> ground: array<f32>;
@group(0) @binding(2) var<storage, read> sand: array<f32>;
@group(0) @binding(3) var<storage, read> mixed: array<f32>;
@group(0) @binding(4) var<storage, read> water: array<f32>;
// Clay in the sand, metres, in .y.
@group(0) @binding(5) var<storage, read> pack: array<vec2f>;

struct Out {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  // How thick this layer is here, in metres.
  @location(1) thickness: f32,
  // Share of the sand's height that is soaked with water, 0 to 1.
  @location(2) wetness: f32,
  // Where on the sandbox, metres (for the ghost).
  @location(3) place: vec2f,
  // Share of the sand that is clay, 0 to 1.
  @location(4) clay: f32,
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

// How much of a cell's sand `part` metres are, 0 to 1.
fn shareOfSand(part: f32, i: u32) -> f32 {
  return select(0.0, clamp(part / sand[i], 0.0, 1.0), sand[i] > view.dryDepth);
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
  out.place = world.xz;
  out.normal = vec3f(surface(x - 1, y, layer) - surface(x + 1, y, layer), 2.0 * view.dx,
    surface(x, y - 1, layer) - surface(x, y + 1, layer));
  out.thickness = thickness;
  out.wetness = shareOfSand(mixed[i], i);
  out.clay = shareOfSand(pack[i].y, i);
  return out;
}

@vertex fn groundVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, 0u); }
@vertex fn sandVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, 1u); }
@vertex fn waterVertex(@builtin(vertex_index) index: u32) -> Out { return vertex(index, 2u); }

fn light(normal: vec3f) -> f32 {
  return 0.35 + 0.75 * max(dot(normalize(normal), normalize(vec3f(-0.5, 0.8, 0.3))), 0.0);
}

const dryColour = vec3f(0.88, 0.76, 0.53);
const wetColour = vec3f(0.5, 0.39, 0.25);
const dryClayColour = vec3f(0.74, 0.37, 0.25);
const wetClayColour = vec3f(0.46, 0.19, 0.13);
const waterColour = vec3f(0.2, 0.5, 0.85);

// The colour of sand, darker when wet and redder with clay in it.
fn sandColour(wetness: f32, clay: f32) -> vec3f {
  return mix(mix(dryColour, wetColour, wetness), mix(dryClayColour, wetClayColour, wetness), clay);
}

// How much of the ghost shows at a point: a soft, faint ridge across its width, 0 outside it.
fn ghostAt(p: vec2f) -> f32 {
  let n = u32(view.ghostCount);
  if (n == 0u) { return 0.0; }
  var d = 1e9;
  for (var k = 0u; k < n; k++) {
    let a = view.ghost[k].xy;
    let b = view.ghost[k].zw;
    let ab = b - a;
    let t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
    d = min(d, distance(p, a + t * ab));
  }
  let r = d / view.ghostHalfWidth;
  if (r > 1.0) { return 0.0; }
  // Brighter along the crest and at the outline, like a ridge seen through glass.
  let outline = 1.0 - smoothstep(0.0, 0.08, abs(r - 0.94));
  return 0.28 * (1.0 - r * r) + 0.35 * outline;
}

// How far inside a rectangle a point is, metres (negative outside).
fn inside(p: vec2f, r: vec4f) -> f32 {
  let d = min(p - r.xy, r.zw - p);
  return min(d.x, d.y);
}

// A target's paint: `whole` turning to `drowned` with damage; ruined, it is dark with a red cross.
// `at` runs from -1 to 1 across it both ways.
fn worn(whole: vec3f, drowned: vec3f, damage: f32, at: vec2f) -> vec3f {
  if (damage < 1.0) { return mix(whole, drowned, damage); }
  let cross = min(abs(at.x - at.y), abs(at.x + at.y)) < 0.16;
  return select(0.45 * drowned, vec3f(0.85, 0.12, 0.08), cross);
}

fn middle(p: vec2f, r: vec4f) -> vec2f {
  return (p - 0.5 * (r.xy + r.zw)) / (0.5 * (r.zw - r.xy));
}

// The targets, painted flat on whatever lies there: a field in green rows, a stone-ringed well and a
// red-roofed house. Damage shows as the colours drown; a frame that turns from white to red as it
// grows keeps them easy to find.
fn withTargets(colour: vec3f, p: vec2f) -> vec3f {
  let field = inside(p, view.field);
  let house = inside(p, view.house);
  let well = view.well.z - distance(p, view.well.xy);
  let edge = 0.04;
  if (field > 0.0 && view.field.z > 0.0) {
    let row = abs(fract(p.y / 0.25) - 0.5) < 0.28;
    let paint = worn(select(vec3f(0.36, 0.27, 0.14), vec3f(0.3, 0.62, 0.18), row), vec3f(0.2, 0.3, 0.36), view.damage.x, middle(p, view.field));
    return mix(colour, select(paint, mix(vec3f(1.0), vec3f(1.0, 0.15, 0.1), view.damage.x), field < edge), 0.8);
  }
  if (house > 0.0 && view.house.z > 0.0) {
    let at = middle(p, view.house);
    let roof = select(vec3f(0.78, 0.25, 0.18), vec3f(0.62, 0.17, 0.13), at.y > 0.0);
    let paint = select(worn(roof, vec3f(0.25, 0.28, 0.42), view.damage.z, at), vec3f(0.35, 0.1, 0.08), abs(at.y) < 0.05);
    return mix(colour, select(paint, mix(vec3f(1.0), vec3f(1.0, 0.15, 0.1), view.damage.z), house < edge), 0.9);
  }
  if (well > -edge && view.well.z > 0.0) {
    let stone = mix(vec3f(0.75, 0.74, 0.7), vec3f(1.0, 0.15, 0.1), view.damage.y);
    let paint = worn(vec3f(0.06, 0.07, 0.1), vec3f(0.15, 0.4, 0.75), view.damage.y, (p - view.well.xy) / view.well.z);
    return mix(colour, select(paint, stone, well < edge), 0.95);
  }
  return colour;
}

fn withGhost(colour: vec3f, p: vec2f) -> vec3f {
  let g = ghostAt(p);
  if (g <= 0.0) { return colour; }
  let tint = select(vec3f(1.0, 0.93, 0.75), vec3f(0.7, 0.92, 1.0), view.ghostWater > 0.5);
  return mix(colour, tint, g);
}

@fragment fn groundFragment(in: Out) -> @location(0) vec4f {
  return vec4f(withGhost(withTargets(vec3f(0.42, 0.4, 0.36), in.place) * light(in.normal), in.place), 1.0);
}

@fragment fn sandFragment(in: Out) -> @location(0) vec4f {
  if (in.thickness < 0.0005) { discard; }
  let colour = withTargets(sandColour(in.wetness, in.clay), in.place);
  return vec4f(withGhost(colour * light(in.normal), in.place), 1.0);
}

@fragment fn waterFragment(in: Out) -> @location(0) vec4f {
  if (in.thickness < 0.001) { discard; }
  let deep = clamp(in.thickness * 4.0, 0.0, 1.0);
  let colour = mix(vec3f(0.35, 0.68, 0.82), vec3f(0.07, 0.28, 0.55), deep) * light(in.normal);
  return vec4f(withGhost(colour, in.place), mix(0.55, 0.88, deep));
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
  // Position relative to the marker's centre, in marker radii.
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) team: f32,
  // 0: the fingertip's ring, 1: the reach ring around the body.
  @location(2) @interpolate(flat) kind: u32,
}

fn clip(world: vec3f) -> vec4f {
  let r = world - view.eye;
  let up = r.y * view.cosE - r.z * view.sinE;
  let forward = -r.y * view.sinE - r.z * view.cosE;
  return vec4f(r.x / view.tanHalf, up / view.tanHalf, view.far / (view.far - view.near) * (forward - view.near), forward);
}

// A square lying on the surface, drawn as a ring. Instances 0 to handCount - 1 are the fingertips,
// the next handCount the reach rings around the bodies. Both lie flat at the surface height under
// their centre and draw over everything, so they stay visible on slopes.
@vertex fn markerVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Marker {
  let corners = array(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let kind = i / view.handCount;
  let k = i % view.handCount;
  let hand = view.hands[k];
  let tip = view.tips[k];
  let centre = select(tip.xy, hand.xy, kind == 1u);
  let radius = select(tip.z, hand.w, kind == 1u);
  let c = corners[v];
  let at = centre + c * radius;
  var out: Marker;
  out.position = clip(vec3f(at.x, surfaceAt(centre) + 0.02, at.y));
  out.local = c;
  out.team = hand.z;
  out.kind = kind;
  return out;
}

@fragment fn markerFragment(in: Marker) -> @location(0) vec4f {
  let d = length(in.local);
  let mine = selected(in.team);
  if (in.kind == 1u) {
    // The reach ring: thin and faint, brighter for the hand you play, fading in and out softly.
    let band = 1.0 - smoothstep(0.0, 0.035, abs(d - 0.965));
    if (band <= 0.0) { discard; }
    let colour = mix(teamColour(in.team), vec3f(1.0), 0.5);
    return vec4f(colour, band * select(0.25, 0.55, mine));
  }
  if (d > 1.0 || (d < 0.75 && d > 0.2)) { discard; }
  // A dark edge keeps the ring readable on sand and water alike. The hand you play has a white
  // edge; the others are dimmer.
  let edge = d > 0.92 || (d > 0.75 && d < 0.8);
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
      colour = sandColour(shareOfSand(mixed[i], i), shareOfSand(pack[i].y, i));
    }
    if (water[i] > 0.001) {
      colour = mix(colour, vec3f(0.1, 0.35, 0.75), clamp(0.5 + water[i] * 10.0, 0.0, 0.95));
    }
  }
  colour = withTargets(colour, at);
  // The sluice's gate: a bar that turns blue from the left as the chamber fills, gone once open. When
  // it opens, rings run out from it for everyone to see.
  if (view.gateLooks.z > 0.0) {
    let since = view.gateLooks.y;
    let across = at.x / (f32(view.width) * view.dx);
    if (since < 0.0 && abs(at.y - view.gate.x) < 0.12) {
      colour = select(wood, vec3f(0.3, 0.85, 1.0), across < view.gate.w);
    }
    if (since >= 0.0 && since < 3.0) {
      let d = distance(at, vec2f(0.5 * f32(view.width) * view.dx, view.gate.x));
      let ring = abs(fract(since) * 5.0 - d);
      colour = mix(colour, vec3f(1.0), (1.0 - smoothstep(0.1, 0.3, ring)) * (1.0 - since / 3.0));
    }
  }
  // Shovels: steel bars with a dark edge.
  for (var k = 0u; k < 4u; k++) {
    let s = view.shovels[k];
    if (s.w < 0.0) { continue; }
    let way = vec2f(cos(s.z), sin(s.z));
    let off = at - s.xy;
    let along = clamp(dot(off, way), -view.shovelLooks[k].z, view.shovelLooks[k].z);
    let d = distance(off, along * way);
    if (d < 0.11) { colour = select(vec3f(0.1), steel, d < 0.06); }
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

// ---------------------------------------------------------------------------------------------
// Shovels: a steel blade and a wooden handle, two boxes each. A planted one leans with its load.

const steel = vec3f(0.78, 0.82, 0.86);

struct Tool {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) colour: vec3f,
}

// Corner v (0 to 35) of a box from -1 to 1, and the way its face looks.
struct Corner { at: vec3f, normal: vec3f }

fn boxCorner(v: u32) -> Corner {
  let corners = array(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let c = corners[v % 6u];
  let face = v / 6u;
  let s = select(-1.0, 1.0, face % 2u == 0u);
  switch face / 2u {
    case 0u: { return Corner(vec3f(s, c), vec3f(s, 0.0, 0.0)); }
    case 1u: { return Corner(vec3f(c.x, s, c.y), vec3f(0.0, s, 0.0)); }
    default: { return Corner(vec3f(c, s), vec3f(0.0, 0.0, s)); }
  }
}

@vertex fn shovelVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) k: u32) -> Tool {
  var out: Tool;
  let shovel = view.shovels[k];
  if (shovel.w < 0.0) {
    // Beyond the far plane: clipped.
    out.position = vec4f(0.0, 0.0, 2.0, 1.0);
    return out;
  }
  let looks = view.shovelLooks[k];
  let tall = looks.w;
  let c = boxCorner(v % 36u);
  let handle = v >= 36u;
  // Along the blade, up, and across it. The blade goes a little into the sand.
  let middle = select(vec3f(0.0, 0.5 * tall - 0.05, 0.0), vec3f(0.0, tall + 0.22, 0.0), handle);
  let half = select(vec3f(looks.z, 0.5 * tall + 0.05, 0.015), vec3f(0.025, 0.25, 0.025), handle);
  let p = middle + c.at * half;
  // Leaning turns it about its foot, slowly at first; fallen, it lies on its side.
  var lean = 0.45 * looks.y * abs(looks.y);
  var foot = looks.x;
  if (shovel.w != 2.0) { foot = surfaceAt(shovel.xy); }
  if (shovel.w == 1.0) { foot += 0.12; }
  if (shovel.w == 3.0) {
    lean = 1.5 * select(1.0, -1.0, looks.y < 0.0);
    foot += 0.03;
  }
  let turn = vec2f(cos(lean), sin(lean));
  let way = vec3f(cos(shovel.z), 0.0, sin(shovel.z));
  let over = vec3f(-way.z, 0.0, way.x);
  let up = vec3f(0.0, 1.0, 0.0);
  let y = turn.x * up + turn.y * over;
  let z = turn.x * over - turn.y * up;
  out.position = clip(vec3f(shovel.x, foot, shovel.y) + p.x * way + p.y * y + p.z * z);
  out.normal = c.normal.x * way + c.normal.y * y + c.normal.z * z;
  // Near its limit the blade glows red.
  let danger = select(0.0, smoothstep(0.6, 1.0, abs(looks.y)), shovel.w == 2.0);
  out.colour = select(mix(steel, vec3f(1.0, 0.25, 0.15), danger), wood, handle);
  return out;
}

const wood = vec3f(0.55, 0.35, 0.18);

struct Plank {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  // Metres from the left, height as a share of the gate's, and 1 on the gate itself.
  @location(1) at: vec3f,
}

// The sluice's gate (box 0), which sinks into the ground when it opens, between two posts.
@vertex fn gateVertex(@builtin(vertex_index) v: u32) -> Plank {
  var out: Plank;
  if (view.gateLooks.z <= 0.0) {
    out.position = vec4f(0.0, 0.0, 2.0, 1.0);
    return out;
  }
  let width = f32(view.width) * view.dx;
  let tall = view.gate.z;
  let c = boxCorner(v % 36u);
  var middle = vec3f(0.5 * width, 0.5 * tall - 0.05, view.gate.x);
  var half = vec3f(0.5 * width, 0.5 * tall + 0.05, 0.03);
  if (v >= 36u) {
    middle = vec3f(select(0.06, width - 0.06, v >= 72u), 0.5 * tall + 0.05, view.gate.x);
    half = vec3f(0.06, 0.5 * tall + 0.15, 0.06);
  } else if (view.gateLooks.y >= 0.0) {
    middle.y -= (tall + 0.15) * min(1.0, view.gateLooks.y / 0.4);
  }
  let p = middle + c.at * half;
  out.position = clip(vec3f(p.x, p.y + view.gate.y, p.z));
  out.normal = c.normal;
  out.at = vec3f(p.x, p.y / tall, select(0.0, 1.0, v < 36u));
  return out;
}

@fragment fn gateFragment(in: Plank) -> @location(0) vec4f {
  var colour = 0.8 * wood;
  if (in.at.z > 0.5) {
    // Planks, blue up to the water behind them, brighter while a hand works the gate.
    colour = select(wood, 0.6 * wood, fract(in.at.x / 0.26) < 0.06);
    if (in.at.y < view.gate.w) { colour = mix(colour, vec3f(0.15, 0.55, 0.95), 0.75); }
    colour = mix(colour, vec3f(1.0), 0.6 * view.gateLooks.x);
  }
  return vec4f(colour * (0.45 + 0.6 * light(in.normal)), 1.0);
}

@fragment fn shovelFragment(in: Tool) -> @location(0) vec4f {
  return vec4f(in.colour * (0.45 + 0.6 * light(in.normal)), 1.0);
}

// ---------------------------------------------------------------------------------------------
// Balls: spheres drawn as camera-facing squares. Instances 0-3 are the hands' balls at their
// fingertips, the next 4 x 12 the grains or drops trickling from a pouring ball, the last 4 the
// balls in flight.

const trickle = 12u;

// How high a ball floats over the ground under it, metres: higher while it pours, so its stream shows.
fn ballLift(pour: f32) -> f32 {
  return select(0.06, 0.2 + 0.25 * pour, pour > 0.0);
}

fn pourOf(b: vec4f) -> f32 {
  return select(b.w, b.w - 2.0, b.w >= 2.0);
}

struct Ball {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  // Share of sand, wetness, full (0 or 1), and 1 for a grain or drop (drawn flat, no rim).
  @location(1) @interpolate(flat) look: vec4f,
  // Share of its sand that is clay.
  @location(2) @interpolate(flat) clay: f32,
}

fn hidden() -> Ball {
  var out: Ball;
  // Beyond the far plane: clipped.
  out.position = vec4f(0.0, 0.0, 2.0, 1.0);
  return out;
}

// Small repeatable randomness for the trickle.
fn hash(n: u32) -> f32 {
  var x = n * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967295.0;
}

@vertex fn ballVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Ball {
  let corners = array(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  var centre: vec3f;
  var radius: f32;
  var look: vec4f;
  var clay: f32;
  let n = view.handCount;
  if (i < 4u) {
    if (i >= n || view.balls[i].x <= 0.0) { return hidden(); }
    let b = view.balls[i];
    let tip = view.tips[i].xy;
    radius = b.x;
    centre = vec3f(tip.x, surfaceAt(tip) + radius + ballLift(pourOf(b)), tip.y);
    look = vec4f(b.y, b.z, select(0.0, 1.0, b.w >= 2.0), 0.0);
    clay = view.tips[i].w;
  } else if (i < 4u + 4u * trickle) {
    let k = (i - 4u) / trickle;
    let j = (i - 4u) % trickle;
    if (k >= n) { return hidden(); }
    let b = view.balls[k];
    let pour = pourOf(b);
    // More grains the stronger the pour.
    if (b.x <= 0.0 || pour <= 0.0 || f32(j) >= pour * f32(trickle)) { return hidden(); }
    let tip = view.tips[k].xy;
    let ground = surfaceAt(tip);
    let top = ground + ballLift(pour);
    let phase = fract(view.time * (2.0 + 1.0 * pour) + hash(j * 7u + k));
    // The stream narrows as it falls, and widens with the pour.
    let spread = (vec2f(hash(j * 13u + 1u), hash(j * 29u + 2u)) - 0.5) * b.x * (0.3 + 0.4 * pour) * (1.0 - 0.5 * phase);
    centre = vec3f(tip.x + spread.x, mix(top, ground, phase * phase), tip.y + spread.y);
    radius = 0.022 + 0.014 * pour;
    look = vec4f(b.y, b.z, 0.0, 1.0);
    clay = view.tips[k].w;
  } else {
    let f = i - 4u - 4u * trickle;
    if (f >= u32(view.flightCount)) { return hidden(); }
    let flight = view.flights[f];
    radius = flight.w;
    centre = vec3f(flight.x, surfaceAt(flight.xy) + radius + 0.06 + flight.z, flight.y);
    look = vec4f(view.flightLooks[f].x, view.flightLooks[f].y, 0.0, 0.0);
    clay = view.flightLooks[f].z;
  }
  // The square faces the camera: across is x, up is the camera's up.
  let up = vec3f(0.0, view.cosE, -view.sinE);
  let c = corners[v];
  var out: Ball;
  out.position = clip(centre + (vec3f(c.x, 0.0, 0.0) + c.y * up) * radius);
  out.local = c;
  out.look = look;
  out.clay = clay;
  return out;
}

@fragment fn ballFragment(in: Ball) -> @location(0) vec4f {
  let d2 = dot(in.local, in.local);
  if (d2 > 1.0) { discard; }
  let colour = mix(waterColour, sandColour(in.look.y, in.clay), in.look.x);
  if (in.look.w > 0.5) { return vec4f(colour * 0.95, 1.0); }
  // A sphere's normal: across, up, and towards the camera.
  let toward = sqrt(1.0 - d2);
  let up = vec3f(0.0, view.cosE, -view.sinE);
  let back = vec3f(0.0, view.sinE, view.cosE);
  let normal = in.local.x * vec3f(1.0, 0.0, 0.0) + in.local.y * up + toward * back;
  var shaded = colour * light(normal);
  // A glint, stronger on water.
  shaded += vec3f(1.0) * pow(max(toward, 0.0), 24.0) * mix(0.5, 0.15, in.look.x);
  // A full ball wears a bright rim.
  if (in.look.z > 0.5 && d2 > 0.72) { shaded = vec3f(1.0, 0.97, 0.85); }
  // A dark outline keeps it readable over sand of the same colour.
  if (d2 > 0.9 && in.look.z < 0.5) { shaded *= 0.45; }
  return vec4f(shaded, 1.0);
}
