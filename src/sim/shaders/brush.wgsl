// The hands' soft brushes (fluent controls). One workgroup per brush and step loops over the cells
// near the stroke, so it can add up what it takes before it gives anything back, in one dispatch.
// Three entry points, each binding at most the storage buffers it needs:
//   sandMain   grab and carve sand, pour and draw sand, pat, throw sand
//   waterMain  grab (and fill at the tap), pour and draw water, throw water
//   pushMain   shove sand and push water
// A brush covers a capsule: every cell within `radius` cells of the segment start → end, weighted by
// one falloff, full up to `falloff` of the radius and easing to zero at the edge. Sand is never
// made or destroyed: it moves between cells and the hand's ball. Water is made only at the tap.
// Volumes are in m³; sums of heights over cells are in metres and become volumes times dx².

struct Brush {
  // The stroke this step (start → end), in cells (fractional), and its unit direction.
  start: vec2f,
  end: vec2f,
  dir: vec2f,
  // Where a throw lands, in cells.
  landing: vec2f,
  radius: f32,
  falloff: f32,
  // 0 to 1: how far the hold has ramped up.
  strength: f32,
  // Seconds this application covers: one simulation step.
  dt: f32,
  // Full rates (m³/s) and what the hand holds at most (m³).
  sandRate: f32,
  waterRate: f32,
  sandCap: f32,
  waterCap: f32,
  // Carve: width of each bank, cells.
  bankWidth: f32,
  // Pat: the height to flatten toward (`aim`, metres, ground plus sand) if `hasTarget`, the share of the
  // gap closed per second, and how fast it packs (Pa/s) up to `packMax`.
  aim: f32,
  patRate: f32,
  packRate: f32,
  packMax: f32,
  // Speed of the stroke (shove) or of a thrown ball (throw), m/s.
  speed: f32,
  kind: u32,
  hand: u32,
  team: u32,
  hasTarget: u32,
  // 1 while the fingertip is in the tap zone beyond the top edge.
  inTap: u32,
  wakeSteps: u32,
  // The targets (metres): rectangles as (x0, y0, x1, y1), then the well's centre and radius. No hand
  // changes the sand on them. All zero without targets.
  field: vec4f,
  house: vec4f,
  well: vec4f,
  // How fast hands move pure clay, as a share of the speed of sand.
  clayPace: f32,
}

@group(0) @binding(1) var<uniform> B: Brush;
@group(0) @binding(2) var<storage, read_write> hs: array<f32>;
@group(0) @binding(3) var<storage, read_write> hm: array<f32>;
@group(0) @binding(4) var<storage, read_write> deform: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> pack: array<vec2f>;

// Extra cohesion from patting (Pa) and the clay in the sand (m) are `pack`'s .x and .y.

// What each hand holds: sand, the water inside that sand, water on its own, and how much of the sand
// is clay (m³). Slots 0-3
// are the hands; slot 4 + k is a ball hand k threw that is still in the air.
struct Load {
  sand: f32,
  sandWater: f32,
  water: f32,
  clay: f32,
}

@group(0) @binding(6) var<storage, read_write> loads: array<Load, 8>;
@group(0) @binding(7) var<storage, read_write> activity: array<u32>;
@group(0) @binding(8) var<storage, read> ground: array<f32>;
@group(0) @binding(9) var<storage, read_write> hw: array<f32>;
@group(0) @binding(10) var<storage, read_write> velS: array<vec2f>;
@group(0) @binding(11) var<storage, read_write> velW: array<vec2f>;

const GRAB = 1u;
const CARVE = 2u;
const POUR = 3u;
const DRAW = 4u;
const PAT = 5u;
const SHOVE = 6u;
const THROW = 7u;
const LAUNCH = 8u;

const SAND_TEAM = 0u;
const WATER_TEAM = 1u;

// A hand this close to its capacity (m³, 10 µL) is full: 32-bit loads can stop a hair short.
const FULL_MARGIN = 1e-8;

const THREADS = 256u;
var<workgroup> partial: array<vec4f, THREADS>;

