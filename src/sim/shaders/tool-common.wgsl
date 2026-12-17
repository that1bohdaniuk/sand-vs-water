// Shared by the tools (tool-*.wgsl). A tool runs as one workgroup that loops over the cells near
// the hand, so it can add up what it takes before it gives anything back, all within one dispatch.
// Volumes are in cubic metres; sums over cells of heights are in metres and become volumes times dx².
struct Tool {
  // The hand, in cells (fractional), and its stroke: velocity in m/s.
  centre: vec2f,
  dir: vec2f,
  // Radius of the disc the tool works on, in cells.
  radius: f32,
  // Seconds this application covers: one simulation step.
  dt: f32,
  // How fast the tool works (m³/s, m/s of depth, or Pa/s) and how much a hand holds (m³ or Pa).
  rate: f32,
  capacity: f32,
  hand: u32,
  kind: u32,
  held: u32,
  // 1 while the hand is in the tap zone beyond the top edge.
  inTap: u32,
  wakeSteps: u32,
  // Trench: half the width of the channel, and the width of the bank on each side, in cells.
  halfWidth: f32,
  sideWidth: f32,
  _pad: f32,
}

@group(0) @binding(1) var<uniform> T: Tool;

// What each hand carries: sand, the water inside that sand, and water on its own (m³).
// `mode` remembers what a held tool decided when it was pressed (see TAKE and GIVE).
struct Load {
  sand: f32,
  sandWater: f32,
  water: f32,
  mode: u32,
}

// Bindings 2-7 are each tool family's fields; these two are shared.
@group(0) @binding(8) var<storage, read_write> loads: array<Load, 4>;
@group(0) @binding(9) var<storage, read_write> activity: array<u32>;

const CARRY = 0u;
const SHOVE = 1u;
const TRENCH = 2u;
const PACK = 3u;
const WET = 4u;
const FILL = 5u;
const SCOOP = 6u;
const PUSH = 7u;
const SPLASH = 8u;

// A held Carry or Wet takes from the ground if the hand was empty when pressed, else gives.
const IDLE = 0u;
const TAKE = 1u;
const GIVE = 2u;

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

// The cells within `reach` cells of the hand, clipped to the grid: lowest corner and size.
struct Box {
  low: vec2i,
  size: vec2i,
}

fn box(reach: f32) -> Box {
  let low = max(vec2i(floor(T.centre - reach)), vec2i(0));
  let high = min(vec2i(floor(T.centre + reach)), vec2i(lastX(), lastY()));
  return Box(low, max(high - low + 1, vec2i(0)));
}

fn count(b: Box) -> u32 {
  return u32(b.size.x * b.size.y);
}

fn cellAt(b: Box, n: u32) -> vec2i {
  return b.low + vec2i(i32(n) % b.size.x, i32(n) / b.size.x);
}

// From the hand to the centre of a cell, in cells.
fn offset(c: vec2i) -> vec2f {
  return vec2f(c) + 0.5 - T.centre;
}

fn inDisc(c: vec2i) -> bool {
  let d = offset(c);
  return dot(d, d) <= T.radius * T.radius;
}

// A tool that changes a tile makes it simulated again (see activity.wgsl).
fn wake(c: vec2i) {
  activity[u32(c.y / 8) * (P.width / 8u) + u32(c.x / 8)] = T.wakeSteps;
}

var<workgroup> sharedLoad: Load;

// What this tool's hand carries, the same for every thread. Every thread must call it.
fn handLoad(k: u32) -> Load {
  if (k == 0u) { sharedLoad = loads[T.hand]; }
  return workgroupUniformLoad(&sharedLoad);
}

// What a held Carry or Wet does this step: decided on the first held step, kept until released.
var<workgroup> chosenMode: u32;

fn chooseMode(k: u32, hasSomething: bool) -> u32 {
  if (k == 0u) {
    var mode = loads[T.hand].mode;
    if (T.held == 0u) { mode = IDLE; }
    else if (mode == IDLE) { mode = select(TAKE, GIVE, hasSomething); }
    loads[T.hand].mode = mode;
    chosenMode = mode;
  }
  return workgroupUniformLoad(&chosenMode);
}
