import { createOverlay } from './debug/overlay';
import { createPanel } from './debug/panel';
import { PassTimer } from './debug/timing';
import { initGPU, showError } from './gpu/device';
import { ballOf, Ghost, soundLevels, type Ball } from './game/feel';
import { Gesture, type Action } from './game/gesture';
import { Hand, type Team } from './game/hand';
import { phaseLine, rules, sluiceLine, targetLine } from './game/hud';
import { PanCamera } from './game/pan';
import { advance, type Player } from './game/play';
import { Round, type Side } from './game/round';
import { Shovels, shovelCount } from './game/shovel';
import { atGate } from './game/sluice';
import { createSound } from './game/sound';
import { ClayUse, summarize, summaryLines, summaryText, type RoundSummary } from './game/summary';
import type { TargetSample } from './game/targets';
import { stepsFor } from './loop';
import { follow, pointOnPlane } from './render/camera';
import { createRenderer, type FlyingBall } from './render/renderer';
import { dam } from './scenes/dam';
import { figure4 } from './scenes/piles';
import { sandbox, type Difficulty } from './scenes/sandbox';
import { slope } from './scenes/slope';
import { defaults, gameplay, gameplayDefaults, params, setQuality, type Quality } from './sim/params';
import { maxHands, Simulator, type Load, type Scene } from './sim/simulator';

/** The chosen simulation quality, remembered in this browser. */
const qualityKey = 'quality';
const quality: Quality = localStorage.getItem(qualityKey) === 'high' ? 'high' : 'standard';
// Before anything below takes the grid's size.
setQuality(quality);

