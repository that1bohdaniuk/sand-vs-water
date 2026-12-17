struct Pour {
  centre: vec2i,
  radius: i32,
  depth: f32,
  n: u32,
  wakeSteps: u32,
}

@group(0) @binding(0) var<uniform> pour: Pour;
@group(0) @binding(1) var<storage, read_write> h: array<f32>;
// Idle counters of the tiles (see activity.wgsl): pouring wakes the tiles it touches.
@group(0) @binding(2) var<storage, read_write> activity: array<u32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= pour.n || id.y >= pour.n) { return; }
  let d = vec2i(id.xy) - pour.centre;
  if (d.x * d.x + d.y * d.y <= pour.radius * pour.radius) {
    h[id.y * pour.n + id.x] += pour.depth;
    activity[(id.y / 8u) * (pour.n / 8u) + id.x / 8u] = pour.wakeSteps;
  }
}
