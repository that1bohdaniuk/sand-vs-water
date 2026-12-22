import { gameplay, maxDiffusion, params } from '../sim/params';

/** What the mouse button does: use the hand's tool, or pour water or sand under it (debug). */
export type Brush = 'tools' | 'water' | 'sand';

type NumberKey<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];
type Slider<T> = { key: NumberKey<T>; label: string; min: number; max: number; step: number; log?: boolean };

/** `log` sliders move by equal factors instead of equal steps; `step` is then unused. */
const sliders: Slider<typeof params>[] = [
  { key: 'friction', label: 'Ground friction μ', min: 0, max: 1.5, step: 0.01 },
  { key: 'internalFriction', label: 'Grain friction c_f', min: 0, max: 1, step: 0.01 },
  { key: 'cohesion0', label: 'Cohesion dry c0 Pa', min: 0, max: 10000, step: 50 },
  { key: 'cohesion1', label: 'Cohesion at φ1 c1 Pa', min: 0, max: 10000, step: 50 },
  { key: 'cohesion2', label: 'Cohesion at φ2 c2 Pa', min: 0, max: 10000, step: 50 },
  { key: 'youngsModulus', label: 'Stiffness E Pa', min: 5000, max: 100000, step: 1000 },
  { key: 'exchange', label: 'Water drags sand c_e', min: 100, max: 1e7, step: 0, log: true },
  { key: 'diffusion', label: 'Seepage c_d', min: 0, max: maxDiffusion(), step: 0.0005 },
  { key: 'infiltration', label: 'Soak rate m/s (sandbox)', min: 1e-6, max: 1e-3, step: 0, log: true },
  { key: 'infiltrationDepth', label: 'Soak doubles at depth m', min: 0.001, max: 0.1, step: 0, log: true },
  { key: 'sandDensity', label: 'Sand density kg/m³', min: 1100, max: 2600, step: 10 },
  { key: 'gravity', label: 'Gravity m/s²', min: 1, max: 20, step: 0.01 },
  { key: 'pourPerStep', label: 'Pour amount m³', min: 0.002, max: 0.1, step: 0.002 },
];

