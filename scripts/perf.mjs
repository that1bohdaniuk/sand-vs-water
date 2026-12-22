// Measures simulation time per frame on this machine's GPU, per pass, in real Chrome, at both
// qualities, and says which GPU Chrome used. Prints tables ready for docs/perf.md.
// Run with: npm run perf (npm.cmd run perf in PowerShell). Takes a few minutes.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The simulation's share of a frame (design spec), ms. */
const budget = 8;
const port = 5197;
const url = `http://localhost:${port}/perf.html`;
// Vite's own script instead of npx, which Node can't start without a shell on Windows.
const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const server = spawn(process.execPath, [vite, '--port', String(port), '--strictPort', '--bypass-lock'], { stdio: 'ignore' });

async function serverReady() {
  for (let k = 0; k < 60; k++) {
    if (server.exitCode !== null) break;
    try {
      if ((await fetch(url)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the dev server did not start on port ${port}`);
}

/** Chrome on a blank page of the dev server. Developer features turn off its 0.1 ms rounding of GPU timestamps and name the GPU. */
async function openChrome(extra = []) {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features', ...extra],
  });
  const page = await browser.newPage();
  await page.goto(url);
  return { browser, page };
}

const gpuName = (page) => page.evaluate(async () => {
  const info = (await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }))?.info;
  return info ? `${info.description || 'unnamed'} (${info.vendor} ${info.architecture})` : 'no WebGPU adapter';
});

/** Runs in the page: measures every scene at one quality. */
async function measure(quality) {
  const { initGPU } = await import('/src/gpu/device.ts');
  const { Simulator } = await import('/src/sim/simulator.ts');
  const { PassTimer } = await import('/src/debug/timing.ts');
  const { cellsPer5cm, defaults, params, setQuality, strip } = await import('/src/sim/params.ts');
  const { figure4 } = await import('/src/scenes/piles.ts');
  const { slope, slopeHeight } = await import('/src/scenes/slope.ts');
  const { dam } = await import('/src/scenes/dam.ts');
  const { sandbox } = await import('/src/scenes/sandbox.ts');
  setQuality(quality);
  const device = await initGPU();

  const scenes = {
    'Figure 4 piles': figure4(),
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
  // It is 0.6 m wide, in the middle.
  const s = cellsPer5cm();
  const middle = params.gridWidth / 2;
  scenes['Sandbox normal, stream reaching the far end'] = { ...sandbox('normal', { sluice: false }), inlet: { x0: middle - 6 * s, y0: 0, x1: middle + 6 * s - 1, y1: 4 * s - 1, rate: 0.05 } };
  // The same, with four hands working every step, each sweeping back and forth: one carves, one
  // draws (the two sand brushes that cover the most cells), one pats, and one water hand pushes.
  const busiest = 'Sandbox normal, stream and four hands working';
  scenes[busiest] = scenes['Sandbox normal, stream reaching the far end'];
  warmup[busiest] = 1800;
  // And with four shovels planted in the stream, their loads read as often as the game does.
  const shovelled = 'Sandbox normal, stream, four hands and four shovels';
  scenes[shovelled] = scenes[busiest];
  warmup[shovelled] = 1800;
  // The game's own sandbox with a full chamber, measured from half a second after its gate opens.
  const sluiced = 'Sandbox normal, sluice just opened';
  const { sluice, ...game } = sandbox('normal');
  scenes[sluiced] = { ...game, sluice, inlet: { ...game.inlet, rate: 0.05 }, water: (x, y) => (y * params.cellSize < sluice.y ? 0.3 : game.water(x, y)) };
  warmup[sluiced] = 30;
  const handsAt = (name, step) => {
    if (name !== busiest && name !== shovelled) return [];
    const at = (s) => Math.sin(s / 40);
    const stroke = (x, y, s) => ({ from: { x: x(s - 1), y: y(s - 1) }, to: { x: x(s), y: y(s) } });
    const along = (from, to) => { const d = Math.hypot(to.x - from.x, to.y - from.y) || 1; return { x: (to.x - from.x) / d, y: (to.y - from.y) / d }; };
    const make = (team, kind, x, y, extra = {}) => {
      const { from, to } = stroke(x, y, step);
      return [team, { kind, strength: 1, from, to, dir: along(from, to), ...extra }];
    };
    return [
      make('sand', 'carve', (s) => 0.5 * strip.width + 1.5 * at(s), () => 8),
      make('sand', 'draw', () => 0.5 * strip.width, (s) => 15 + 2 * at(s)),
      make('sand', 'pat', (s) => 0.75 * strip.width + at(s), () => 20, { targetHeight: 0.3 }),
      make('water', 'shove', (s) => 0.5 * strip.width + at(s), () => 26),
    ];
  };
  let handStep = 0;
  const step = (sim, name, timing) => {
    const hands = handsAt(name, handStep++);
    // Full balls, kept full: the carving hand's spoil goes onto its banks, the drawing hand never runs out.
    if (hands.length) [0, 1].forEach((k) => sim.setLoad(k, { sand: 0.03, sandWater: 0, water: 0 }));
    hands.forEach(([team, action], k) => sim.apply(k, team, action));
    sim.step(timing);
    if (name === shovelled) void sim.shovelLoads();
  };
  const out = {};
  for (const [name, scene] of Object.entries(scenes)) for (const skip of [false, true]) {
    Object.assign(params, defaults, { skipIdleTiles: skip });
    const sim = new Simulator(device);
    sim.load(scene);
    if (name === sluiced) sim.openGate();
    if (name === shovelled) {
      [6, 11, 17, 23].forEach((y, id) => sim.setBarrier(id, { x: 0.5 * strip.width - 0.25, y: y - 0.1 }, { x: 0.5 * strip.width + 0.25, y: y + 0.1 }, 0.8));
    }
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
  return { out, grid: `${params.gridWidth} x ${params.gridHeight}`, substeps: params.waterSubsteps };
}

const ms = (v) => v.toFixed(2);

/** One quality's results as docs/perf.md writes them. */
function report(quality, { out, grid, substeps }) {
  const rows = Object.entries(out);
  const slowest = rows.reduce((a, b) => (Math.max(b[1].wall, b[1].gpu) > Math.max(a[1].wall, a[1].gpu) ? b : a));
  const worst = Math.max(slowest[1].wall, slowest[1].gpu);
  console.log(`\n### ${quality}: ${grid} cells, ${substeps} water substeps\n`);
  console.log('| Scene | Tiles simulated | Wall ms/step | GPU ms/step |\n| --- | --- | --- | --- |');
  for (const [name, r] of rows) console.log(`| ${name} | ${r.activeTiles} | ${ms(r.wall)} | ${ms(r.gpu)} |`);
  console.log(`\nPer pass, slowest scene (${slowest[0]}): ${Object.entries(slowest[1].passes).map(([n, t]) => `${n} ${ms(t)}`).join(', ')}.`);
  console.log(`\n${quality}: slowest scene ${ms(worst)} ms per step, budget ${budget} ms: ${worst <= budget ? 'FITS' : 'DOES NOT FIT'}`);
}

try {
  await serverReady();
  // What Chrome picks on its own is what the game gets in an everyday Chrome window.
  const everyday = await openChrome();
  console.log(`GPU Chrome picks on its own: ${await gpuName(everyday.page)}`);
  await everyday.browser.close();
  const { browser, page } = await openChrome(['--force-high-performance-gpu']);
  console.log(`GPU measured: ${await gpuName(page)}`);
  console.log(`Chrome ${browser.version()}, ${process.platform}`);
  for (const quality of ['standard', 'high']) {
    await page.goto(url);
    console.error(`measuring ${quality}...`);
    report(quality, await page.evaluate(measure, quality));
  }
  await browser.close();
} finally {
  server.kill();
}