// The sum over the workgroup of each thread's `v`. Every thread must call it.
fn total(k: u32, v: vec4f) -> vec4f {
  partial[k] = v;
  workgroupBarrier();
  for (var s = THREADS / 2u; s > 0u; s /= 2u) {
    if (k < s) { partial[k] += partial[k + s]; }
    workgroupBarrier();
  }
  // A uniform load, so every thread may branch on the sum and meet the next barrier.
  let sum = workgroupUniformLoad(&partial[0]);
  workgroupBarrier();
  return sum;
}

var<workgroup> sharedLoad: Load;

// What this brush's hand holds, the same for every thread. Every thread must call it.
fn handLoad(k: u32) -> Load {
  if (k == 0u) { sharedLoad = loads[B.hand]; }
  return workgroupUniformLoad(&sharedLoad);
}

// The cells within `reach` cells of the stroke, clipped to the grid: lowest corner and size.
struct Box {
  low: vec2i,
  size: vec2i,
}

fn box(reach: f32) -> Box {
  let low = max(vec2i(floor(min(B.start, B.end) - reach)), vec2i(0));
  let high = min(vec2i(floor(max(B.start, B.end) + reach)), vec2i(lastX(), lastY()));
  return Box(low, max(high - low + 1, vec2i(0)));
}

fn count(b: Box) -> u32 {
  return u32(b.size.x * b.size.y);
}

fn cellAt(b: Box, n: u32) -> vec2i {
  return b.low + vec2i(i32(n) % b.size.x, i32(n) / b.size.x);
}

// Distance from a cell's centre to the stroke's segment, in cells.
fn strokeDistance(c: vec2i) -> f32 {
  let p = vec2f(c) + 0.5;
  let seg = B.end - B.start;
  let len2 = dot(seg, seg);
  let t = select(0.0, clamp(dot(p - B.start, seg) / len2, 0.0, 1.0), len2 > 1e-12);
  return length(p - (B.start + t * seg));
}

// The one falloff every brush uses: 1 near the stroke, easing to 0 at the radius.
fn weight(c: vec2i) -> f32 {
  let d = strokeDistance(c);
  if (d > B.radius) { return 0.0; }
  return 1.0 - smoothstep(B.falloff * B.radius, B.radius, d);
}

// Whether a cell is on a target or in the sluice's chamber (B.well.w metres from the top), where the
// sand is off limits.
fn onTarget(c: vec2i) -> bool {
  let p = (vec2f(c) + 0.5) * P.dx;
  return p.y < B.well.w || (all(p > B.field.xy) && all(p < B.field.zw)) || (all(p > B.house.xy) && all(p < B.house.zw))
    || distance(p, B.well.xy) < B.well.z;
}

// The falloff for everything that changes sand: nothing on a target.
fn sandWeight(c: vec2i) -> f32 {
  return select(weight(c), 0.0, onTarget(c));
}

// A brush that changes a tile makes it simulated again (see activity.wgsl).
fn wake(c: vec2i) {
  activity[u32(c.y / 8) * (P.width / 8u) + u32(c.x / 8)] = B.wakeSteps;
}

// Adds sand (`add`: sand, the water inside it, the clay in it, heights) to a cell. The new sand is undeformed and unpacked, so the
// cell's deformation and packing become the height-weighted mix, as advection mixes them.
fn depositSand(i: u32, add: vec3f) {
  let sand = add.x;
  let old = hs[i];
  let sum = old + sand;
  if (old > P.dryDepth) {
    deform[i] = (old * deform[i] + sand * UNDEFORMED) / sum;
    pack[i].x = old * pack[i].x / sum;
  } else {
    deform[i] = UNDEFORMED;
    pack[i].x = 0.0;
  }
  hs[i] = sum;
  hm[i] += add.y;
  pack[i].y = min(pack[i].y + add.z, sum);
}

