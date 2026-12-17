// The open far edge: pure water in the far row leaves the sandbox and is added to the goal
// counter. Sand and the water inside it stay. One workgroup covers the whole row.
@group(0) @binding(1) var<storage, read_write> hw: array<f32>;
// Microlitres that have left, as a 64-bit integer: low word, high word. Integers don't lose
// small additions as the total grows, the way a float sum would.
@group(0) @binding(2) var<storage, read_write> goal: array<u32, 2>;

const threads = 256u;
var<workgroup> partial: array<f32, threads>;

@compute @workgroup_size(threads)
fn main(@builtin(local_invocation_index) k: u32) {
  let row = P.height - 1u;
  var sum = 0.0;
  for (var x = k; x < P.width; x += threads) {
    let i = row * P.width + x;
    sum += hw[i];
    hw[i] = 0.0;
  }
  partial[k] = sum;
  workgroupBarrier();
  for (var stride = threads / 2u; stride > 0u; stride /= 2u) {
    if (k < stride) { partial[k] += partial[k + stride]; }
    workgroupBarrier();
  }
  if (k == 0u) {
    // Depth times cell area is cubic metres; 1e9 microlitres per cubic metre.
    let add = u32(round(partial[0] * P.dx * P.dx * 1e9));
    let low = goal[0] + add;
    if (low < goal[0]) { goal[1] += 1u; }
    goal[0] = low;
  }
}
