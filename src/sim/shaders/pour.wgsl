// Adds the same depth to every cell of a disc or a rectangle (the brush and inlets).
struct Pour {
  // Rectangle corners, both included. Used when `rectangle` is 1.
  low: vec2i,
  high: vec2i,
  // Disc centre and radius in cells. Used when `rectangle` is 0.
  centre: vec2i,
  radius: i32,
  depth: f32,
  width: u32,
  height: u32,
  wakeSteps: u32,
  rectangle: u32,
}

@group(0) @binding(0) var<uniform> pour: Pour;
@group(0) @binding(1) var<storage, read_write> h: array<f32>;
// Idle counters of the tiles (see activity.wgsl): pouring wakes the tiles it touches.
@group(0) @binding(2) var<storage, read_write> activity: array<u32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= pour.width || id.y >= pour.height) { return; }
  let cell = vec2i(id.xy);
  let d = cell - pour.centre;
  var inside = d.x * d.x + d.y * d.y <= pour.radius * pour.radius;
  if (pour.rectangle == 1u) { inside = all(cell >= pour.low) && all(cell <= pour.high); }
  if (inside) {
    h[id.y * pour.width + id.x] += pour.depth;
    activity[(id.y / 8u) * (pour.width / 8u) + id.x / 8u] = pour.wakeSteps;
  }
}