// Takes a share `f` of a cell's sand, with its water and clay; returns what it took (as depositSand).
fn takeSand(i: u32, f: f32) -> vec3f {
  let sand = hs[i];
  let water = hm[i];
  let clay = pack[i].y;
  hs[i] = sand - sand * f;
  hm[i] = water - water * f;
  pack[i].y = min(clay - clay * f, hs[i]);
  if (hs[i] <= P.dryDepth) {
    deform[i] = UNDEFORMED;
    pack[i].x = 0.0;
  }
  return vec3f(sand - hs[i], water - hm[i], clay - pack[i].y);
}

// ---------------------------------------------------------------------------------------------
// Sand.

@compute @workgroup_size(THREADS)
fn sandMain(@builtin(local_invocation_index) k: u32) {
  let load = handLoad(k);
  if (B.team != SAND_TEAM) { return; }
  if (B.kind == GRAB) { grabSand(k, load); }
  else if (B.kind == CARVE) { carve(k, load); }
  // A hand holding water pours that first (waterMain); otherwise it pours its sand.
  else if ((B.kind == POUR || B.kind == DRAW) && load.water <= 0.0 && load.sand > 0.0) {
    let amount = min(pace(load.clay, load.sand) * B.sandRate * B.strength * B.dt, load.sand);
    spreadSand(k, load, amount);
  }
  else if (B.kind == THROW && load.sand > 0.0) { spreadSand(k, load, load.sand); }
  else if (B.kind == PAT) { pat(k); }
}

// How fast hands move this sand, clay being slower: 1 for no clay, down to B.clayPace.
fn pace(clay: f32, sand: f32) -> f32 {
  return select(1.0, mix(1.0, B.clayPace, clamp(clay / sand, 0.0, 1.0)), clay > 0.0 && sand > 0.0);
}

// Sand under the brush, weighted (heights summed), the brush's weight in all, and the clay in that sand.
fn sandUnder(k: u32, b: Box) -> vec4f {
  var here = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = sandWeight(c);
    let i = index(c.x, c.y);
    here += vec4f(w * hs[i], w, w * pack[i].y, 0.0);
  }
  return total(k, here);
}

// Digs `depth` metres times the brush's weight out of every cell under it, or all a cell has where
// it has less, so the hole keeps the brush's soft profile. Returns what it took (heights summed:
// sand, water inside, clay).
fn digSand(k: u32, b: Box, depth: f32) -> vec4f {
  var taken = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = sandWeight(c);
    let i = index(c.x, c.y);
    if (w > 0.0 && hs[i] > 0.0) {
      taken += vec4f(takeSand(i, min(1.0, w * depth / hs[i])), 0.0);
      wake(c);
    }
  }
  return total(k, taken);
}

fn grabSand(k: u32, load: Load) {
  let b = box(B.radius);
  let area = P.dx * P.dx;
  let under = sandUnder(k, b);
  let room = B.sandCap - load.sand;
  if (under.x <= 0.0 || room <= FULL_MARGIN) { return; }
  // Where cells run out it digs a little less than the rate this step: never more than fits.
  let amount = min(pace(under.z, under.x) * B.sandRate * B.strength * B.dt, room);
  let got = digSand(k, b, amount / (under.y * area));
  if (k == 0u) {
    loads[B.hand].sand = min(B.sandCap, load.sand + got.x * area);
    loads[B.hand].sandWater = load.sandWater + got.y * area;
    loads[B.hand].clay = load.clay + got.z * area;
  }
}

