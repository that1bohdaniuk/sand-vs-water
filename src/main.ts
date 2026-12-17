import { createOverlay } from './debug/overlay';
import { createPanel } from './debug/panel';
import { PassTimer } from './debug/timing';
import { initGPU, showError } from './gpu/device';
import { Feedback } from './game/feedback';
import { Hand, teamTools, type Team } from './game/hand';
import { PanCamera } from './game/pan';
import { advance, type Player } from './game/play';
import { Round, type Side } from './game/round';
import { stepsFor } from './loop';
import { follow, pointOnPlane } from './render/camera';
import { createRenderer } from './render/renderer';
import { dam } from './scenes/dam';
import { figure4 } from './scenes/piles';
import { sandbox, type Difficulty } from './scenes/sandbox';
import { slope } from './scenes/slope';
import { defaults, gameplay, gameplayDefaults, params } from './sim/params';
import { Simulator, type Load, type Scene } from './sim/simulator';
import type { ToolReport } from './sim/tools';

const scenes: Scene[] = [
  sandbox('normal'), sandbox('easy'), sandbox('hard'),
  slope, figure4, dam('low'), dam('medium'), dam('high'),
];

/** Hands 0 and 1 play for side A, 2 and 3 for side B (see Round). */
const handsPerSide = 2;

