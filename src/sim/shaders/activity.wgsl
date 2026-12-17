// Counts down each tile's idle counter, or resets it while anything in the tile moves, or while
// standing water still soaks into the sand (with limited soaking, see common.wgsl).
@group(0) @binding(1) var<storage, read> velW: array<vec2f>;
@group(0) @binding(2) var<storage, read> velM: array<vec2f>;
@group(0) @binding(3) var<storage, read> velS: array<vec2f>;
@group(0) @binding(4) var<storage, read> hs: array<f32>;
@group(0) @binding(5) var<storage, read> hw: array<f32>;
@group(0) @binding(6) var<storage, read> hm: array<f32>;
@group(0) @binding(7) var<storage, read_write> activity: array<u32>;

var<workgroup> moving: atomic<u32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) tile: vec3u, @builtin(local_invocation_index) k: u32) {
  if (k == 0u) { atomicStore(&moving, 0u); }
  workgroupBarrier();
  let i = index(i32(id.x), i32(id.y));
  let speed = max(max(abs(velW[i]), abs(velM[i])), abs(velS[i]));
  if (max(speed.x, speed.y) > P.idleSpeed || soaking(hs[i], hw[i], hm[i])) { atomicStore(&moving, 1u); }
  workgroupBarrier();
  if (k == 0u) {
    let t = tile.y * (P.width / 8u) + tile.x;
    if (atomicLoad(&moving) != 0u) {
      activity[t] = u32(P.idleSteps);
    } else {
      activity[t] = max(activity[t], 1u) - 1u;
    }
  }
}