// Carve: a channel follows the stroke. The spoil fills the ball first; once it is full the rest
// lands evenly on banks `bankWidth` wide on both sides of the channel, alongside the brush. A bank
// off the grid gets nothing and the other gets it all; with no bank at all it digs only what fits.
fn carve(k: u32, load: Load) {
  let reach = B.radius;
  let seg = B.end - B.start;
  let len = length(seg);
  let along = select(B.dir, seg / len, len > 1e-6);
  if (dot(along, along) < 0.5) { return; }
  let side = vec2f(-along.y, along.x);
  let b = box(reach + B.bankWidth);
  let area = P.dx * P.dx;

  // Bank cells on each side (x: the `side` side, y: the other).
  var banks = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let d = vec2f(cellAt(b, n)) + 0.5 - B.start;
    let a = dot(d, along);
    let p = dot(d, side);
    if (a >= -reach && a <= len + reach && abs(p) > reach && abs(p) <= reach + B.bankWidth && !onTarget(cellAt(b, n))) {
      banks += select(vec4f(0.0, 1.0, 0.0, 0.0), vec4f(1.0, 0.0, 0.0, 0.0), p > 0.0);
    }
  }
  let sides = total(k, banks);
  let under = sandUnder(k, b);
  let room = max(0.0, B.sandCap - load.sand);
  var amount = pace(under.z, under.x) * B.sandRate * B.strength * B.dt;
  if (sides.x + sides.y == 0.0) { amount = min(amount, room); }
  if (amount <= 0.0 || under.x <= 0.0) { return; }
  let got = digSand(k, b, amount / (under.y * area));
  let gotSand = got.x * area;
  if (gotSand <= 0.0) { return; }

  let intoBall = min(gotSand, room);
  let ball = intoBall / gotSand;
  if (k == 0u) {
    loads[B.hand].sand = min(B.sandCap, load.sand + intoBall);
    loads[B.hand].sandWater = load.sandWater + got.y * area * ball;
    loads[B.hand].clay = load.clay + got.z * area * ball;
  }
  if (ball >= 1.0) { return; }
  let spoil = got.xyz * (1.0 - ball);
  let shares = select(vec2f(0.5), vec2f(1.0, 0.0), sides.y == 0.0);
  let split = select(shares, vec2f(0.0, 1.0), sides.x == 0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let d = vec2f(c) + 0.5 - B.start;
    let a = dot(d, along);
    let p = dot(d, side);
    if (a >= -reach && a <= len + reach && abs(p) > reach && abs(p) <= reach + B.bankWidth && !onTarget(c)) {
      let s = select(split.y / sides.y, split.x / sides.x, p > 0.0);
      depositSand(index(c.x, c.y), spoil * s);
      wake(c);
    }
  }
}

// Puts `amount` m³ of the hand's sand (with its share of the water and clay inside) on the cells under the
// brush, following its falloff: a soft mound for pour and throw, a ridge for draw.
fn spreadSand(k: u32, load: Load, amount: f32) {
  let b = box(B.radius);
  let area = P.dx * P.dx;
  let weights = sandUnder(k, b).y;
  if (weights <= 0.0) { return; }
  let all = amount >= load.sand;
  let water = select(load.sandWater * amount / load.sand, load.sandWater, all);
  let clay = select(load.clay * amount / load.sand, load.clay, all);
  let depths = vec3f(amount, water, clay) / (weights * area);
  var given = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = sandWeight(c);
    if (w > 0.0) {
      let i = index(c.x, c.y);
      let before = vec3f(hs[i], hm[i], pack[i].y);
      depositSand(i, w * depths);
      given += vec4f(vec3f(hs[i], hm[i], pack[i].y) - before, 0.0);
      wake(c);
    }
  }
  let gave = total(k, given);
  if (k == 0u) {
    // The last of it empties the hand exactly.
    loads[B.hand].sand = select(max(0.0, load.sand - gave.x * area), 0.0, all);
    loads[B.hand].sandWater = select(max(0.0, load.sandWater - gave.y * area), 0.0, all);
    loads[B.hand].clay = select(max(0.0, load.clay - gave.z * area), 0.0, all);
  }
}

// How much pat would change a cell's sand height before it is balanced (see pat).
fn patRaw(c: vec2i, aim: f32, close: f32) -> f32 {
  let i = index(c.x, c.y);
  return sandWeight(c) * close * (aim - (ground[i] + hs[i]));
}

