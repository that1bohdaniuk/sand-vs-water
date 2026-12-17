// Pack: a held hand presses the sand under it, adding cohesion at `rate` Pa/s up to `capacity`.
// Pressing again adds nothing past that.
@group(0) @binding(2) var<storage, read> hs: array<f32>;
@group(0) @binding(3) var<storage, read_write> pack: array<f32>;

@compute @workgroup_size(THREADS)
fn main(@builtin(local_invocation_index) k: u32) {
  if (T.held == 0u) { return; }
  let b = box(T.radius);
  let cells = count(b);
  for (var n = k; n < cells; n += THREADS) {
    let c = cellAt(b, n);
    let i = index(c.x, c.y);
    if (inDisc(c) && hs[i] > P.dryDepth) {
      pack[i] = min(T.capacity, pack[i] + T.rate * T.dt);
      wake(c);
    }
  }
}
