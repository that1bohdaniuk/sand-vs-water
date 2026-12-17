// Trench: dragged along a stroke, it digs a channel `halfWidth` cells either side of the line
// through the hand and piles that sand evenly on banks `sideWidth` wide on both sides. A bank that
// would lie outside the grid gets nothing; the other bank gets it all.
@compute @workgroup_size(THREADS)
fn main(@builtin(local_invocation_index) k: u32) {
  let speed = length(T.dir);
  if (T.held == 0u) { report(k, IDLE_CODE, 0.0); return; }
  if (speed < 0.05) { report(k, NOT_MOVING, 0.0); return; }
  let along = T.dir / speed;
  let across = vec2f(-along.y, along.x);
  let b = box(T.radius + T.halfWidth + T.sideWidth);
  let cells = count(b);

  // Which part of the stroke a cell is in: 0 outside, 1 the channel, 2 the bank on the `across`
  // side, 3 the other bank.
  var banks = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    let d = offset(c);
    let a = dot(d, along);
    let p = dot(d, across);
    if (abs(a) <= T.radius && abs(p) > T.halfWidth && abs(p) <= T.halfWidth + T.sideWidth) {
      banks += select(vec4f(0.0, 1.0, 0.0, 0.0), vec4f(1.0, 0.0, 0.0, 0.0), p > 0.0);
    }
  }
  let sides = total(k, banks);
  if (cells == 0u) { report(k, OFF_SAND, 0.0); return; }
  if (sides.x + sides.y == 0.0) { report(k, NO_ROOM, 0.0); return; }

  // Dig the channel: up to `rate` metres of depth per second.
  var dug = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    let d = offset(c);
    if (abs(dot(d, along)) <= T.radius && abs(dot(d, across)) <= T.halfWidth) {
      let i = index(c.x, c.y);
      if (hs[i] > P.dryDepth) {
        dug += vec4f(takeSand(i, min(1.0, T.rate * T.dt / hs[i])), 0.0, 0.0);
        wake(c);
      }
    }
  }
  let moved = total(k, dug);
  if (moved.x == 0.0) { report(k, NOTHING_THERE, 0.0); return; }
  report(k, WORKED, moved.x * P.dx * P.dx);

  // Pile it on the banks, half on each (all on one if the other is off the grid).
  let shares = select(vec2f(0.5), vec2f(1.0, 0.0), sides.y == 0.0);
  let split = select(shares, vec2f(0.0, 1.0), sides.x == 0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    let d = offset(c);
    let a = dot(d, along);
    let p = dot(d, across);
    if (abs(a) <= T.radius && abs(p) > T.halfWidth && abs(p) <= T.halfWidth + T.sideWidth) {
      let s = select(split.y / sides.y, split.x / sides.x, p > 0.0);
      depositSand(index(c.x, c.y), moved.x * s, moved.y * s);
      wake(c);
    }
  }
}