// Pat: smooths the patch toward the target height and packs it. Sand only moves within the brush:
// what the high cells give, the low cells get, so the total never changes. Without a target yet
// (its height is still being read back) it flattens toward the patch's own average.
fn pat(k: u32) {
  let b = box(B.radius);
  var sums = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = sandWeight(c);
    let i = index(c.x, c.y);
    sums += vec4f(w, w * (ground[i] + hs[i]), 0.0, 0.0);
  }
  let s = total(k, sums);
  if (s.x <= 0.0) { return; }
  let aim = select(s.y / s.x, B.aim, B.hasTarget != 0u);
  let close = min(1.0, B.patRate * B.strength * B.dt);

  // What the target asks for in all, shared back over the brush so it adds up to nothing.
  var asked = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) { asked.x += patRaw(cellAt(b, n), aim, close); }
  let mean = total(k, asked).x / s.x;
  // A cell gives at most the sand it has; the side that has more is scaled down to match.
  var sides = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let d = patRaw(c, aim, close) - sandWeight(c) * mean;
    sides += select(vec4f(0.0, min(-d, hs[index(c.x, c.y)]), 0.0, 0.0), vec4f(d, 0.0, 0.0, 0.0), d > 0.0);
  }
  let moving = total(k, sides);
  let moved = min(moving.x, moving.y);
  if (moved > 0.0) {
    let toGive = moved / moving.y;
    var taken = vec4f(0.0);
    for (var n = k; n < count(b); n += THREADS) {
      let c = cellAt(b, n);
      let i = index(c.x, c.y);
      let d = patRaw(c, aim, close) - sandWeight(c) * mean;
      if (d < 0.0 && hs[i] > 0.0) {
        taken += vec4f(takeSand(i, min(1.0, min(-d, hs[i]) * toGive / hs[i])), 0.0);
        wake(c);
      }
    }
    let got = total(k, taken);
    for (var n = k; n < count(b); n += THREADS) {
      let c = cellAt(b, n);
      let d = patRaw(c, aim, close) - sandWeight(c) * mean;
      if (d > 0.0) {
        let add = d / moving.x * got.x;
        depositSand(index(c.x, c.y), vec3f(add, got.yz * add / max(got.x, 1e-30)));
        wake(c);
      }
    }
  }
  // Packing: same sand, harder to erode.
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let i = index(c.x, c.y);
    let w = sandWeight(c);
    if (w > 0.0 && hs[i] > P.dryDepth) {
      pack[i].x = min(B.packMax, pack[i].x + w * B.packRate * B.strength * B.dt);
      wake(c);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Water.

@compute @workgroup_size(THREADS)
fn waterMain(@builtin(local_invocation_index) k: u32) {
  let load = handLoad(k);
  let water = B.team == WATER_TEAM;
  if (B.kind == GRAB || (water && B.kind == CARVE)) { grabWater(k, load); }
  else if ((B.kind == POUR || B.kind == DRAW) && load.water > 0.0) {
    spreadWater(k, load, min(B.waterRate * B.strength * B.dt, load.water), false);
  }
  else if (B.kind == THROW && load.water > 0.0) { spreadWater(k, load, load.water, true); }
  else if (B.kind == LAUNCH && k == 0u) {
    // The ball leaves the hand: it flies in its own slot until it lands (a THROW from that slot).
    let air = loads[B.hand + 4u];
    loads[B.hand + 4u] = Load(air.sand + load.sand, air.sandWater + load.sandWater, air.water + load.water, air.clay + load.clay);
    loads[B.hand] = Load(0.0, 0.0, 0.0, 0.0);
  }
}

// The water hand grabs pure water (and fills at the tap). The sand hand grabs water only where
// there is no sand under the brush; over sand it grabs sand (sandMain).
fn grabWater(k: u32, load: Load) {
  let b = box(B.radius);
  let area = P.dx * P.dx;
  var here = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let i = index(c.x, c.y);
    let w = weight(c);
    here += vec4f(w * hw[i], w * hs[i], 0.0, 0.0);
  }
  let under = total(k, here);
  if (B.team == SAND_TEAM && under.y > P.dryDepth) { return; }
  let room = B.waterCap - load.water;
  if (room <= FULL_MARGIN) { return; }
  let wanted = B.waterRate * B.strength * B.dt;
  if (B.team == WATER_TEAM && B.inTap != 0u) {
    // The tap: the only place water comes from.
    if (k == 0u) { loads[B.hand].water = min(B.waterCap, load.water + min(wanted, room)); }
    return;
  }
  let pool = under.x * area;
  if (pool <= 0.0) { return; }
  let share = min(min(wanted, room), pool) / pool;
  var taken = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = weight(c);
    if (w > 0.0) {
      let i = index(c.x, c.y);
      let before = hw[i];
      hw[i] = before - before * min(1.0, w * share);
      taken.x += before - hw[i];
      wake(c);
    }
  }
  let got = total(k, taken);
  if (k == 0u) { loads[B.hand].water = min(B.waterCap, load.water + got.x * area); }
}

