import { createOverlay } from './debug/overlay';
import { createPanel } from './debug/panel';
import { PassTimer } from './debug/timing';
import { initGPU, showError } from './gpu/device';
import { Hand } from './game/hand';
import { stepsFor } from './loop';
import { follow, pointOnPlane } from './render/camera';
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
  const render = createRenderer(device, canvas, simulator, document.getElementById('minimap') as HTMLCanvasElement);
  const pointer = trackPointer(canvas);
  const width = params.gridWidth * params.cellSize;
  const start = { x: width / 2, y: 1.5 };
  const hand = new Hand('sand', start);
  /** Height of the starting surface (ground and sand) under a point in metres, for aiming. */
  const surfaceAt = (x: number, y: number) => {
    const cx = Math.min(params.gridWidth - 1, Math.max(0, Math.floor(x / params.cellSize)));
    const cy = Math.min(params.gridHeight - 1, Math.max(0, Math.floor(y / params.cellSize)));
    return (scene.terrain?.(cx, cy) ?? 0) + (scene.sand?.(cx, cy) ?? 0);
  };
  let target = { ...hand.pos };
  /** A new or reset sandbox starts with the hand still, at the top. */
  const restart = () => {
    hand.pos = { ...start };
    hand.vel = { x: 0, y: 0 };
    target = { ...start };
  };
  const panel = createPanel(document.getElementById('panel')!, scenes.map((s) => s.name), {
    // A new scene starts from the default parameters plus its own.
    onScene: (name) => {
      scene = scenes.find((s) => s.name === name) ?? scene;
      Object.assign(params, defaults);
      Object.assign(gameplay, gameplayDefaults);
      simulator.load(scene);
      restart();
      panel.refresh();
    },
    // Reset starts the scene over but keeps the sliders as they are.
    onReset: () => {
      simulator.load(scene, { applyParams: false });
      restart();
    },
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
    // The hand chases the point under the mouse. The camera follows the hand, so a mouse held
    // ahead of the hand keeps it going; one held over the hand stops it.
    const aim = pointer.at && pointOnPlane(pointer.at[0], pointer.at[1], surfaceAt(hand.pos.x, hand.pos.y));
    if (aim) target = aim;
    for (let i = 0; i < steps; i++) {
      hand.update(target, params.stepMs / 1000);
      // While the button is held, the debug brush pours under the hand.
      const [x, y] = [hand.pos.x / params.cellSize, hand.pos.y / params.cellSize];
      if (pointer.held && y >= 0 && panel.brush === 'sand') simulator.addSand(x, y, params.pourRadius, params.pourPerStep);
      if (pointer.held && y >= 0 && panel.brush === 'water') simulator.addWater(x, y, params.pourRadius, params.pourPerStep);
      simulator.step(wholeStep ? { whole: timer.writes('simulation') } : { perPass: timer.writes });
    }
    // The camera stops short of the ends, so the view stays mostly on the strip.
    const length = params.gridHeight * params.cellSize;
    follow(width / 2, Math.min(length - 1.5, Math.max(1.5, hand.pos.y)), surfaceAt(hand.pos.x, hand.pos.y));

    render([hand], timer.writes('render'));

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

/**
 * Where the mouse is on the canvas (screen coordinates -1..1, y up), or null once it has left,
 * and whether its button is held.
 */
function trackPointer(canvas: HTMLCanvasElement) {
  const state = { at: null as [number, number] | null, held: false };
  const update = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    state.at = [((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2];
    state.held = (event.buttons & 1) !== 0;
  };
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    update(event);
  });
  canvas.addEventListener('pointermove', update);
  canvas.addEventListener('pointerup', () => (state.held = false));
  canvas.addEventListener('pointercancel', () => (state.held = false));
  // Off the canvas the hand heads for the last point aimed at, instead of running on.
  canvas.addEventListener('pointerleave', () => (state.at = null));
  return state;
}

// Any failure while starting shows on screen, not just in the console.
main().catch((error) => {
  console.error(error);
  if (document.getElementById('error')!.hidden) showError(`The game could not start: ${error instanceof Error ? error.message : error}`);
});
