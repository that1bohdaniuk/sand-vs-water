import { params } from './params';

const heights = ['H', 'hs', 'hw', 'hwMixed'] as const;
const velocities = { w: ['uw', 'vw'], wMixed: ['uwMixed', 'vwMixed'], s: ['us', 'vs'] } as const;

export type Height = (typeof heights)[number];
export type Layer = keyof typeof velocities;
const deformation = ['theta', 'Pxx', 'Pxy', 'Pyy'] as const;
export type FieldName = Height | (typeof velocities)[Layer][number] | (typeof deformation)[number];

/**
 * GPU buffers on a MAC grid. Heights sit at cell centres: ground `H`, sand `hs`, pure water
 * `hw` and water inside sand `hwMixed`. Each layer's velocity is one buffer of pairs: for cell
 * i, `.x` is the speed through its east face (u) and `.y` through its south face (v). The
 * outermost east and south faces are walls and stay 0. Pairs keep every pass within the
 * 8 storage buffers WebGPU guarantees. The sand's deformation gradient F = R(θ)P is stored per
 * cell as (θ, Pxx, Pxy, Pyy), and `stress` holds hs·σ as (xx, xy, yy) between two passes.
 */
export function createFields(device: GPUDevice) {
  const cells = params.grid * params.grid;
  const buffer = (floats: number) => device.createBuffer({
    size: cells * floats * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  return {
    height: Object.fromEntries(heights.map((h) => [h, buffer(1)])) as Record<Height, GPUBuffer>,
    velocity: { w: buffer(2), wMixed: buffer(2), s: buffer(2) } as Record<Layer, GPUBuffer>,
    deform: buffer(4),
    stress: buffer(4),
    /** Passes write here, then the result is copied over the field it replaces. */
    scratch: [buffer(4), buffer(4)],
    /** Always zero. Stands in for a layer that doesn't apply. */
    zero: buffer(1),
  };
}

export type Fields = ReturnType<typeof createFields>;

/** Where a named field lives: its buffer, and which float of each cell's group. */
export function locate(fields: Fields, name: FieldName): { buffer: GPUBuffer; stride: number; offset: number } {
  if ((heights as readonly string[]).includes(name)) return { buffer: fields.height[name as Height], stride: 1, offset: 0 };
  for (const [layer, [u, v]] of Object.entries(velocities)) {
    if (name === u || name === v) return { buffer: fields.velocity[layer as Layer], stride: 2, offset: name === u ? 0 : 1 };
  }
  const k = (deformation as readonly string[]).indexOf(name);
  if (k >= 0) return { buffer: fields.deform, stride: 4, offset: k };
  throw new Error(`Unknown field ${name}`);
}