/** Gameplay numbers. The sandbox's layout (bed, wetness, slopes) takes them on Reset; the rest apply at once. */
const gameplaySliders: Slider<typeof gameplay>[] = [
  { key: 'bedDepth', label: 'Sand bed depth m', min: 0.02, max: 0.5, step: 0.01 },
  { key: 'startSaturation', label: 'Starting saturation φ', min: 0, max: 0.45, step: 0.01 },
  { key: 'dropEasy', label: 'Slope drop, easy m', min: 0, max: 1.5, step: 0.01 },
  { key: 'dropNormal', label: 'Slope drop, normal m', min: 0, max: 1.5, step: 0.01 },
  { key: 'dropHard', label: 'Slope drop, hard m', min: 0, max: 1.5, step: 0.01 },
  { key: 'chamberLength', label: 'Sluice chamber length m', min: 0.4, max: 3, step: 0.1 },
  { key: 'gateHeight', label: 'Sluice gate height m', min: 0.1, max: 1, step: 0.05 },
  { key: 'springRate', label: 'Sluice spring L/s', min: 0, max: 50, step: 1 },
  { key: 'gateHoldTime', label: 'Sluice opens after s', min: 0, max: 5, step: 0.1 },
  { key: 'basinLength', label: 'Basin length m', min: 1, max: 8, step: 0.1 },
  { key: 'rimHeight', label: 'Basin rim height m', min: 0.05, max: 0.5, step: 0.01 },
  { key: 'basinFreeboard', label: 'Basin starts below rim m', min: 0, max: 0.3, step: 0.01 },
  { key: 'buildTime', label: 'Build phase s', min: 10, max: 300, step: 5 },
  { key: 'floodTime', label: 'Flood phase s', min: 10, max: 400, step: 5 },
  { key: 'ruinedToWin', label: 'Ruined targets to win', min: 1, max: 3, step: 1 },
  { key: 'waveTime', label: 'Wave length s', min: 5, max: 120, step: 5 },
  { key: 'lullTime', label: 'Lull length s', min: 0, max: 60, step: 5 },
  { key: 'wave1Rate', label: 'Wave 1 L/s', min: 0, max: 100, step: 1 },
  { key: 'wave2Rate', label: 'Wave 2 L/s', min: 0, max: 100, step: 1 },
  { key: 'wave3Rate', label: 'Wave 3 L/s', min: 0, max: 100, step: 1 },
  { key: 'lullRate', label: 'Lull L/s', min: 0, max: 50, step: 1 },
  { key: 'fieldWidth', label: 'Field width m', min: 0.4, max: 5, step: 0.1 },
  { key: 'fieldLength', label: 'Field length m', min: 0.4, max: 5, step: 0.1 },
  { key: 'fieldY', label: 'Field from the top m', min: 5, max: 29, step: 0.5 },
  { key: 'fieldDepth', label: 'Field wet from m', min: 0.005, max: 0.2, step: 0.005 },
  { key: 'fieldShare', label: 'Field wet share to ruin', min: 0.05, max: 1, step: 0.05 },
  { key: 'wellWidth', label: 'Well width m', min: 0.2, max: 1.5, step: 0.1 },
  { key: 'wellY', label: 'Well from the top m', min: 5, max: 29, step: 0.5 },
  { key: 'wellFromSide', label: 'Well from the right m', min: 0.5, max: 4.5, step: 0.1 },
  { key: 'wellLimit', label: 'Well ruined at L', min: 1, max: 200, step: 1 },
  { key: 'houseSize', label: 'House size m', min: 0.2, max: 3, step: 0.1 },
  { key: 'houseY', label: 'House from the top m', min: 5, max: 29, step: 0.5 },
  { key: 'houseDepth', label: 'House ruined above m', min: 0.01, max: 0.3, step: 0.01 },
  { key: 'targetHold', label: 'Under water to ruin s', min: 0.5, max: 20, step: 0.5 },
  { key: 'handMaxSpeed', label: 'Hand top speed m/s', min: 1, max: 10, step: 0.1 },
  { key: 'handAcceleration', label: 'Hand acceleration m/s²', min: 2, max: 40, step: 0.5 },
  { key: 'tapZone', label: 'Tap zone beyond top m', min: 0, max: 3, step: 0.1 },
  { key: 'brushRadius', label: 'Brush radius m', min: 0.1, max: 0.8, step: 0.025 },
  { key: 'brushFalloff', label: 'Brush soft edge from (share)', min: 0, max: 0.95, step: 0.05 },
  { key: 'cameraPanZone', label: 'Camera scroll band (share)', min: 0.05, max: 0.4, step: 0.01 },
  { key: 'cameraPanSpeed', label: 'Camera scroll speed m/s', min: 1, max: 12, step: 0.1 },
  { key: 'cameraDistance', label: 'Camera distance m', min: 3, max: 25, step: 0.5 },
  { key: 'cameraTilt', label: 'Camera tilt degrees', min: 20, max: 85, step: 1 },
  { key: 'armReach', label: 'Arm reach m', min: 0.1, max: 2, step: 0.05 },
  { key: 'flowRampTime', label: 'Flow ramp to full s', min: 0.1, max: 3, step: 0.1 },
  { key: 'dragSpeed', label: 'Drag starts above m/s', min: 0.05, max: 1, step: 0.05 },
  { key: 'strokeSmoothing', label: 'Stroke smoothing m', min: 0, max: 0.5, step: 0.01 },
  { key: 'flickSpeed', label: 'Flick to throw above m/s', min: 1, max: 10, step: 0.5 },
  { key: 'flickWindow', label: 'Flick measured over s', min: 0.03, max: 0.3, step: 0.01 },
  { key: 'sandCarry', label: 'Sand ball L', min: 1, max: 100, step: 1 },
  { key: 'sandRate', label: 'Sand rate at full L/s', min: 1, max: 100, step: 1 },
  { key: 'waterCarry', label: 'Water ball (water team) L', min: 1, max: 150, step: 1 },
  { key: 'sandTeamWater', label: 'Water ball (sand team) L', min: 0.5, max: 30, step: 0.5 },
  { key: 'waterRate', label: 'Water rate at full L/s', min: 1, max: 100, step: 1 },
  { key: 'ridgeWidth', label: 'Ridge width m', min: 0.1, max: 1, step: 0.05 },
  { key: 'bankWidth', label: 'Carve bank width m', min: 0.05, max: 0.4, step: 0.025 },
  { key: 'patRate', label: 'Pat flattening per s', min: 0.5, max: 20, step: 0.5 },
  { key: 'packBonus', label: 'Pack cohesion bonus Pa', min: 0, max: 10000, step: 100 },
  { key: 'packTime', label: 'Pack press time s', min: 0.1, max: 3, step: 0.1 },
  { key: 'clayCohesion', label: 'Clay cohesion Pa', min: 0, max: 20000, step: 100 },
  { key: 'clayExchange', label: 'Water drags clay c_e', min: 1e4, max: 1e7, step: 0, log: true },
  { key: 'clayFriction', label: 'Clay ground friction', min: 0, max: 2, step: 0.05 },
  { key: 'claySeepage', label: 'Clay seepage (share of sand)', min: 0, max: 1, step: 0.05 },
  { key: 'clayPace', label: 'Clay handling (share of sand)', min: 0.05, max: 1, step: 0.05 },
  { key: 'claySize', label: 'Clay patch size m', min: 0.1, max: 2, step: 0.1 },
  { key: 'clayFromSide', label: 'Clay patch from its side m', min: 0, max: 2, step: 0.1 },
  { key: 'clayY1', label: 'Right clay patch from top m', min: 4, max: 29, step: 0.5 },
  { key: 'clayY2', label: 'Left clay patch from top m', min: 4, max: 29, step: 0.5 },
  { key: 'shovelWidth', label: 'Shovel width m', min: 0.2, max: 1, step: 0.05 },
  { key: 'shovelHeight', label: 'Shovel height m', min: 0.1, max: 1, step: 0.05 },
  { key: 'shovelLimit', label: 'Shovel tips above N', min: 50, max: 2000, step: 10 },
  { key: 'shovelTipTime', label: 'Shovel tips after s', min: 0, max: 3, step: 0.1 },
  { key: 'shovelGrab', label: 'Shovel pick-up distance m', min: 0.05, max: 0.5, step: 0.05 },
  { key: 'rackX', label: 'Rack from left m', min: 0.3, max: 4.9, step: 0.1 },
  { key: 'rackY', label: 'Rack from top m', min: 4, max: 29, step: 0.1 },
  { key: 'throwRange', label: 'Throw range m', min: 0.5, max: 8, step: 0.25 },
  { key: 'throwFlight', label: 'Throw flight s', min: 0.1, max: 1.5, step: 0.05 },
  { key: 'ghostSpacing', label: 'Ghost point spacing m', min: 0.05, max: 0.5, step: 0.05 },
  { key: 'soundVolume', label: 'Sound volume', min: 0, max: 1, step: 0.05 },
];

