import type { Hand } from '../game/hand';
import { gameplay, params } from '../sim/params';
import { toolRadius } from '../sim/tools';
import type { Simulator } from '../sim/simulator';
import { camera, visibleStretch } from './camera';
import code from './surface.wgsl?raw';

/** Most hands drawn (surface.wgsl's View.hands). */
const maxHands = 4;
const viewBytes = 208;

/** Sizes the minimap's canvas to the whole strip and the tap zone, true to scale. */
function sizeMinimap(minimap: HTMLCanvasElement, width: number, height: number) {
  const metresAlong = height * params.cellSize + gameplay.tapZone;
  minimap.height = 900;
  minimap.width = Math.round((minimap.height * width * params.cellSize) / metresAlong);
  minimap.style.aspectRatio = `${minimap.width} / ${minimap.height}`;
  // The page sizes the view so that it and the minimap fit beside each other (index.html).
  minimap.parentElement?.style.setProperty('--map', String(minimap.width / minimap.height));
}

/** Draws the sandbox on `canvas` and, if given, the whole strip from above on `minimap`. */
export function createRenderer(device: GPUDevice, canvas: HTMLCanvasElement, simulator: Simulator, minimap?: HTMLCanvasElement) {
  const context = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });
  const mapContext = minimap?.getContext('webgpu');
  mapContext?.configure({ device, format });
  if (minimap) sizeMinimap(minimap, simulator.width, simulator.height);
  const depth = device.createTexture({
    size: [canvas.width, canvas.height],
    format: 'depth24plus',
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
  }).createView();

  const { width, height } = simulator;
  const indices = new Uint32Array((width - 1) * (height - 1) * 6);
  let k = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x;
      indices.set([i, i + width, i + 1, i + 1, i + width, i + width + 1], k);
      k += 6;
    }
  }
  const indexBuffer = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(indexBuffer, 0, indices);

  const uniforms = device.createBuffer({ size: viewBytes, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  /** The camera has moved and hands come and go, so the view is written every frame. */
  const writeView = (hands: Hand[], selected: number) => {
    const data = new ArrayBuffer(viewBytes);
    new Float32Array(data, 0, 8).set([...camera.eye, camera.sin, camera.cos, camera.tan, camera.near, camera.far]);
    new Uint32Array(data, 32, 2).set([width, height]);
    new Float32Array(data, 40, 2).set([params.cellSize, params.dryDepth]);
    const shown = hands.slice(0, maxHands);
    new Uint32Array(data, 48, 1)[0] = shown.length;
    const { top, bottom, left, right } = visibleStretch();
    new Float32Array(data, 56, 5).set([gameplay.tapZone, top, bottom, left, right]);
    // Team: 0 sand, 1 water, plus 2 for the hand the player controls.
    shown.forEach((h, k) => {
      new Float32Array(data, 80 + 16 * k, 4).set([h.pos.x, h.pos.y, (h.team === 'water' ? 1 : 0) + (k === selected ? 2 : 0), gameplay.armReach]);
      new Float32Array(data, 144 + 16 * k, 4).set([h.tip.x, h.tip.y, toolRadius(h.tool) * params.cellSize, 0]);
    });
    device.queue.writeBuffer(uniforms, 0, data);
  };

  const visible = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: visible, buffer: { type: 'uniform' } },
      { binding: 1, visibility: visible, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: visible, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: visible, buffer: { type: 'read-only-storage' } },
      { binding: 4, visibility: visible, buffer: { type: 'read-only-storage' } },
    ],
  });
  const module = device.createShaderModule({ code });
  // The hand markers draw over everything and leave depth alone; the minimap has no depth at all.
  const pipeline = (name: 'ground' | 'sand' | 'water' | 'marker' | 'map' | 'tap', blend?: GPUBlendState, depth: 'test' | 'over' | 'none' = 'test') => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: `${name}Vertex` },
    fragment: { module, entryPoint: `${name}Fragment`, targets: [{ format, blend }] },
    depthStencil: depth === 'none' ? undefined : depth === 'over'
      ? { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' }
      : { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
  });
  const groundPipeline = pipeline('ground');
  const sandPipeline = pipeline('sand');
  const waterPipeline = pipeline('water', {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  });
  const markerPipeline = pipeline('marker', {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  }, 'over');
  const tapPipeline = pipeline('tap');
  const mapPipeline = pipeline('map', undefined, 'none');
  // The simulator alternates between two buffers per field, so there are two bind groups to choose from.
  const groups = new Map<string, GPUBindGroup>();
  const group = () => {
    const buffers = [uniforms, simulator.fields.H, simulator.current('hs'), simulator.current('hwMixed'), simulator.current('hw')];
    const key = buffers.map((b) => b.label).join();
    if (!groups.has(key)) {
      groups.set(key, device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) }));
    }
    return groups.get(key)!;
  };

  /** Draws a frame; `selected` is the hand the player controls. */
  return (hands: Hand[], selected: number, timestampWrites?: GPURenderPassTimestampWrites) => {
    writeView(hands, selected);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0.11, g: 0.1, b: 0.09, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: { view: depth, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
      timestampWrites,
    });
    pass.setBindGroup(0, group());
    pass.setIndexBuffer(indexBuffer, 'uint32');
    for (const p of [groundPipeline, sandPipeline, waterPipeline]) {
      pass.setPipeline(p);
      pass.drawIndexed(indices.length);
    }
    pass.setPipeline(tapPipeline);
    pass.draw(6);
    pass.setPipeline(markerPipeline);
    // Each hand's fingertip ring, then its reach ring.
    const shown = Math.min(hands.length, maxHands);
    if (shown > 0) pass.draw(6, 2 * shown);
    pass.end();
    if (mapContext) {
      const mapPass = encoder.beginRenderPass({
        colorAttachments: [{ view: mapContext.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      mapPass.setBindGroup(0, group());
      mapPass.setPipeline(mapPipeline);
      mapPass.draw(3);
      mapPass.end();
    }
    device.queue.submit([encoder.finish()]);
  };
}
