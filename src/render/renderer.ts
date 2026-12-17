import { params } from '../sim/params';
import type { Simulator } from '../sim/simulator';
import { camera } from './camera';
import code from './surface.wgsl?raw';

export function createRenderer(device: GPUDevice, canvas: HTMLCanvasElement, simulator: Simulator) {
  const context = canvas.getContext('webgpu')!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format });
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

  const uniforms = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const data = new ArrayBuffer(48);
  new Float32Array(data, 0, 8).set([...camera.eye, camera.sin, camera.cos, camera.tan, camera.near, camera.far]);
  new Uint32Array(data, 32, 2).set([width, height]);
  new Float32Array(data, 40, 2).set([params.cellSize, params.dryDepth]);
  device.queue.writeBuffer(uniforms, 0, data);

  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    ],
  });
  const module = device.createShaderModule({ code });
  const pipeline = (name: 'ground' | 'sand' | 'water', blend?: GPUBlendState) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module, entryPoint: `${name}Vertex` },
    fragment: { module, entryPoint: `${name}Fragment`, targets: [{ format, blend }] },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
  });
  const groundPipeline = pipeline('ground');
  const sandPipeline = pipeline('sand');
  const waterPipeline = pipeline('water', {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  });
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

  return (timestampWrites?: GPURenderPassTimestampWrites) => {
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
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
}
