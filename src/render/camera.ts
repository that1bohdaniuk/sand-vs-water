import { params } from '../sim/params';

/**
 * A camera south of the point it looks at, looking north and down. It follows the player's hand:
 * `follow` moves it so it looks at a point on the sandbox from a fixed distance.
 */
const elevation = (55 * Math.PI) / 180;
/** Metres from the camera to the point it looks at: far enough that the strip's whole width fits. */
const distance = Math.max(10, 1.6 * params.gridWidth * params.cellSize);

export const camera = {
  eye: [0, 0, 0],
  sin: Math.sin(elevation),
  cos: Math.cos(elevation),
  /** Tangent of half the field of view. */
  tan: Math.tan((40 * Math.PI) / 360),
  near: 0.5,
  far: 100,
};

/** Points the camera at (x, y) on the sandbox, in metres, at height `height`. */
export function follow(x: number, y: number, height: number): void {
  camera.eye = [x, height + distance * camera.sin, y + distance * camera.cos];
}

/** The stretch of the strip on screen, straight ahead: y in metres at the top and bottom edges. */
export function visibleStretch(): { top: number; bottom: number } {
  const ground = camera.eye[1] - distance * camera.sin;
  return { top: pointOnPlane(0, 1, ground)?.y ?? 0, bottom: pointOnPlane(0, -1, ground)?.y ?? 0 };
}

// Start over the middle of the top end.
follow((params.gridWidth * params.cellSize) / 2, 3, 0);

/** Screen position (-1..1, y up) of a point given in cells plus a height in metres. */
export function project(x: number, y: number, height: number): [number, number] {
  const rx = x * params.cellSize - camera.eye[0];
  const ry = height - camera.eye[1];
  const rz = y * params.cellSize - camera.eye[2];
  const up = ry * camera.cos - rz * camera.sin;
  const forward = -ry * camera.sin - rz * camera.cos;
  return [rx / (forward * camera.tan), up / (forward * camera.tan)];
}

/** Direction of the ray through a screen point. */
function ray(sx: number, sy: number): number[] {
  return [
    sx * camera.tan,
    sy * camera.tan * camera.cos - camera.sin,
    -sy * camera.tan * camera.sin - camera.cos,
  ];
}

/**
 * Where the ray through a screen point meets the level plane at `height`, in metres on the
 * sandbox, or null above the horizon. Unlike `pick`, it also gives points off the sandbox.
 */
export function pointOnPlane(sx: number, sy: number, height: number): { x: number; y: number } | null {
  const dir = ray(sx, sy);
  if (dir[1] >= 0) return null;
  const t = (height - camera.eye[1]) / dir[1];
  return { x: camera.eye[0] + dir[0] * t, y: camera.eye[2] + dir[2] * t };
}

/** The ground cell position under a screen point, or null if it misses the sandbox. */
export function pick(sx: number, sy: number, heightAt: (x: number, y: number) => number): [number, number] | null {
  const dir = ray(sx, sy);
  const at = (t: number) => {
    const x = (camera.eye[0] + dir[0] * t) / params.cellSize;
    const y = (camera.eye[2] + dir[2] * t) / params.cellSize;
    const inside = x >= 0 && y >= 0 && x <= params.gridWidth && y <= params.gridHeight;
    return { x, y, under: inside && camera.eye[1] + dir[1] * t <= heightAt(x, y) };
  };

  const step = params.cellSize;
  for (let t = step; t < camera.far; t += step) {
    if (!at(t).under) continue;
    let low = t - step;
    let high = t;
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (at(mid).under) high = mid;
      else low = mid;
    }
    const hit = at(high);
    return [hit.x, hit.y];
  }
  return null;
}