async function main() {
  const device = await initGPU();
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const simulator = new Simulator(device);
  let scene = scenes[0];
  simulator.load(scene);
  const render = createRenderer(device, canvas, simulator, document.getElementById('minimap') as HTMLCanvasElement);
  const pointer = trackPointer(canvas);
  const width = params.gridWidth * params.cellSize;
  /** Height of the starting surface (ground and sand) under a point in metres, for aiming. */
  const surfaceAt = (x: number, y: number) => {
    const cx = Math.min(params.gridWidth - 1, Math.max(0, Math.floor(x / params.cellSize)));
    const cy = Math.min(params.gridHeight - 1, Math.max(0, Math.floor(y / params.cellSize)));
    return (scene.terrain?.(cx, cy) ?? 0) + (scene.sand?.(cx, cy) ?? 0);
  };
  const view = new PanCamera(width / 2, 3);

  /** The round on the sandbox; null in the debug scenes, where every tool always works. */
  let round: Round | null = null;
  let difficulty: Difficulty = 'normal';
  let players: Player[] = [];
  /** The hand the mouse and keys control (Tab moves to the next). */
  let controlled = 0;
  /** Sand hands start over the middle of the strip, water hands at the tap. */
  const dealHands = (sides: Record<Side, Team>) => {
    players = (['A', 'A', 'B', 'B'] as Side[]).map((side, k) => {
      const team = sides[side];
      const start = { x: k % handsPerSide === 0 ? 1.5 : width - 1.5, y: team === 'sand' ? 8 : -0.5 };
      return { hand: new Hand(team, start), target: { ...start }, held: false };
    });
    lookAt(players[controlled].hand);
  };
  /** The camera jumps to a hand (when taking it over, or at the start of a round). */
  const lookAt = (hand: Hand) => {
    view.x = hand.pos.x;
    view.y = hand.pos.y + 2;
    view.update([0, 0], 0);
  };
  dealHands({ A: 'sand', B: 'water' });

  /** Starts a round on a fresh sandbox; the next rounds follow on their own, teams swapping. */
  const startRound = (choice: Difficulty) => {
    difficulty = choice;
    scene = sandbox(choice);
    Object.assign(params, defaults);
    Object.assign(gameplay, gameplayDefaults);
    simulator.load(scene);
    panel.refresh();
    round = new Round((r) => {
      simulator.load(scene, { applyParams: false });
      dealHands(r.sides);
    });
    dealHands(round.sides);
    startScreen.hidden = true;
  };
  const startScreen = createStartScreen(startRound);

  listenForKeys(canvas, {
    hand: () => players[controlled].hand,
    next: (step) => {
      controlled = (controlled + step + players.length) % players.length;
      lookAt(players[controlled].hand);
    },
    menu: () => (startScreen.hidden = !startScreen.hidden),
  });
  const panel = createPanel(document.getElementById('panel')!, scenes.map((s) => s.name), {
    // A new scene starts from the default parameters plus its own. A sandbox starts a round.
    onScene: (name) => {
      const chosen = scenes.find((s) => s.name === name) ?? scene;
      const sandboxChoice = (['easy', 'normal', 'hard'] as const).find((d) => chosen.name === sandbox(d).name);
      if (sandboxChoice) {
        startRound(sandboxChoice);
        return;
      }
      scene = chosen;
      round = null;
      Object.assign(params, defaults);
      Object.assign(gameplay, gameplayDefaults);
      simulator.load(scene);
      dealHands({ A: 'sand', B: 'water' });
      panel.refresh();
    },
    // Reset starts the scene (and a sandbox's round) over but keeps the sliders as they are.
    onReset: () => {
      simulator.load(scene, { applyParams: false });
      if (round) round = new Round((r) => {
        simulator.load(scene, { applyParams: false });
        dealHands(r.sides);
      });
      dealHands(round?.sides ?? { A: 'sand', B: 'water' });
    },
    onChange: () => simulator.wake(),
  });
  const timer = new PassTimer(device);
  const overlay = createOverlay(document.getElementById('overlay')!);
  const hud = document.getElementById('hud')!;
  const goal = trackGoal(simulator);
  const hands = trackHands(simulator);
  const feedback = new Feedback();
  const message = document.getElementById('tool-message')!;
  const allowed = (team: Team) => (round ? round.toolsActive(team) : true);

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
    // The controlled hand chases the point under the mouse; the others stay where they were sent.
    // The camera holds still until the mouse is at the top or bottom edge of the view, and then
    // scrolls, taking the point under the mouse along.
    const player = players[controlled];
    const { hand } = player;
    const aim = pointer.at && pointOnPlane(pointer.at[0], pointer.at[1], surfaceAt(hand.pos.x, hand.pos.y));
    if (aim) player.target = aim;
    // The button uses the hand's tool, unless the panel's debug brush is on.
    players.forEach((p) => (p.held = p === player && pointer.held && panel.brush === 'tools'));
    // The round's clock runs once a difficulty is chosen.
    const playing = round && startScreen.hidden;
    for (let i = 0; i < steps; i++) {
      view.update(pointer.at, params.stepMs / 1000);
      // While the button is held, the debug brush pours under the hand.
      const [x, y] = [hand.pos.x / params.cellSize, hand.pos.y / params.cellSize];
      if (pointer.held && y >= 0 && panel.brush === 'sand') simulator.addSand(x, y, params.pourRadius, params.pourPerStep);
      if (pointer.held && y >= 0 && panel.brush === 'water') simulator.addWater(x, y, params.pourRadius, params.pourPerStep);
      advance(simulator, players, 1, () => (wholeStep ? { whole: timer.writes('simulation') } : { perPass: timer.writes }), allowed);
      if (playing) round!.update(params.stepMs / 1000, goal());
    }
    follow(view.x, view.y, surfaceAt(view.x, view.y));

    render(players.map((p) => p.hand), controlled, timer.writes('render'));

    timer.collect();
    const carried = hands().loads[controlled] ?? { sand: 0, sandWater: 0, water: 0 };
    showMessage(message, feedback.update(now, hand, player.held, hands().reports[controlled], carried, allowed(hand.team)));
    showHud(hud, round, playing ? goal() : 0, players, controlled, carried, difficulty);
    // Short lines, so the readout stays clear of the minimap.
    const status = [
      `${toolName(hand.tool)} · ${hand.team} hand`,
      hint(hand),
      `keys 1-${teamTools[hand.team].length}, wheel; Tab hand`,
      `holds  sand ${(1000 * carried.sand).toFixed(1)} L  water ${(1000 * carried.water).toFixed(1)} L`,
    ];
    if (scene.drain) status.push(`past the far end  ${goal().toFixed(1)} L`);
    overlay(now, () => timer.takeAverages(), timer.supported, status);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/** The start screen: the rules in brief and a difficulty to start a round with. Esc brings it back. */
function createStartScreen(start: (difficulty: Difficulty) => void): HTMLElement {
  const screen = document.getElementById('start')!;
  for (const difficulty of ['easy', 'normal', 'hard'] as const) {
    const button = Object.assign(document.createElement('button'), { textContent: toolName(difficulty) });
    button.addEventListener('click', () => start(difficulty));
    screen.querySelector('.difficulties')!.append(button);
  }
  return screen;
}

/** The round at the top of the view: phase and time, litres through, score, and the hand you play. */
function showHud(hud: HTMLElement, round: Round | null, litres: number, players: Player[], controlled: number, carried: Load, difficulty: Difficulty) {
  const { hand } = players[controlled];
  const number = players.filter((p, k) => p.hand.team === hand.team && k <= controlled).length;
  const you = `You: ${hand.team} hand ${number} of ${handsPerSide} · ${toolName(hand.tool)} · holds ${(1000 * carried.sand).toFixed(1)} L sand, ${(1000 * carried.water).toFixed(1)} L water`;
  const lines: string[] = [];
  if (!round) {
    lines.push('Free play: every tool works, no clock', you);
  } else {
    const seconds = Math.ceil(Math.max(0, round.timeLeft));
    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const headline = round.phase === 'build' ? `BUILD ${time} · the sand team builds, the water team waits`
      : round.phase === 'flood' ? `FLOOD ${time} · ${litres.toFixed(1)} of ${gameplay.winLiters} L past the far end`
      : `${round.winner === 'water' ? 'WATER' : 'SAND'} TEAM WINS · next round in ${time}, teams swap`;
    lines.push(headline);
    lines.push(`Round ${round.number} (${difficulty}) · side A plays ${round.sides.A}, side B ${round.sides.B} · score A ${round.score.A} : ${round.score.B} B`);
    lines.push(you);
  }
  const text = lines.join('\n');
  if (hud.textContent !== text) hud.textContent = text;
  hud.className = round?.phase ?? 'free';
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
 * Number keys and the mouse wheel choose the hand's tool (only its team's), Tab takes over the next
 * hand (Shift+Tab the one before), Esc shows or hides the start screen.
 */
function listenForKeys(canvas: HTMLCanvasElement, on: { hand: () => Hand; next: (step: number) => void; menu: () => void }) {
  const hand = on.hand;
  window.addEventListener('keydown', (event) => {
    // Keys typed into a text box or a list are theirs. A slider, button or radio in the debug panel
    // keeps the focus after a click, so keys aimed there still play.
    const target = event.target;
    const typing = target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && !['range', 'radio', 'checkbox', 'button'].includes(target.type));
    if (typing) return;
    if (event.key >= '1' && event.key <= '9') hand().selectTool(Number(event.key));
    if (event.key === 'Tab') {
      event.preventDefault();
      on.next(event.shiftKey ? -1 : 1);
    }
    if (event.key === 'Escape') on.menu();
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

/** The litres past the far end, read from the GPU ten times a second without waiting for it. */
function trackGoal(simulator: Simulator) {
  let liters = 0;
  let reading = false;
  setInterval(() => {
    if (reading) return;
    reading = true;
    simulator.goalLiters.then((l) => (liters = l)).finally(() => (reading = false));
  }, 100);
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
