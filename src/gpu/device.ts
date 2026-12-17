/** Replaces the game with a readable message. */
export function showError(message: string): void {
  const box = document.getElementById('error')!;
  box.textContent = message;
  box.hidden = false;
}

const NEEDS_WEBGPU = 'This game needs WebGPU. Try the latest version of Google Chrome.';

export async function initGPU(): Promise<GPUDevice> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    showError(NEEDS_WEBGPU);
    throw new Error(NEEDS_WEBGPU);
  }

  // Timestamp queries let the overlay time each GPU pass. Not every machine has them.
  const requiredFeatures: GPUFeatureName[] = adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
  const device = await adapter.requestDevice({ requiredFeatures });

  device.lost.then((info) => {
    showError(`The GPU connection was lost. Reload the page to continue. ${info.message}`);
  });
  return device;
}
