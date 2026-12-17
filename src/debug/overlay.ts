/** Top-left readout: frames per second and GPU time per pass, refreshed twice a second. */
export function createOverlay(element: HTMLElement) {
  let frames = 0;
  let since = performance.now();

  return (now: number, passMs: Partial<Record<string, number>>, timingSupported: boolean) => {
    frames++;
    if (now - since < 500) return;
    const lines = [`fps  ${Math.round((frames * 1000) / (now - since))}`];
    if (!timingSupported) lines.push('GPU pass timing not supported');
    for (const [name, ms] of Object.entries(passMs)) lines.push(`${name}  ${ms!.toFixed(2)} ms`);
    element.textContent = lines.join('\n');
    frames = 0;
    since = now;
  };
}
