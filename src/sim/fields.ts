/** Fields that change during a step. Each has two buffers: passes read one and write the other. */
const pairs = { hs: 1, hw: 1, hwMixed: 1, velW: 2, velM: 2, velS: 2, deform: 4, pack: 2 } as const;
export type PairName = keyof typeof pairs;

const velocityNames = { uw: ['velW', 0], vw: ['velW', 1], uwMixed: ['velM', 0], vwMixed: ['velM', 1], us: ['velS', 0], vs: ['velS', 1] } as const;
const deformationNames = { theta: 0, Pxx: 1, Pxy: 2, Pyy: 3 } as const;
export type FieldName = 'H' | 'hs' | 'hw' | 'hwMixed' | 'pack' | 'clay' | keyof typeof velocityNames | keyof typeof deformationNames;

/**
 * GPU buffers on a MAC grid of `width` x `height` cells, row by row: cell (x, y) is at
 * y * width + x. Heights sit at cell centres: ground `H`, sand `hs`, pure water
 * `hw` and water inside sand `hwMixed`. Each layer's velocity is one buffer of pairs: for cell
 * i, `.x` is the speed through its east face (u) and `.y` through its south face (v). The
 * outermost east and south faces are walls and stay 0. The sand's deformation gradient
 * F = R(θ)P is stored per cell as (θ, Pxx, Pxy, Pyy), and `stress` holds hs·σ as (xx, xy, yy)
 * between two passes. `pack` holds two things that move with the sand like θ and P: extra cohesion in
 * Pa from patting it (`pack`), and how much of the sand's height is clay in metres (`clay`). Tiles of 8x8 cells carry an idle counter (`activity`) and a flag saying
 * whether they are simulated this step (`active`).
 */
export function createFields(device: GPUDevice, width: number, height: number) {
  const cells = width * height;
  const tiles = (width / 8) * (height / 8);
  const buffer = (label: string, size: number) => device.createBuffer({
    label,
    size,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  return {
    H: buffer('H', cells * 4),
    /** Always zero. Stands in for a layer that doesn't apply. */
    zero: buffer('zero', cells * 4),
    stress: buffer('stress', cells * 16),
    activity: buffer('activity', tiles * 4),
    active: buffer('active', tiles * 4),
    pairs: Object.fromEntries(Object.entries(pairs).map(([name, floats]) =>
      [name, [0, 1].map((k) => buffer(`${name}${k}`, cells * floats * 4))])) as Record<PairName, GPUBuffer[]>,
  };
}

export type Fields = ReturnType<typeof createFields>;

/** Where a named field lives: a static buffer or a pair, and which float of each cell's group. */
export function locate(name: FieldName): { field: PairName | 'H'; stride: number; offset: number } {
  if (name === 'H') return { field: 'H', stride: 1, offset: 0 };
  if (name === 'hs' || name === 'hw' || name === 'hwMixed') return { field: name, stride: 1, offset: 0 };
  if (name === 'pack' || name === 'clay') return { field: 'pack', stride: 2, offset: name === 'pack' ? 0 : 1 };
  if (name in velocityNames) {
    const [field, offset] = velocityNames[name as keyof typeof velocityNames];
    return { field, stride: 2, offset };
  }
  return { field: 'deform', stride: 4, offset: deformationNames[name as keyof typeof deformationNames] };
}
