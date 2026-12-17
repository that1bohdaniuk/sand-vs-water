// Measures simulation time per frame on this machine's GPU, per pass, in real Chrome.
// Run with: npm run perf
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';

const port = 5197;
const server = spawn('npx', ['vite', '--port', String(port), '--strictPort', '--bypass-lock'], { stdio: 'ignore' });
try {
  await new Promise((r) => setTimeout(r, 2000));
  const browser = await chromium.launch({
    channel: 'chrome',
    // Developer features turn off Chrome's rounding of GPU timestamps to 0.1 ms.
    args: ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features'],
  });
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/perf.html`);
  const results = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const { Simulator } = await import('/src/sim/simulator.ts');
    const { PassTimer } = await import('/src/debug/timing.ts');
    const { params } = await import('/src/sim/params.ts');
    const { figure4 } = await import('/src/scenes/piles.ts');
    const { slope, slopeHeight } = await import('/src/scenes/slope.ts');
    const { dam } = await import('/src/scenes/dam.ts');
    const { sandbox } = await import('/src/scenes/sandbox.ts');
    const { defaults } = await import('/src/sim/params.ts');
    const device = await initGPU();

    const scenes = {
      'Figure 4 piles': figure4,
      'Slope, dry': slope,
      'Slope under sand and flowing water': {
        name: 'busy',
        terrain: slopeHeight,
        sand: () => 0.1,
        water: (x, y) => (y < params.gridHeight / 3 ? 0.15 : 0),
      },
    };
    // Steps to run before measuring: the dams are measured while they break.
    const warmup = { 'Dam low, washing out': 120, 'Dam medium, collapsing': 420, 'Dam high, breaking': 1200, 'Sandbox normal, stream reaching the far end': 1800 };
    scenes['Dam low, washing out'] = dam('low');
    scenes['Dam medium, collapsing'] = dam('medium');
    scenes['Dam high, breaking'] = dam('high');
    // Water soaks in slowly here, so a 50 L/s stream from the top runs over the sand to the far end.
    scenes['Sandbox normal, stream reaching the far end'] = { ...sandbox('normal'), inlet: { x0: 46, y0: 0, x1: 57, y1: 3, rate: 0.05 } };
    // The same, with four hands using tools every step, each sweeping back and forth.
    scenes['Sandbox normal, stream and four hands using tools'] = scenes['Sandbox normal, stream reaching the far end'];
    warmup['Sandbox normal, stream and four hands using tools'] = 1800;
    const handsAt = (name, step) => {
      if (!name.includes('four hands')) return [];
      const sweep = Math.sin(step / 40);
      return [
        ['carry', { x: 1.5 + sweep, y: 8 }, { x: Math.cos(step / 40) * 1.5, y: 0 }],
        ['trench', { x: 2.6, y: 15 + 2 * sweep }, { x: 0, y: Math.cos(step / 40) * 3 }],
        ['push', { x: 3.5 + sweep, y: 22 }, { x: 2, y: 1 }],
        ['scoop', { x: 2.6, y: 26 + sweep }, { x: 0, y: 0 }],
      ];
    };
    let toolStep = 0;
    const step = (sim, name, timing) => {
      handsAt(name, toolStep++).forEach(([tool, at, dir], k) => sim.applyTool(k, tool, at, dir, true));
      sim.step(timing);
    };
    const out = {};
    for (const [name, scene] of Object.entries(scenes)) for (const skip of [false, true]) {
      Object.assign(params, defaults, { skipIdleTiles: skip });
      const sim = new Simulator(device);
      sim.load(scene);
      for (let i = 0; i < (warmup[name] ?? 120); i++) {
        step(sim, name);
        if (i % 200 === 199) await device.queue.onSubmittedWorkDone();
      }
      await device.queue.onSubmittedWorkDone();

      // Wall clock: GPU and CPU together, 300 steps back to back.
      const t0 = performance.now();
      for (let i = 0; i < 300; i++) step(sim, name);
      await device.queue.onSubmittedWorkDone();
      const wall = (performance.now() - t0) / 300;

      // Per pass: GPU timestamps, one step per frame for 120 frames.
      const timer = new PassTimer(device);
      for (let i = 0; i < 120; i++) {
        step(sim, name, { perPass: timer.writes });
        timer.collect();
        await device.queue.onSubmittedWorkDone();
        await new Promise((r) => setTimeout(r, 0));
      }
      await new Promise((r) => setTimeout(r, 100));
      const passes = Object.fromEntries([...timer.takeAverages()].sort((a, b) => b[1] - a[1]));
      const tiles = await sim.activeTiles();
      out[`${name}, ${skip ? 'idle tiles skipped' : 'all tiles'}`] = { wall, gpu: Object.values(passes).reduce((a, b) => a + b, 0), activeTiles: tiles, passes };
    }
    return { out, adapter: (await navigator.gpu.requestAdapter())?.info };
  });
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
} finally {
  server.kill();
}
