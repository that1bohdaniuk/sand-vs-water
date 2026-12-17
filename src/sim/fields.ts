import { params } from './params';

/**
 * GPU buffers on a MAC grid, one float per cell. `H` (ground) and `hw` (water depth) sit at
 * cell centres. `uw[i]` is the speed through cell i's east face, `vw[i]` through its south
 * face. The outermost east and south faces are walls and stay 0.
 * Moving fields come in pairs: each substep reads one and writes the other.
 */
export function createFields(device: GPUDevice) {
  const size = params.grid * params.grid * 4;
  const buffer = () => device.createBuffer({
    size,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  const pair = () => [buffer(), buffer()] as const;
  return { H: buffer(), hw: pair(), uw: pair(), vw: pair() };
}

export type Fields = ReturnType<typeof createFields>;
export type FieldName = keyof Fields;
