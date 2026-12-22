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

test('the brush and target shaders compile without errors or warnings', async ({ page }) => {
  await page.goto('/');
  const messages = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const device = await initGPU();
    const load = async (name: string) => (await import(`/src/sim/shaders/${name}.wgsl?raw`)).default as string;
    const found: string[] = [];
    for (const name of ['brush', 'targets']) {
      const code = (await load('common')) + (await load('plasticity')) + (await load(name));
      const info = await device.createShaderModule({ code }).getCompilationInfo();
      for (const m of info.messages) found.push(`${name}:${m.lineNum}: ${m.type} ${m.message}`);
    }
    return found;
  });
  expect(messages).toEqual([]);
});

test('the render shader compiles without errors or warnings, and its pipelines build', async ({ page }) => {
  await page.goto('/');
  const messages = await page.evaluate(async () => {
    const { initGPU } = await import('/src/gpu/device.ts');
    const device = await initGPU();
    const code = (await import('/src/render/surface.wgsl?raw')).default as string;
    const module = device.createShaderModule({ code });
    const info = await module.getCompilationInfo();
    const out = info.messages.map((m) => `surface:${m.lineNum}: ${m.type} ${m.message}`);
    device.pushErrorScope('validation');
    for (const name of ['ground', 'sand', 'water', 'marker', 'tap', 'ball', 'map']) {
      device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: `${name}Vertex` },
        fragment: { module, entryPoint: `${name}Fragment`, targets: [{ format: 'bgra8unorm' }] },
      });
    }
    const error = await device.popErrorScope();
    if (error) out.push(error.message);
    return out;
  });
  expect(messages).toEqual([]);
});