/** Builds the panel: brush choice, a reset button and live sliders for the physics constants. */
type Handlers = {
  /** Another scene was chosen. */
  onScene: (scene: string) => void;
  /** The reset button was pressed. */
  onReset: () => void;
  /** A parameter changed. */
  onChange: () => void;
};

export function createPanel(element: HTMLElement, sceneNames: string[], { onScene, onReset, onChange }: Handlers) {
  const refreshers: (() => void)[] = [];
  const state = {
    brush: 'tools' as Brush,
    /** Moves every slider to the current parameter values, after a scene changed them. */
    refresh: () => refreshers.forEach((r) => r()),
  };

  const brushes = document.createElement('fieldset');
  brushes.innerHTML = '<legend>Button</legend>';
  const brushNames: Record<Brush, string> = { tools: 'Hands', water: 'Pour water', sand: 'Pour sand' };
  for (const brush of ['tools', 'water', 'sand'] as const) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'brush', checked: brush === state.brush });
    input.addEventListener('change', () => (state.brush = brush));
    label.append(input, brushNames[brush]);
    brushes.append(label);
  }
  const sceneRow = document.createElement('label');
  const choose = Object.assign(document.createElement('select'), { name: 'scene' });
  choose.append(...sceneNames.map((name) => new Option(name, name)));
  choose.addEventListener('change', () => onScene(choose.value));
  sceneRow.append('Scene ', choose);
  const reset = Object.assign(document.createElement('button'), { textContent: 'Reset sandbox' });
  reset.addEventListener('click', onReset);
  element.append(brushes, sceneRow, reset);

  const addSlider = <T extends Record<string, unknown>>(target: T, { key, label, min, max, step, log }: Slider<T>, changed: () => void) => {
    const get = () => target[key] as number;
    const row = document.createElement('label');
    const value = document.createElement('output');
    const scale = log
      ? { toValue: (s: number) => min * (max / min) ** (s / 1000), toSlider: (v: number) => (1000 * Math.log(v / min)) / Math.log(max / min) }
      : { toValue: (s: number) => s, toSlider: (v: number) => v };
    const input = Object.assign(document.createElement('input'), {
      type: 'range', name: key,
      min: String(log ? 0 : min), max: String(log ? 1000 : max), step: String(log ? 1 : step),
      value: String(scale.toSlider(get())),
    });
    const show = () => (value.textContent = String(Number(get().toPrecision(3))));
    input.addEventListener('input', () => {
      (target as Record<string, unknown>)[key as string] = scale.toValue(Number(input.value));
      show();
      changed();
    });
    show();
    refreshers.push(() => {
      input.value = String(scale.toSlider(get()));
      show();
    });
    row.append(label, value, input);
    element.append(row);
  };

  for (const slider of sliders) addSlider(params, slider, onChange);
  const heading = Object.assign(document.createElement('div'), { textContent: 'Gameplay (layout applies on Reset)' });
  element.append(heading);
  for (const slider of gameplaySliders) addSlider(gameplay, slider, () => {});
  return state;
}
