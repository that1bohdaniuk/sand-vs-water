// Pack: a held hand presses the sand under it, adding cohesion at `rate` Pa/s up to `capacity`.
// Pressing again adds nothing past that.
@group(0) @binding(2) var<storage, read> hs: array<f32>;
@group(0) @binding(3) var<storage, read_write> pack: array<f32>;

@compute @workgroup_size(THREADS)
fn main(@builtin(local_invocation_index) k: u32) {
  if (T.held == 0u) { report(k, IDLE_CODE, 0.0); return; }
  let b = box(T.radius);
  let cells = count(b);
  // Cells under the hand, those with sand, and how much cohesion was added (Pa, summed).
  var done = vec4f(0.0);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    let i = index(c.x, c.y);
    if (!inDisc(c)) { continue; }
    done.x += 1.0;
    if (hs[i] > P.dryDepth) {
      let before = pack[i];
      pack[i] = min(T.capacity, before + T.rate * T.dt);
      done += vec4f(0.0, 1.0, pack[i] - before, 0.0);
      wake(c);
    }
  }
  let all = total(k, done);
  if (all.x == 0.0) { report(k, OFF_SAND, 0.0); }
  else if (all.y == 0.0) { report(k, NOTHING_THERE, 0.0); }
  else if (all.z == 0.0) { report(k, ALREADY_DONE, 0.0); }
  else { report(k, WORKED, all.z / all.y); }
}
