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
    scenes['Sandbox normal, stream reaching the far end'] = { ...sandbox('normal'), inlet: { x0: Math.round(2.3 / params.cellSize), y0: 0, x1: Math.round(2.9 / params.cellSize) - 1, y1: Math.round(0.2 / params.cellSize) - 1, rate: 0.05 } };
    // The same, with four hands working every step, each sweeping back and forth: one carves, one
    // draws (the two sand brushes that cover the most cells), one pats, and one water hand pushes.
    const busiest = 'Sandbox normal, stream and four hands working';
    scenes[busiest] = scenes['Sandbox normal, stream reaching the far end'];
    warmup[busiest] = 1800;
    const handsAt = (name, step) => {
      if (name !== busiest) return [];
      const at = (s) => Math.sin(s / 40);
      const stroke = (x, y, s) => ({ from: { x: x(s - 1), y: y(s - 1) }, to: { x: x(s), y: y(s) } });
      const along = (from, to) => { const d = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: (to.x - from.x) / d, y: (to.y - from.y) / d }; };
      const make = (team, kind, x, y, extra = {}) => {
        const { from, to } = stroke(x, y, step);
        return [team, { kind, strength: 1, from, to, dir: along(from, to), ...extra }];
      };
      return [
        make('sand', 'carve', (s) => 2.6 + 1.5 * at(s), () => 8),
        make('sand', 'draw', () => 5.2, (s) => 15 + 2 * at(s)),
        make('sand', 'pat', (s) => 7.8 + at(s), () => 20, { targetHeight: 0.3 }),
        make('water', 'shove', (s) => 5.2 + at(s), () => 26),
      ];
    };
    let handStep = 0;
    const step = (sim, name, timing) => {
      const hands = handsAt(name, handStep++);
      // Full balls, kept full: the carving hand's spoil goes onto its banks, the drawing hand never runs out.
      if (hands.length) [0, 1].forEach((k) => sim.setLoad(k, { sand: 0.03, sandWater: 0, water: 0 }));
      hands.forEach(([team, action], k) => sim.apply(k, team, action));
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
