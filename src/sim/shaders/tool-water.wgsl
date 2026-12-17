// The tools that move water between the ground and a hand. They never touch the sand.
//   Fill:   in the tap zone, the hand fills at `rate` up to `capacity`. The only source of water.
//   Scoop:  lifts pure water from the disc at `rate` up to `capacity`.
//   Wet:    pressed with an empty hand it scoops like Scoop; pressed with water it gives it at
//           `rate` into the sand: it fills the room left in the sand under the hand (up to the
//           sand's height), in proportion to that room, and what does not fit lies on top.
//   Splash: throws all the water the hand carries at once, onto the ground: it lies on top,
//           spread evenly over the disc, where it can run, soak in or be scooped up again.
@group(0) @binding(2) var<storage, read> hs: array<f32>;
@group(0) @binding(3) var<storage, read_write> hw: array<f32>;
@group(0) @binding(4) var<storage, read_write> hm: array<f32>;

@compute @workgroup_size(THREADS)
fn main(@builtin(local_invocation_index) k: u32) {
  let load = handLoad(k);
  if (T.kind == FILL) {
    if (T.held == 0u) { report(k, IDLE_CODE, 0.0); }
    else if (T.inTap == 0u) { report(k, NOT_AT_TAP, 0.0); }
    // Filling clamps to the capacity exactly, so no margin is needed here.
    else if (load.water >= T.capacity) { report(k, HAND_FULL, 0.0); }
    else {
      let filled = min(T.capacity, load.water + T.rate * T.dt);
      if (k == 0u) { loads[T.hand].water = filled; }
      report(k, TOOK, filled - load.water);
    }
    return;
  }
  var mode = select(IDLE, TAKE, T.held != 0u);
  if (T.kind == SPLASH && T.held != 0u) { mode = GIVE; }
  if (T.kind == WET) { mode = chooseMode(k, load.water > 0.0); }
  if (mode == IDLE) { report(k, IDLE_CODE, 0.0); return; }
  let b = box(T.radius);
  let cells = count(b);
  let area = P.dx * P.dx;

  // Under the hand: pure water, room in the sand, number of cells (heights summed).
  var here = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    if (inDisc(c)) {
      let i = index(c.x, c.y);
      here += vec4f(hw[i], max(0.0, hs[i] - hm[i]), 1.0, 0.0);
    }
  }
  let under = total(k, here);
  if (under.z == 0.0) { report(k, OFF_SAND, 0.0); return; }

  if (mode == TAKE) {
    if (load.water >= T.capacity - FULL_MARGIN) { report(k, HAND_FULL, 0.0); return; }
    if (under.x <= P.dryDepth) { report(k, NOTHING_TO_TAKE, 0.0); return; }
    let amount = min(min(T.rate * T.dt, T.capacity - load.water), under.x * area);
    let f = min(1.0, amount / (under.x * area));
    var taken = vec4f(0.0);
    for (var n = k; n < cells; n += THREADS) {
      let c = cellAt(b, n);
      if (inDisc(c)) {
        let i = index(c.x, c.y);
        let before = hw[i];
        hw[i] = before - before * f;
        taken.x += before - hw[i];
        wake(c);
      }
    }
    let got = total(k, taken);
    if (k == 0u) { loads[T.hand].water = load.water + got.x * area; }
    report(k, TOOK, got.x * area);
    return;
  }

  // GIVE
  if (load.water <= 0.0) { report(k, NOTHING_TO_GIVE, 0.0); return; }
  let all = T.kind == SPLASH || T.rate * T.dt >= load.water;
  let amount = select(T.rate * T.dt, load.water, all) / area;
  // Wet fills the sand's room first; Splash puts everything on top.
  let room = select(under.y, 0.0, T.kind == SPLASH);
  let intoSand = min(1.0, amount / max(room, 1e-30));
  let onTop = max(0.0, amount - room) / under.z;
  var given = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    if (inDisc(c)) {
      let i = index(c.x, c.y);
      let before = hw[i] + hm[i];
      if (room > 0.0) { hm[i] += max(0.0, hs[i] - hm[i]) * intoSand; }
      hw[i] += onTop;
      given.x += hw[i] + hm[i] - before;
      wake(c);
    }
  }
  let gave = total(k, given);
  if (k == 0u) { loads[T.hand].water = select(load.water - gave.x * area, 0.0, all); }
  report(k, GAVE, gave.x * area);
}
