import { test, expect } from '@playwright/test';

test('every simulation shader compiles without errors or warnings', async ({ page }) => {
  await page.goto('/');
  const messages = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const device = await initGPU();
    const common = (await import('/src/sim/shaders/common.wgsl?raw')).default;
    const names = ['height', 'velocity', 'diffuse', 'split-velocity', 'split-height', 'exchange', 'friction',
      'extrapolate', 'sand-height', 'project-stress', 'internal-force', 'deform', 'activity', 'active-tiles'];
    const found: string[] = [];
    for (const name of names) {
      const code = (await import(`/src/sim/shaders/${name}.wgsl?raw`)).default;
      const plasticity = (await import('/src/sim/shaders/plasticity.wgsl?raw')).default;
      const info = await device.createShaderModule({ code: common + plasticity + code }).getCompilationInfo();
      for (const m of info.messages) found.push(`${name}:${m.lineNum}: ${m.type} ${m.message}`);
    }
    return found;
  });
  expect(messages).toEqual([]);
});
