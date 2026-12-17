import { maxDiffusion, params } from '../sim/params';

export type Brush = 'water' | 'sand';

type NumberKey = { [K in keyof typeof params]: (typeof params)[K] extends number ? K : never }[keyof typeof params];

/** `log` sliders move by equal factors instead of equal steps; `step` is then unused. */
const sliders: { key: NumberKey; label: string; min: number; max: number; step: number; log?: boolean }[] = [
  { key: 'friction', label: 'Ground friction μ', min: 0, max: 1.5, step: 0.01 },
  { key: 'internalFriction', label: 'Grain friction c_f', min: 0, max: 1, step: 0.01 },
  { key: 'cohesion0', label: 'Cohesion dry c0 Pa', min: 0, max: 10000, step: 50 },
  { key: 'cohesion1', label: 'Cohesion at φ1 c1 Pa', min: 0, max: 10000, step: 50 },
  { key: 'cohesion2', label: 'Cohesion at φ2 c2 Pa', min: 0, max: 10000, step: 50 },
  { key: 'youngsModulus', label: 'Stiffness E Pa', min: 5000, max: 100000, step: 1000 },
  { key: 'exchange', label: 'Water drags sand c_e', min: 100, max: 1e7, step: 0, log: true },
  { key: 'diffusion', label: 'Seepage c_d', min: 0, max: maxDiffusion(), step: 0.0005 },
  { key: 'sandDensity', label: 'Sand density kg/m³', min: 1100, max: 2600, step: 10 },
  { key: 'gravity', label: 'Gravity m/s²', min: 1, max: 20, step: 0.01 },
  { key: 'pourPerStep', label: 'Pour amount m³', min: 0.002, max: 0.1, step: 0.002 },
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
    brush: 'water' as Brush,
    /** Moves every slider to the current parameter values, after a scene changed them. */
    refresh: () => refreshers.forEach((r) => r()),
  };

  const brushes = document.createElement('fieldset');
  brushes.innerHTML = '<legend>Brush</legend>';
  for (const brush of ['water', 'sand'] as const) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'brush', checked: brush === state.brush });
    input.addEventListener('change', () => (state.brush = brush));
    label.append(input, brush === 'water' ? 'Water' : 'Sand');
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

  for (const { key, label, min, max, step, log } of sliders) {
    const row = document.createElement('label');
    const value = document.createElement('output');
    const scale = log
      ? { toValue: (s: number) => min * (max / min) ** (s / 1000), toSlider: (v: number) => (1000 * Math.log(v / min)) / Math.log(max / min) }
      : { toValue: (s: number) => s, toSlider: (v: number) => v };
    const input = Object.assign(document.createElement('input'), {
      type: 'range', name: key,
      min: String(log ? 0 : min), max: String(log ? 1000 : max), step: String(log ? 1 : step),
      value: String(scale.toSlider(params[key])),
    });
    const show = () => (value.textContent = String(Number(params[key].toPrecision(3))));
    input.addEventListener('input', () => {
      params[key] = scale.toValue(Number(input.value));
      show();
      onChange();
    });
    show();
    refreshers.push(() => {
      input.value = String(scale.toSlider(params[key]));
      show();
    });
    row.append(label, value, input);
    element.append(row);
  }
  return state;
}
