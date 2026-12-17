// Carry: a held hand digs sand (with the water inside it) from the disc under it until it holds
// `capacity`; pressed again while holding sand, it drops it there, spread evenly over the disc.
// Digging takes the same share of every cell's sand, so it never takes more than a cell has.
@compute @workgroup_size(THREADS)
fn main(@builtin(local_invocation_index) k: u32) {
  let load = handLoad(k);
  let mode = chooseMode(k, load.sand > 0.0);
  if (mode == IDLE) { report(k, IDLE_CODE, 0.0); return; }
  let b = box(T.radius);
  let cells = count(b);
  let area = P.dx * P.dx;

  // What lies under the hand: sand (heights summed) and the number of cells.
  var here = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    if (inDisc(c)) { here += vec4f(hs[index(c.x, c.y)], 0.0, 1.0, 0.0); }
  }
  let under = total(k, here);
  if (under.z == 0.0) { report(k, OFF_SAND, 0.0); return; }

  if (mode == TAKE) {
    if (load.sand >= T.capacity - FULL_MARGIN) { report(k, HAND_FULL, 0.0); return; }
    if (under.x <= P.dryDepth) { report(k, NOTHING_TO_TAKE, 0.0); return; }
    let amount = min(min(T.rate * T.dt, T.capacity - load.sand), under.x * area);
    let f = min(1.0, amount / (under.x * area));
    var taken = vec4f(0.0);
    for (var n = k; n < cells; n += THREADS) {
      let c = cellAt(b, n);
      if (inDisc(c)) {
        taken += vec4f(takeSand(index(c.x, c.y), f), 0.0, 0.0);
        wake(c);
      }
    }
    let got = total(k, taken);
    if (k == 0u) {
      loads[T.hand].sand = load.sand + got.x * area;
      loads[T.hand].sandWater = load.sandWater + got.y * area;
    }
    report(k, TOOK, got.x * area);
    return;
  }

  // GIVE: drop sand at `rate`, spread evenly over the cells of the disc inside the grid.
  if (load.sand <= 0.0) { report(k, NOTHING_TO_GIVE, 0.0); return; }
  let amount = min(T.rate * T.dt, load.sand);
  let share = amount / load.sand;
  let water = load.sandWater * share;
  let sandDepth = amount / (under.z * area);
  let waterDepth = water / (under.z * area);
  var given = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    if (inDisc(c)) {
      let i = index(c.x, c.y);
      let before = vec2f(hs[i], hm[i]);
      depositSand(i, sandDepth, waterDepth);
      given += vec4f(vec2f(hs[i], hm[i]) - before, 0.0, 0.0);
      wake(c);
    }
  }
  let gave = total(k, given);
  if (k == 0u) {
    // The last of it empties the hand exactly.
    loads[T.hand].sand = select(load.sand - gave.x * area, 0.0, share >= 1.0);
    loads[T.hand].sandWater = select(load.sandWater - gave.y * area, 0.0, share >= 1.0);
  }
  report(k, GAVE, gave.x * area);
}
