import type { Page } from '@playwright/test';

/** Opens the game and puts small simulation helpers on `window`, next to the real GPU. */
export async function setup(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const { Simulator } = await import('/src/sim/simulator.ts');
    const paramsModule = await import('/src/sim/params.ts');
    const device = await initGPU();
    const n = paramsModule.params.grid;
    Object.assign(window, {
      n,
      params: paramsModule.params,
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
        h.forEach((d, i) => { x += d * (i % n); y += d * Math.floor(i / n); total += d; });
        return { x: x / total, y: y / total };
      },
      /** Volume of a height field in cubic metres. */
      volume(h: Float32Array) {
        return h.reduce((a, b) => a + b, 0) * paramsModule.params.cellSize ** 2;
      },
    });
  });
}

/** Runs `body` as an async function in the page and returns its result. */
export const inPage = <T>(page: Page, body: string) => page.evaluate(`(async () => { ${body} })()`) as Promise<T>;
