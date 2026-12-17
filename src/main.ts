import { createOverlay } from './debug/overlay';
import { createPanel } from './debug/panel';
import { PassTimer } from './debug/timing';
import { initGPU, showError } from './gpu/device';
import { Feedback } from './game/feedback';
import { Hand, teamTools } from './game/hand';
import { PanCamera } from './game/pan';
import { advance, type Player } from './game/play';
import { stepsFor } from './loop';
import { follow, pointOnPlane } from './render/camera';
import { createRenderer } from './render/renderer';
import { dam } from './scenes/dam';
import { figure4 } from './scenes/piles';
import { sandbox } from './scenes/sandbox';
import { slope } from './scenes/slope';
import { defaults, gameplay, gameplayDefaults, params } from './sim/params';
import { Simulator, type Load, type Scene } from './sim/simulator';
import type { ToolReport } from './sim/tools';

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
  const player: Player = { hand: new Hand('sand', start), target: { ...start }, held: false };
  /** Height of the starting surface (ground and sand) under a point in metres, for aiming. */
  const surfaceAt = (x: number, y: number) => {
    const cx = Math.min(params.gridWidth - 1, Math.max(0, Math.floor(x / params.cellSize)));
    const cy = Math.min(params.gridHeight - 1, Math.max(0, Math.floor(y / params.cellSize)));
    return (scene.terrain?.(cx, cy) ?? 0) + (scene.sand?.(cx, cy) ?? 0);
  };
  const view = new PanCamera(3);
  /** A new or reset sandbox starts with the hand still, at the top. */
  const restart = () => {
    player.hand.pos = { ...start };
    player.hand.vel = { x: 0, y: 0 };
    player.hand.refill();
    player.target = { ...start };
    view.y = 3;
  };
  listenForTools(canvas, () => player.hand, (hand) => (player.hand = hand));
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
  const hands = trackHands(simulator);
  const feedback = new Feedback();
  const message = document.getElementById('tool-message')!;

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
    // The hand chases the point under the mouse. The camera holds still until the mouse is at the
    // top or bottom edge of the view, and then scrolls, taking the point under the mouse along.
    const { hand } = player;
    const aim = pointer.at && pointOnPlane(pointer.at[0], pointer.at[1], surfaceAt(hand.pos.x, hand.pos.y));
    if (aim) player.target = aim;
    // The button uses the hand's tool, unless the panel's debug brush is on.
    player.held = pointer.held && panel.brush === 'tools';
    for (let i = 0; i < steps; i++) {
      view.update(pointer.at?.[1] ?? null, params.stepMs / 1000);
      // While the button is held, the debug brush pours under the hand.
      const [x, y] = [hand.pos.x / params.cellSize, hand.pos.y / params.cellSize];
      if (pointer.held && y >= 0 && panel.brush === 'sand') simulator.addSand(x, y, params.pourRadius, params.pourPerStep);
      if (pointer.held && y >= 0 && panel.brush === 'water') simulator.addWater(x, y, params.pourRadius, params.pourPerStep);
      advance(simulator, [player], 1, () => (wholeStep ? { whole: timer.writes('simulation') } : { perPass: timer.writes }));
    }
    follow(width / 2, view.y, surfaceAt(width / 2, view.y));

    render([player.hand], timer.writes('render'));

    timer.collect();
    const carried = hands().loads[0];
    showMessage(message, feedback.update(now, hand, player.held, hands().reports[0], carried));
    // Short lines, so the readout stays clear of the minimap.
    const status = [
      `${toolName(hand.tool)} · ${hand.team} hand`,
      hint(hand),
      `keys 1-${teamTools[hand.team].length}, wheel; T team`,
      `holds  sand ${(1000 * carried.sand).toFixed(1)} L  water ${(1000 * carried.water).toFixed(1)} L`,
    ];
    if (scene.drain) status.push(`past the far end  ${goal().toFixed(1)} L`);
    overlay(now, () => timer.takeAverages(), timer.supported, status);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

const toolName = (tool: string) => tool[0].toUpperCase() + tool.slice(1);

/** What the current tool does, in a few words (short: the readout stays clear of the minimap). */
function hint(hand: Hand): string {
  switch (hand.tool) {
    case 'carry': return 'hold: dig; again: drop';
    case 'shove': return 'hold + move: bulldoze';
    case 'trench': return 'hold + drag: dig channel';
    case 'pack': return 'hold: harden the sand';
    case 'wet': return 'puddle: scoop; sand: wet';
    case 'fill': return 'hold on the blue tap';
    case 'scoop': return 'hold on water: lift it';
    case 'push': return `hold + move: ${hand.pushLeft.toFixed(1)} s left`;
    case 'splash': return 'hold: throw your water';
  }
}

/**
 * Number keys and the mouse wheel choose the hand's tool (only its team's). T swaps the hand to the
 * other team, to try the water tools until the round has hands for both teams.
 */
function listenForTools(canvas: HTMLCanvasElement, hand: () => Hand, swap: (hand: Hand) => void) {
  window.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if (event.key >= '1' && event.key <= '9') hand().selectTool(Number(event.key));
    if (event.key === 't' || event.key === 'T') {
      const old = hand();
      const other = new Hand(old.team === 'sand' ? 'water' : 'sand', old.pos);
      other.vel = { ...old.vel };
      swap(other);
    }
  });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    hand().cycleTool(Math.sign(event.deltaY));
  }, { passive: false });
}

/**
 * What each hand carries and what its tool last did, read from the GPU ten times a second
 * without waiting for it.
 */
function trackHands(simulator: Simulator) {
  let state: { loads: Load[]; reports: ToolReport[] } = { loads: [{ sand: 0, sandWater: 0, water: 0 }], reports: [] };
  let reading = false;
  setInterval(() => {
    if (reading) return;
    reading = true;
    Promise.all([simulator.loads, simulator.reports])
      .then(([loads, reports]) => (state = { loads, reports }))
      .finally(() => (reading = false));
  }, 100);
  return () => state;
}

/** Puts the tool message under the view, and in the console when it changes, for debugging. */
function showMessage(element: HTMLElement, message: { text: string; ok: boolean } | null) {
  const text = message?.text ?? '';
  if (element.textContent === text) return;
  element.textContent = text;
  element.className = message ? (message.ok ? 'ok' : 'wrong') : '';
  if (message) console.info(`[tool] ${message.ok ? 'ok' : 'wrong'}: ${text}`);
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
