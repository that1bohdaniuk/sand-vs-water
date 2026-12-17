// A tile is simulated when it or a neighbouring tile has been moving recently.
@group(0) @binding(1) var<storage, read> activity: array<u32>;
@group(0) @binding(2) var<storage, read_write> flags: array<u32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let tiles = vec2i(vec2u(P.width, P.height) / 8u);
  if (i32(id.x) >= tiles.x || i32(id.y) >= tiles.y) { return; }
  var on = P.skipIdleTiles == 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let x = i32(id.x) + i;
      let y = i32(id.y) + j;
      if (x >= 0 && y >= 0 && x < tiles.x && y < tiles.y && activity[y * tiles.x + x] > 0u) { on = true; }
    }
  }
  flags[id.y * u32(tiles.x) + id.x] = select(0u, 1u, on);
}
