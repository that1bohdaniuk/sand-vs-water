/** Top-left readout: frames per second, GPU time per frame and per simulation pass, twice a second. */
export function createOverlay(element: HTMLElement) {
  let frames = 0;
  let since = performance.now();

  return (now: number, timing: () => Map<string, number>, timingSupported: boolean) => {
    frames++;
    if (now - since < 500) return;
    const lines = [`fps  ${Math.round((frames * 1000) / (now - since))}`];
    if (!timingSupported) {
      lines.push('GPU pass timing not supported');
    } else {
      const ms = timing();
      const render = ms.get('render') ?? 0;
      ms.delete('render');
      const simulation = [...ms.values()].reduce((a, b) => a + b, 0);
      lines.push(`render  ${render.toFixed(2)} ms`, `simulation  ${simulation.toFixed(2)} ms`);
      for (const [name, t] of [...ms].sort((a, b) => b[1] - a[1])) lines.push(`  ${name}  ${t.toFixed(2)}`);
    }
    element.textContent = lines.join('\n');
    frames = 0;
    since = now;
  };
}
