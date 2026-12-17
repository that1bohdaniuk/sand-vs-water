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

test('every tool shader compiles without errors or warnings', async ({ page }) => {
  await page.goto('/');
  const messages = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const device = await initGPU();
    const load = async (name: string) => (await import(`/src/sim/shaders/${name}.wgsl?raw`)).default as string;
    const prefix = [await load('common'), await load('plasticity'), await load('tool-common')].join('');
    const sandCommon = await load('tool-sand-common');
    const found: string[] = [];
    for (const name of ['tool-carry', 'tool-trench', 'tool-pack', 'tool-velocity', 'tool-water']) {
      const extra = name === 'tool-carry' || name === 'tool-trench' ? sandCommon : '';
      const info = await device.createShaderModule({ code: prefix + extra + (await load(name)) }).getCompilationInfo();
      for (const m of info.messages) found.push(`${name}:${m.lineNum}: ${m.type} ${m.message}`);
    }
    return found;
  });
  expect(messages).toEqual([]);
});
