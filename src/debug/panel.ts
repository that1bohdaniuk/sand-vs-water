import { maxDiffusion, params } from '../sim/params';

export type Brush = 'water' | 'sand';

type NumberKey = { [K in keyof typeof params]: (typeof params)[K] extends number ? K : never }[keyof typeof params];

const sliders: { key: NumberKey; label: string; min: number; max: number; step: number }[] = [
  { key: 'friction', label: 'Sand friction μ', min: 0, max: 1.5, step: 0.01 },
  { key: 'exchange', label: 'Water drags sand c_e', min: 0, max: 100000, step: 500 },
  { key: 'diffusion', label: 'Seepage c_d', min: 0, max: maxDiffusion(), step: 0.0005 },
  { key: 'sandDensity', label: 'Sand density kg/m³', min: 1100, max: 2600, step: 10 },
  { key: 'gravity', label: 'Gravity m/s²', min: 1, max: 20, step: 0.01 },
  { key: 'pourPerStep', label: 'Pour amount m³', min: 0.002, max: 0.1, step: 0.002 },
];

/** Builds the panel: brush choice, a reset button and live sliders for the physics constants. */
export function createPanel(element: HTMLElement, onReset: () => void) {
  const state = { brush: 'water' as Brush };

  const brushes = document.createElement('fieldset');
  brushes.innerHTML = '<legend>Brush</legend>';
  for (const brush of ['water', 'sand'] as const) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'brush', checked: brush === state.brush });
    input.addEventListener('change', () => (state.brush = brush));
    label.append(input, brush === 'water' ? 'Water' : 'Sand');
    brushes.append(label);
  }
  const reset = Object.assign(document.createElement('button'), { textContent: 'Reset sandbox' });
  reset.addEventListener('click', onReset);
  element.append(brushes, reset);

  for (const { key, label, min, max, step } of sliders) {
    const row = document.createElement('label');
    const value = document.createElement('output');
    const input = Object.assign(document.createElement('input'), {
      type: 'range', name: key, min: String(min), max: String(max), step: String(step), value: String(params[key]),
    });
    const show = () => (value.textContent = String(Number(params[key].toPrecision(3))));
    input.addEventListener('input', () => {
      params[key] = Number(input.value);
      show();
    });
    show();
    row.append(label, value, input);
    element.append(row);
  }
  return state;
}