const scenes: Scene[] = [
  sandbox('normal'), sandbox('easy'), sandbox('hard'),
  slope, figure4(), dam('low'), dam('medium'), dam('high'),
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
  const sound = createSound(maxHands);
  const pointer = trackPointer(canvas, sound.start);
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
  /** The shovels on the sandbox; none in the debug scenes. */
  let shovels: Shovels | undefined;
  /** The clay dug this round, for the summary. */
  const clayUse = new ClayUse();
  /** Sand hands start over the middle of the strip, water hands at the tap. */
  const dealHands = (sides: Record<Side, Team>) => {
    players = (['A', 'A', 'B', 'B'] as Side[]).map((side, k) => {
      const team = sides[side];
      const start = { x: k % handsPerSide === 0 ? 1.5 : width - 1.5, y: team === 'sand' ? 8 : -0.5 };
      // Pat flattens toward the sand height under the fingertip when its stroke starts.
      const gesture = new Gesture((at) => simulator.surfaceHeightAt(at));
      return { hand: new Hand(team, start), target: { ...start }, held: false, gesture };
    });
    // Fresh ones for a fresh sandbox. The old ones let go first, in case one was just being planted.
    shovels?.reset();
    shovels = scene.targets && new Shovels(simulator, scene.targets, scene.sluice?.y);
    clayUse.reset();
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
  const showResult = createResultScreen();
  /** Every round finished since the page loaded, for the summary. */
  const summaries: RoundSummary[] = [];

  listenForKeys({
    next: (step) => {
      controlled = (controlled + step + players.length) % players.length;
      lookAt(players[controlled].hand);
    },
    menu: () => (startScreen.hidden = !startScreen.hidden),
    mute: () => sound.toggleMute(),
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
  // Which GPU Chrome picked. On a PC with two, it should be the graphics card, not the processor's.
  const { vendor, architecture, description } = device.adapterInfo;
  const gpu = `GPU  ${description || `${vendor} ${architecture}`}`;
  const timer = new PassTimer(device);
  const overlay = createOverlay(document.getElementById('overlay')!);
  const hud = document.getElementById('hud')!;
  const goal = trackGoal(simulator);
  const onTargets = trackTargets(simulator);
  const hands = trackHands(simulator);
  const onShovels = trackShovels(simulator);
  const allowed = (team: Team) => (round ? round.toolsActive(team) : true);

  /** The last throw stays in the readout a moment, since it lasts a single step. */
  const gestureShown: { lastThrow?: { at: number; action: Action } } = {};
  const ghost = new Ghost();
  /** Each hand's ball as it left the hand, until the readback shows it in the air; and the flights last frame. */
  const thrown: (Ball | undefined)[] = [];
  let flyingLast = new Map<number, FlyingBall>();
  const empty: Load = { sand: 0, sandWater: 0, water: 0 };
  /** When the sluice was last opened, for the pulse on the minimap. */
  let gateOpened = 0;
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
    // The buttons drive the hand's gesture, unless the panel's debug brush is on.
    const loads = hands();
    clayUse.update(loads);
    const carried = loads[controlled] ?? empty;
    players.forEach((p) => {
      const mine = p === player && panel.brush === 'tools';
      p.held = mine && pointer.held;
      p.right = mine && pointer.right;
      p.shift = mine && pointer.shift;
      p.holding = p === player && carried.sand + carried.water > 0;
    });
    const sample = onTargets(frames);
    const pushes = onShovels(shovels);
    // The round's clock runs once a difficulty is chosen.
    const playing = round && startScreen.hidden;
    for (let i = 0; i < steps; i++) {
      view.update(pointer.at, params.stepMs / 1000);
      // While the button is held, the debug brush pours under the fingertip.
      const [x, y] = [hand.tip.x / params.cellSize, hand.tip.y / params.cellSize];
      const pourCells = Math.round(params.pourRadius / params.cellSize);
      if (pointer.held && y >= 0 && panel.brush === 'sand') simulator.addSand(x, y, pourCells, params.pourPerStep);
      if (pointer.held && y >= 0 && panel.brush === 'water') simulator.addWater(x, y, pourCells, params.pourPerStep);
      advance(simulator, players, 1, () => (wholeStep ? { whole: timer.writes('simulation') } : { perPass: timer.writes }), allowed, shovels);
      if (shovels?.update(pushes, params.stepMs / 1000).length) sound.fall();
      if (player.action?.kind === 'throw') gestureShown.lastThrow = { at: now, action: player.action };
      players.forEach((p, k) => { if (p.action?.kind === 'throw') thrown[k] = ballOf(loads[k] ?? empty, p.hand.team); });
      // Before the clock, which may start the next round.
      const working = players.some((p) => scene.sluice && atGate(p.hand.team, p.action, scene.sluice.y));
      if (playing && round!.workGate(working, params.stepMs / 1000)) {
        simulator.openGate();
        sound.gate();
        gateOpened = now;
      }
      if (playing) {
        const before = round!.phase;
        round!.update(params.stepMs / 1000, sample);
        if (round!.phase === 'result' && before !== 'result') {
          summaries.push(summarize(round!, { difficulty, quality, clayLitres: clayUse.litres, shovelsTipped: shovels?.tipped ?? 0 }));
        }
      }
      // The source pours in waves through the flood, and the sluice's spring runs.
      if (round) {
        simulator.setInletRate(round.sourceRate() / 1000);
        simulator.setSpringRate(round.springRate() / 1000);
      }
    }
    follow(view.x, view.y, surfaceAt(view.x, view.y));

    // What the hands show and sound like.
    const balls = players.map((p, k) => ballOf(loads[k] ?? empty, p.hand.team, p.action));
    // A ball just thrown has left the hand, even before the readback shows it in the air.
    players.forEach((p, k) => {
      const air = loads[maxHands + k];
      if (thrown[k] && !(air && air.sand + air.water > 0)) balls[k] = ballOf(empty, p.hand.team);
    });
    const flying = new Map(simulator.flights.map((f) => {
      const air = loads[maxHands + f.hand];
      const ball = air && air.sand + air.water > 0 ? ballOf(air, f.team) : thrown[f.hand] ?? ballOf(empty, f.team);
      return [f.hand, { from: f.from, landing: f.landing, progress: f.progress, ball }];
    }));
    // A ball that was in the air last frame and isn't now has landed.
    for (const [k, f] of flyingLast) {
      if (!flying.has(k)) {
        sound.splash(Math.min(1, f.ball.radius / 0.23), f.ball.sandShare < 0.5);
        thrown[k] = undefined;
      }
    }
    flyingLast = flying;
    const shape = ghost.update(player.action, carried, hand.tip);
    players.forEach((p, k) => sound.play(k, soundLevels(allowed(p.hand.team) ? p.action : undefined, balls[k], p.hand.team)));
    if (shovels) sound.creak(Math.max(...shovels.list.map((s) => (s.state === 'planted' ? Math.abs(shovels!.strain(s.id)) : 0))));
    const full = (sample.chamberDepth ?? 0) / gameplay.gateHeight;
    const gate = scene.sluice && {
      y: scene.sluice.y, base: scene.sluice.top - gameplay.gateHeight, height: gameplay.gateHeight, full: Math.min(1, full),
      progress: round?.sluice.progress ?? 0, open: round?.sluice.state === 'open' ? (now - gateOpened) / 1000 : null,
    };
    render(players.map((p) => p.hand), controlled, timer.writes('render'), {
      balls, ghost: allowed(hand.team) ? shape : null, flights: [...flying.values()], time: now / 1000, targets: scene.targets, damage: round?.targets.states.map((t) => t.damage), shovels, gate,
    });

    timer.collect();
    showResult(round?.phase === 'result' && startScreen.hidden ? summaries : null);
    showHud(hud, round, full, players, controlled, shovels?.heldBy(controlled) ? 'holding a shovel: drag with right to plant it' : describeBall(balls[controlled], carried, hand.team), difficulty);
    // Short lines, so the readout stays clear of the minimap.
    const status = [
      gpu,
      `quality  ${quality}, ${simulator.width} x ${simulator.height}`,
      `${hand.team} hand`,
      describeGesture(player.action, gestureShown, now),
      `holds  sand ${(1000 * carried.sand).toFixed(1)} L  water ${(1000 * carried.water).toFixed(1)} L`,
    ];
    if (scene.drain) status.push(`past the far end  ${goal().toFixed(1)} L`);
    overlay(now, () => timer.takeAverages(), timer.supported, status);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/** The start screen: the rules in brief and a difficulty to start a round with, and the simulation quality. Esc brings it back. */
function createStartScreen(start: (difficulty: Difficulty) => void): HTMLElement {
  const screen = document.getElementById('start')!;
  screen.querySelector('.rules')!.append(...rules().map((line) => Object.assign(document.createElement('div'), { textContent: line })));
  for (const difficulty of ['easy', 'normal', 'hard'] as const) {
    const button = Object.assign(document.createElement('button'), { textContent: toolName(difficulty) });
    button.addEventListener('click', () => start(difficulty));
    screen.querySelector('.difficulties')!.append(button);
  }
  // The grid is fixed when the page starts, so another quality reloads it.
  for (const choice of ['standard', 'high'] as const) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'quality', checked: choice === quality });
    input.addEventListener('change', () => {
      localStorage.setItem(qualityKey, choice);
      location.reload();
    });
    label.append(input, ` ${toolName(choice)}`);
    screen.querySelector('.quality')!.append(label);
  }
  return screen;
}

/**
 * The result screen: how the last round went and a button that copies every round so far, a line of
 * JSON each. Call it every frame with the rounds, or null to hide it.
 */
function createResultScreen() {
  const screen = document.getElementById('result')!;
  let shown = 0;
  return (summaries: RoundSummary[] | null) => {
    screen.hidden = !summaries;
    if (!summaries || summaries.length === shown) return;
    shown = summaries.length;
    const last = summaries[shown - 1];
    const title = Object.assign(document.createElement('h2'), { textContent: `The ${last.winner} team wins round ${last.round}` });
    const rows = summaryText(last).map((line) => Object.assign(document.createElement('div'), { textContent: line }));
    const button = Object.assign(document.createElement('button'), { textContent: 'Copy summary' });
    const lines = summaryLines(summaries);
    button.addEventListener('click', () => {
      navigator.clipboard.writeText(lines).then(() => (button.textContent = 'Copied'), () => {
        // Not allowed to copy: show the text, so it can be copied by hand.
        button.replaceWith(Object.assign(document.createElement('pre'), { textContent: lines }));
      });
    });
    screen.replaceChildren(title, ...rows, button);
  };
}

/** The round at the top of the view: phase and wave, the targets, the sluice (how full its chamber is, 0 to 1), score, and the hand you play and what it holds. */
function showHud(hud: HTMLElement, round: Round | null, chamber: number, players: Player[], controlled: number, holds: string, difficulty: Difficulty) {
  const { hand } = players[controlled];
  const number = players.filter((p, k) => p.hand.team === hand.team && k <= controlled).length;
  const you = `You: ${hand.team} hand ${number} of ${handsPerSide} · ${holds}`;
  const lines: string[] = [];
  if (!round) {
    lines.push('Free play: every hand works, no clock', you);
  } else {
    lines.push(phaseLine(round), targetLine(round), sluiceLine(round, chamber));
    lines.push(`Round ${round.number} (${difficulty}) · side A plays ${round.sides.A}, side B ${round.sides.B} · score A ${round.score.A} : ${round.score.B} B`);
    lines.push(you);
  }
  const text = lines.join('\n');
  if (hud.textContent !== text) hud.textContent = text;
  hud.className = round?.phase ?? 'free';
}

const toolName = (tool: string) => tool[0].toUpperCase() + tool.slice(1);

/** The ball in words: what it holds against what it can hold. */
function describeBall(ball: Ball, load: Load, team: Team): string {
  if (ball.radius <= 0) return 'empty hand';
  const litres = (v: number) => (1000 * v).toFixed(load.sand + load.water < 0.01 ? 1 : 0);
  const full = ball.full ? ' · full' : '';
  if (load.sand > 0) {
    const water = load.water > 0 ? ` + ${litres(load.water)} L water` : '';
    const clay = ball.clay >= 0.005 ? ` (${Math.round(100 * ball.clay)}% clay)` : '';
    return `ball ${litres(load.sand)} of ${gameplay.sandCarry} L sand${clay}${water}${full}`;
  }
  const cap = team === 'water' ? gameplay.waterCarry : gameplay.sandTeamWater;
  return `ball ${litres(load.water)} of ${cap} L water${full}`;
}

/**
 * The gesture in a few words, for the readout: what the buttons do now and how strong, or the last
 * throw for a second after it.
 */
function describeGesture(action: Action | undefined, shown: { lastThrow?: { at: number; action: Action } }, now: number): string {
  const thrown = shown.lastThrow;
  if (thrown && now - thrown.at < 1000) {
    const { dir, strength } = thrown.action;
    const degrees = Math.round((Math.atan2(dir.x, dir.y) * 180) / Math.PI);
    return `gesture: throw ${Math.round(100 * strength)}% at ${degrees}°`;
  }
  if (!action || action.kind === 'idle') return 'gesture: idle';
  const height = action.kind === 'pat' && action.targetHeight !== undefined ? ` to ${action.targetHeight.toFixed(2)} m` : '';
  return `gesture: ${action.kind} ${Math.round(100 * action.strength)}%${height}`;
}

/** Tab takes over the next hand (Shift+Tab the one before), Esc shows or hides the start screen, M mutes. */
function listenForKeys(on: { next: (step: number) => void; menu: () => void; mute: () => void }) {
  window.addEventListener('keydown', (event) => {
    // Keys typed into a text box or a list are theirs. A slider, button or radio in the debug panel
    // keeps the focus after a click, so keys aimed there still play.
    const target = event.target;
    const typing = target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && !['range', 'radio', 'checkbox', 'button'].includes(target.type));
    if (typing) return;
    if (event.key === 'Tab') {
      event.preventDefault();
      on.next(event.shiftKey ? -1 : 1);
    }
    if (event.key === 'Escape') on.menu();
    if (event.key === 'm' || event.key === 'M') on.mute();
  });
}