// Puts `amount` m³ of the hand's water on top of the ground under the brush, following its
// falloff. A thrown ball arrives moving along the throw.
fn spreadWater(k: u32, load: Load, amount: f32, thrown: bool) {
  let b = box(B.radius);
  let area = P.dx * P.dx;
  var weights = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) { weights.x += weight(cellAt(b, n)); }
  let all = total(k, weights).x;
  if (all <= 0.0) { return; }
  let depth = amount / (all * area);
  let drag = B.dir * min(B.speed, P.maxSpeed);
  var given = vec4f(0.0);
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = weight(c);
    if (w > 0.0) {
      let i = index(c.x, c.y);
      let before = hw[i];
      hw[i] = before + w * depth;
      given.x += hw[i] - before;
      if (thrown) { velW[i] = vec2f(towards(velW[i].x, drag.x), towards(velW[i].y, drag.y)); }
      wake(c);
    }
  }
  let gave = total(k, given);
  if (k == 0u) {
    loads[B.hand].water = select(max(0.0, load.water - gave.x * area), 0.0, amount >= load.water);
  }
}

// ---------------------------------------------------------------------------------------------
// Shove and push.

// Speed `v` dragged towards `d`: never slowed down, only sped up in d's direction.
fn towards(v: f32, d: f32) -> f32 {
  var out = v;
  if (d > 0.0) { out = max(v, d); }
  if (d < 0.0) { out = min(v, d); }
  return clamp(out, -P.maxSpeed, P.maxSpeed);
}

// On every face under the brush where the layer is, the speed along the stroke becomes at least
// the stroke's, eased by the falloff, up to the simulation's speed limit. The sand hand shoves sand
// and pushes water; the water hand only pushes water. Nothing is added or taken away.
@compute @workgroup_size(THREADS)
fn pushMain(@builtin(local_invocation_index) k: u32) {
  if (B.kind != SHOVE) { return; }
  let speed = min(B.speed, P.maxSpeed);
  if (speed < 0.05) { return; }
  let b = box(B.radius);
  let sand = B.team == SAND_TEAM;
  for (var n = k; n < count(b); n += THREADS) {
    let c = cellAt(b, n);
    let w = weight(c);
    if (w <= 0.0) { continue; }
    let drag = B.dir * speed * w;
    let i = index(c.x, c.y);
    let east = c.x < lastX();
    let south = c.y < lastY();
    let e = select(i, index(c.x + 1, c.y), east);
    let s = select(i, index(c.x, c.y + 1), south);
    if (sand && !onTarget(c)) {
      var v = velS[i];
      if (east && !onTarget(c + vec2i(1, 0)) && (hs[i] > P.dryDepth || hs[e] > P.dryDepth)) { v.x = towards(v.x, drag.x); }
      if (south && !onTarget(c + vec2i(0, 1)) && (hs[i] > P.dryDepth || hs[s] > P.dryDepth)) { v.y = towards(v.y, drag.y); }
      velS[i] = v;
    }
    var u = velW[i];
    if (east && (hw[i] > P.dryDepth || hw[e] > P.dryDepth)) { u.x = towards(u.x, drag.x); }
    if (south && (hw[i] > P.dryDepth || hw[s] > P.dryDepth)) { u.y = towards(u.y, drag.y); }
    velW[i] = u;
    wake(c);
  }
}
