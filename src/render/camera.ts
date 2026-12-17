import { params } from '../sim/params';

/** A fixed camera south of the sandbox, looking north and down, far enough back to see all of it. */
const elevation = (55 * Math.PI) / 180;
const width = params.gridWidth * params.cellSize;
const length = params.gridHeight * params.cellSize;
const distance = Math.max(width, length) * 1.65;

export const camera = {
  eye: [width / 2, distance * Math.sin(elevation), length / 2 + distance * Math.cos(elevation)],
  sin: Math.sin(elevation),
  cos: Math.cos(elevation),
  /** Tangent of half the field of view. */
  tan: Math.tan((40 * Math.PI) / 360),
  near: 0.5,
  far: 100,
};

/** Screen position (-1..1, y up) of a point given in cells plus a height in metres. */
export function project(x: number, y: number, height: number): [number, number] {
  const rx = x * params.cellSize - camera.eye[0];
  const ry = height - camera.eye[1];
  const rz = y * params.cellSize - camera.eye[2];
  const up = ry * camera.cos - rz * camera.sin;
  const forward = -ry * camera.sin - rz * camera.cos;
  return [rx / (forward * camera.tan), up / (forward * camera.tan)];
}

/** The ground cell position under a screen point, or null if it misses the sandbox. */
export function pick(sx: number, sy: number, heightAt: (x: number, y: number) => number): [number, number] | null {
  const dir = [
    sx * camera.tan,
    sy * camera.tan * camera.cos - camera.sin,
    -sy * camera.tan * camera.sin - camera.cos,
  ];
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
