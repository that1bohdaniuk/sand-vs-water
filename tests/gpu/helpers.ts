import type { Page } from '@playwright/test';
import type { Quality } from '../../src/sim/params';

/** A grid in cells. `quality` (standard if omitted) sets the cell size and the water substeps. */
export type Grid = { width: number; height: number; quality?: Quality };

/** The square grid the baseline was built and tuned on. Tests with fixed cell positions use it. */
export const square: Grid = { width: 256, height: 256 };

/** The game's sandbox, 5.2 x 30 m, at each quality. */
export const strip: Grid = { width: 104, height: 600 };
export const highStrip: Grid = { width: 208, height: 1200, quality: 'high' };
export const strips = [strip, highStrip];

/** Conservation runs on these: the square grid and the game's strip, each at both qualities. */
export const conservationGrids: Grid[] = [square, strip, { ...square, quality: 'high' }, highStrip];

export const gridName = ({ width, height, quality = 'standard' }: Grid) => `${width}x${height} ${quality}`;

/**
 * Opens the game and puts small simulation helpers on `window`, next to the real GPU. Simulators
 * made with `makeSim` use `grid` (the game's own sandbox if omitted); `useGrid(w, h)` changes it,
 * and `nx`, `ny` always hold the current width and height in cells. `scale` is how many of the grid's
 * cells make 5 cm (1 at standard, 2 at high), for tests that place things in 5 cm cells.
 */
export async function setup(page: Page, grid?: Grid) {
  await page.goto('/');
  await page.evaluate(async (grid) => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const { Simulator } = await import('/src/sim/simulator.ts');
    const paramsModule = await import('/src/sim/params.ts');
    const { packUniforms } = await import('/src/sim/simulator.ts');
    const { piles } = await import('/src/scenes/piles.ts');
    const common = (await import('/src/sim/shaders/common.wgsl?raw')).default;
    const plasticity = (await import('/src/sim/shaders/plasticity.wgsl?raw')).default;
    const device = await initGPU();
    const { params } = paramsModule;
    // The page also runs the game, whose starting scene sets parameters of its own.
    paramsModule.setQuality(grid?.quality ?? 'standard');
    Object.assign(params, paramsModule.defaults);
    Object.assign(paramsModule.gameplay, paramsModule.gameplayDefaults);
    const useGrid = (width: number, height: number) => {
      Object.assign(params, { gridWidth: width, gridHeight: height });
      Object.assign(window, { nx: width, ny: height });
    };
    useGrid(grid?.width ?? params.gridWidth, grid?.height ?? params.gridHeight);
    const nx = () => params.gridWidth;
    Object.assign(window, {
      useGrid,
      scale: paramsModule.cellsPer5cm(),
      params,
      maxDiffusion: paramsModule.maxDiffusion,
      makeSim(scene: object) {
        const sim = new Simulator(device);
        sim.load({ name: 'test', ...scene });
        return sim;
      },
      async run(sim: { step(): void }, steps: number) {
        for (let i = 0; i < steps; i++) {
          sim.step();
          if (i % 100 === 99) await device.queue.onSubmittedWorkDone();
        }
      },
      /** Average position of a height field, in cells. */
      centre(h: Float32Array) {
        let x = 0, y = 0, total = 0;
        h.forEach((d, i) => { x += d * (i % nx()); y += d * Math.floor(i / nx()); total += d; });
        return { x: x / total, y: y / total };
      },
      piles,
      /** Smallest and largest value of a field. (Math.min(...field) overflows the stack on big grids.) */
      fieldMin: (f: Float32Array) => f.reduce((a, b) => Math.min(a, b), Infinity),
      fieldMax: (f: Float32Array) => f.reduce((a, b) => Math.max(a, b), -Infinity),
      /**
       * Runs \`fn probe(input: vec4f) -> vec4f\` (WGSL, written by the test) on each input, with the
       * simulation's own shared shader code and parameters available.
       */
      async probe(fn: string, inputs: number[][]) {
        const code = common + plasticity + fn + `
          @group(0) @binding(1) var<storage, read_write> data: array<vec4f>;
          @compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id: vec3u) { _ = P.width; data[id.x] = probe(data[id.x]); }`;
        const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code }) } });
        const uniforms = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(uniforms, 0, packUniforms(1 / 360));
        const data = device.createBuffer({ size: inputs.length * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(data, 0, new Float32Array(inputs.flat()));
        const read = device.createBuffer({ size: inputs.length * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: uniforms } }, { binding: 1, resource: { buffer: data } }] }));
        pass.dispatchWorkgroups(inputs.length);
        pass.end();
        encoder.copyBufferToBuffer(data, 0, read, 0, read.size);
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const out = Array.from(new Float32Array(read.getMappedRange()));
        return inputs.map((_, i) => out.slice(i * 4, i * 4 + 4));
      },
      /** Volume of a height field in cubic metres. */
      volume(h: Float32Array) {
        return h.reduce((a, b) => a + b, 0) * paramsModule.params.cellSize ** 2;
      },
    });
  }, grid);
}

/** Runs `body` as an async function in the page and returns its result. */
export const inPage = <T>(page: Page, body: string) => page.evaluate(`(async () => { ${body} })()`) as Promise<T>;
