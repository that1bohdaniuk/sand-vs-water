/**
 * Top-left readout, twice a second: frames per second, GPU time for rendering and for the whole
 * simulation, then the simulation's passes. Chrome rounds pass timestamps to 0.1 ms, so the
 * per-pass list is approximate; `npm run perf` measures it exactly.
 */
export function createOverlay(element: HTMLElement) {
  let frames = 0;
  let since = performance.now();

  /** `status` lines come first, under the fps. */
  return (now: number, timing: () => Map<string, number>, timingSupported: boolean, status: string[] = []) => {
    frames++;
    if (now - since < 500) return;
    const lines = [`fps  ${Math.round((frames * 1000) / (now - since))}`, ...status];
    if (!timingSupported) {
      lines.push('GPU pass timing not supported');
    } else {
      const ms = timing();
      const take = (name: string) => {
        const t = ms.get(name) ?? 0;
        ms.delete(name);
        return t;
      };
      lines.push(`render  ${take('render').toFixed(2)} ms`, `simulation  ${take('simulation').toFixed(2)} ms`, 'per pass (approx.):');
      for (const [name, t] of [...ms].sort((a, b) => b[1] - a[1])) lines.push(`  ${name}  ${t.toFixed(2)}`);
    }
    element.textContent = lines.join('\n');
    frames = 0;
    since = now;
  };
}