/**
 * What each hand holds (and each ball in the air), read back from the GPU (128 bytes) each time
 * it is asked, if the last read is done, without waiting for it: the balls grow smoothly.
 */
function trackHands(simulator: Simulator) {
  let loads: Load[] = [];
  let reading = false;
  return () => {
    if (!reading) {
      reading = true;
      simulator.loads.then((l) => (loads = l)).finally(() => (reading = false));
    }
    return loads;
  };
}

/** The loads on the planted shovels (newtons, signed), read back as often as the last answer is in. */
function trackShovels(simulator: Simulator) {
  const none = new Array<number>(shovelCount).fill(0);
  let loads = none;
  let reading = false;
  return (shovels?: Shovels) => {
    if (!shovels?.list.some((s) => s.state === 'planted')) return (loads = none);
    if (!reading) {
      reading = true;
      simulator.shovelLoads().then((l) => (loads = l)).finally(() => (reading = false));
    }
    return loads;
  };
}

/** What is on the targets, measured every 10 frames without waiting for the answer. */
function trackTargets(simulator: Simulator) {
  let sample: TargetSample = { fieldWetShare: 0, wellLiters: 0, houseDepth: 0 };
  let reading = false;
  return (frame: number) => {
    if (!reading && frame % 10 === 0) {
      reading = true;
      simulator.targetSample().then((s) => (sample = s)).finally(() => (reading = false));
    }
    return sample;
  };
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
 * whether its left (`held`) and right buttons are held, and whether Shift is down.
 */
function trackPointer(canvas: HTMLCanvasElement, firstPress: () => void) {
  const state = { at: null as [number, number] | null, held: false, right: false, shift: false };
  const update = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    state.at = [((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2];
    state.held = (event.buttons & 1) !== 0;
    state.right = (event.buttons & 2) !== 0;
    state.shift = event.shiftKey;
  };
  // The right button is a control, not a menu.
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  // Shift counts the moment it is pressed, even with the mouse still.
  window.addEventListener('keydown', (event) => { if (event.key === 'Shift') state.shift = true; });
  window.addEventListener('keyup', (event) => { if (event.key === 'Shift') state.shift = false; });
  window.addEventListener('blur', () => Object.assign(state, { held: false, right: false, shift: false }));
  canvas.addEventListener('pointerdown', (event) => {
    // Browsers start sound only after a press.
    firstPress();
    canvas.setPointerCapture(event.pointerId);
    update(event);
  });
  canvas.addEventListener('pointermove', update);
  canvas.addEventListener('pointerup', update);
  canvas.addEventListener('pointercancel', () => Object.assign(state, { held: false, right: false }));
  // Off the canvas the hand heads for the last point aimed at, instead of running on.
  canvas.addEventListener('pointerleave', () => (state.at = null));
  return state;
}

// Any failure while starting shows on screen, not just in the console.
main().catch((error) => {
  console.error(error);
  if (document.getElementById('error')!.hidden) showError(`The game could not start: ${error instanceof Error ? error.message : error}`);
});
