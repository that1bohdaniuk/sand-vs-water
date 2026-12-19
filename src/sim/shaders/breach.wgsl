// Breach alerts, one thread per 8x8 tile. A tile is wet through when one of its sand cells, with no
// standing water of its own, is soaked past φ3 (it has lost all cohesion) and touches pure water.
// Such a tile alerts unless it was wet through in the last `window` steps; either way it records
// the step. The game reads `alerts` back a few times a second and clears it.
@group(0) @binding(1) var<storage, read> hs: array<f32>;
@group(0) @binding(2) var<storage, read> hm: array<f32>;
@group(0) @binding(3) var<storage, read> hw: array<f32>;
// The step each tile was last wet through, or `never`.
@group(0) @binding(4) var<storage, read_write> lastSeen: array<u32>;
@group(0) @binding(5) var<storage, read_write> alerts: array<u32>;

struct Clock {
  step: u32,
  window: u32,
  _pad0: u32,
  _pad1: u32,
}
@group(0) @binding(6) var<uniform> clock: Clock;

const never = 0xffffffffu;

fn pureWater(x: i32, y: i32) -> bool {
  if (x < 0 || y < 0 || x > lastX() || y > lastY()) { return false; }
  return hw[index(x, y)] > P.dryDepth;
}

fn wetThrough(x: i32, y: i32) -> bool {
  let i = index(x, y);
  if (hs[i] <= P.dryDepth || hw[i] > P.dryDepth) { return false; }
  if (hm[i] / (hm[i] + hs[i]) <= P.phi3) { return false; }
  return pureWater(x - 1, y) || pureWater(x + 1, y) || pureWater(x, y - 1) || pureWater(x, y + 1);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let tiles = vec2u(P.width, P.height) / 8u;
  if (id.x >= tiles.x || id.y >= tiles.y) { return; }
  var wet = false;
  for (var j = 0; j < 8 && !wet; j++) {
    for (var i = 0; i < 8 && !wet; i++) {
      wet = wetThrough(i32(id.x * 8u) + i, i32(id.y * 8u) + j);
    }
  }
  if (!wet) { return; }
  let t = id.y * tiles.x + id.x;
  let last = lastSeen[t];
  if (last == never || clock.step - last > clock.window) { alerts[t] = 1u; }
  lastSeen[t] = clock.step;
}
