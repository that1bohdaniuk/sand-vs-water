// Shove (sand) and Push (pure water): a hand moving through the layer drags it along. On every
// face in the disc where the layer is present, the speed along the stroke becomes at least the
// hand's, up to the simulation's speed limit. Nothing is added or taken away.
@group(0) @binding(2) var<storage, read> hs: array<f32>;
@group(0) @binding(3) var<storage, read> hw: array<f32>;
@group(0) @binding(4) var<storage, read_write> velS: array<vec2f>;
@group(0) @binding(5) var<storage, read_write> velW: array<vec2f>;

// Speed `v` dragged towards `d`: never slowed down, only sped up in d's direction.
fn towards(v: f32, d: f32) -> f32 {
  var out = v;
  if (d > 0.0) { out = max(v, d); }
  if (d < 0.0) { out = min(v, d); }
  return clamp(out, -P.maxSpeed, P.maxSpeed);
}

fn present(i: u32) -> bool {
  return select(hw[i], hs[i], T.kind == SHOVE) > P.dryDepth;
}

@compute @workgroup_size(THREADS)
fn main(@builtin(local_invocation_index) k: u32) {
  let speed = length(T.dir);
  if (T.held == 0u) { report(k, IDLE_CODE, 0.0); return; }
  if (speed < 0.05) { report(k, NOT_MOVING, 0.0); return; }
  let drag = T.dir * min(1.0, P.maxSpeed / speed);
  let b = box(T.radius);
  let cells = count(b);
  // Cells under the hand, and faces where the layer is, to drag.
  var done = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    if (!inDisc(c)) { continue; }
    done.x += 1.0;
    let i = index(c.x, c.y);
    var v = select(velW[i], velS[i], T.kind == SHOVE);
    // The cell's east and south faces, where the layer is on either side.
    if (c.x < lastX() && (present(i) || present(index(c.x + 1, c.y)))) { v.x = towards(v.x, drag.x); done.y += 1.0; }
    if (c.y < lastY() && (present(i) || present(index(c.x, c.y + 1)))) { v.y = towards(v.y, drag.y); done.y += 1.0; }
    if (T.kind == SHOVE) { velS[i] = v; } else { velW[i] = v; }
    wake(c);
  }
  let all = total(k, done);
  if (all.x == 0.0) { report(k, OFF_SAND, 0.0); }
  else if (all.y == 0.0) { report(k, NOTHING_THERE, 0.0); }
  else { report(k, WORKED, all.y); }
}
