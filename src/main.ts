import { createOverlay } from './debug/overlay';
import { createPanel } from './debug/panel';
import { PassTimer } from './debug/timing';
import { initGPU, showError } from './gpu/device';
import { stepsFor } from './loop';
import { pick } from './render/camera';
import { createRenderer } from './render/renderer';
import { dam } from './scenes/dam';
import { figure4 } from './scenes/piles';
import { sandbox } from './scenes/sandbox';
import { slope } from './scenes/slope';
import { defaults, gameplay, gameplayDefaults, params } from './sim/params';
import { Simulator, type Scene } from './sim/simulator';

const scenes: Scene[] = [
  sandbox('normal'), sandbox('easy'), sandbox('hard'),
  slope, figure4, dam('low'), dam('medium'), dam('high'),
];

async function main() {
  const device = await initGPU();
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const simulator = new Simulator(device);
  let scene = scenes[0];
  simulator.load(scene);
  const render = createRenderer(device, canvas, simulator);
  const pouringAt = trackPointer(canvas, () => scene);
  const panel = createPanel(document.getElementById('panel')!, scenes.map((s) => s.name), {
    // A new scene starts from the default parameters plus its own.
    onScene: (name) => {
      scene = scenes.find((s) => s.name === name) ?? scene;
      Object.assign(params, defaults);
      Object.assign(gameplay, gameplayDefaults);
      simulator.load(scene);
      panel.refresh();
    },
    // Reset starts the scene over but keeps the sliders as they are.
    onReset: () => simulator.load(scene, { applyParams: false }),
    onChange: () => simulator.wake(),
  });
  const timer = new PassTimer(device);
  const overlay = createOverlay(document.getElementById('overlay')!);
  const goal = trackGoal(simulator);

  let frames = 0;
  let last = performance.now();
  let pending = 0;
  function frame(now: number) {
    pending += Math.max(0, now - last);
    last = now;
    const steps = stepsFor(pending);
    // After a hitch, drop the backlog instead of racing to catch up.
    pending = steps === params.maxStepsPerFrame ? 0 : pending - steps * params.stepMs;
    // Alternate frames time the whole step (accurate) and each pass (for the breakdown).
    const wholeStep = frames++ % 2 === 0;
    for (let i = 0; i < steps; i++) {
      const at = pouringAt();
      if (at && panel.brush === 'sand') simulator.addSand(at[0], at[1], params.pourRadius, params.pourPerStep);
      if (at && panel.brush === 'water') simulator.addWater(at[0], at[1], params.pourRadius, params.pourPerStep);
      simulator.step(wholeStep ? { whole: timer.writes('simulation') } : { perPass: timer.writes });
    }

    render(timer.writes('render'));

    timer.collect();
    overlay(now, () => timer.takeAverages(), timer.supported, scene.drain ? [`past the far end  ${goal().toFixed(1)} L`] : []);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/** The litres past the far end, read from the GPU a few times a second without waiting for it. */
function trackGoal(simulator: Simulator) {
  let liters = 0;
  let reading = false;
  setInterval(() => {
    if (reading) return;
    reading = true;
    simulator.goalLiters.then((l) => (liters = l)).finally(() => (reading = false));
  }, 250);
  return () => liters;
}

/** Returns the sandbox position under the held mouse button, or null. */
function trackPointer(canvas: HTMLCanvasElement, scene: () => Scene) {
  let at: [number, number] | null = null;
  const update = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    const sx = ((event.clientX - box.left) / box.width) * 2 - 1;
    const sy = 1 - ((event.clientY - box.top) / box.height) * 2;
    // Mesh vertices sit at cell centres, half a cell in from the cell's corner.
    const ground = scene().terrain ?? (() => 0);
    at = event.buttons & 1 ? pick(sx, sy, (x, y) => ground(x - 0.5, y - 0.5)) : null;
  };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    update(event);
  });
  canvas.addEventListener('pointermove', update);
  canvas.addEventListener('pointerup', () => (at = null));
  canvas.addEventListener('pointercancel', () => (at = null));
  return () => at;
}

// Any failure while starting shows on screen, not just in the console.
main().catch((error) => {
  console.error(error);
  if (document.getElementById('error')!.hidden) showError(`The game could not start: ${error instanceof Error ? error.message : error}`);
});
