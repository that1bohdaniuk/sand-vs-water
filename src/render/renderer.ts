import { ghostSegments, type Ball, type GhostShape } from '../game/feel';
import type { Hand, Vec2 } from '../game/hand';
import { shovelCount, type Shovels } from '../game/shovel';
import type { TargetLayout } from '../game/targets';
import { gameplay, params } from '../sim/params';
import type { Simulator } from '../sim/simulator';
import { camera, visibleStretch } from './camera';
import code from './surface.wgsl?raw';

/** Most hands drawn (surface.wgsl's View.hands). */
const maxHands = 4;
const viewBytes = 912;
/** The sluice is three boxes: the gate and a post at each end (surface.wgsl's gateVertex). */
const gateVertices = 108;
/** A shovel is two boxes of 36 vertices, its blade and its handle (surface.wgsl's shovelVertex). */
const shovelVertices = 72;
/** Hands' balls, the grains each trickles while pouring, then balls in flight (surface.wgsl's ballVertex). */
const ballInstances = maxHands + maxHands * 12 + maxHands;

/** A thrown ball on its way: from and to (metres), how far along (0 to 1), and how it looks. */
export type FlyingBall = { from: Vec2; landing: Vec2; progress: number; ball: Ball };

/**
 * What the hands show besides their rings: each hand's ball, the ghost ridge, balls in flight,
 * the time (seconds) for the trickle, the shovels, the sluice's gate, and the targets with their damage (field, well, house; 1 is
 * ruined).
 */
export type Feel = { balls: Ball[]; ghost: GhostShape | null; flights: FlyingBall[]; time: number; targets?: TargetLayout; damage?: number[]; shovels?: Shovels; gate?: Gate };

/**
 * The sluice's gate: where it stands (metres from the top), the bed's elevation there and how high it
 * stands above it, how full the chamber is and how far a hand has worked it (0 to 1), and the seconds
 * since it opened, or null while it is closed.
 */
export type Gate = { y: number; base: number; height: number; full: number; progress: number; open: number | null };

/** How high a thrown ball's arc rises above the ground at its middle, metres. */
export const arcHeight = (distance: number) => 0.2 + 0.25 * distance;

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
  const writeView = (hands: Hand[], selected: number, feel: Feel) => {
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
      new Float32Array(data, 144 + 16 * k, 4).set([h.tip.x, h.tip.y, gameplay.brushRadius, feel.balls[k]?.clay ?? 0]);
      const b = feel.balls[k];
      if (b) new Float32Array(data, 208 + 16 * k, 4).set([b.radius, b.sandShare, b.wetness, b.pouring + (b.full ? 2 : 0)]);
    });
    const ghost = feel.ghost?.segments.slice(-ghostSegments) ?? [];
    const flights = feel.flights.slice(0, maxHands);
    new Float32Array(data, 272, 4).set([feel.time, ghost.length, feel.ghost?.halfWidth ?? 1, flights.length]);
    ghost.forEach(([a, b], k) => new Float32Array(data, 288 + 16 * k, 4).set([a.x, a.y, b.x, b.y]));
    new Float32Array(data, 544, 1)[0] = feel.ghost?.water ? 1 : 0;
    flights.forEach((f, k) => {
      const t = Math.min(1, Math.max(0, f.progress));
      const distance = Math.hypot(f.landing.x - f.from.x, f.landing.y - f.from.y);
      new Float32Array(data, 560 + 16 * k, 4).set([
        f.from.x + (f.landing.x - f.from.x) * t, f.from.y + (f.landing.y - f.from.y) * t,
        4 * arcHeight(distance) * t * (1 - t), f.ball.radius,
      ]);
      new Float32Array(data, 624 + 16 * k, 3).set([f.ball.sandShare, f.ball.wetness, f.ball.clay]);
    });
    if (feel.targets) {
      const { field, well, house } = feel.targets;
      const [fieldDamage, wellDamage, houseDamage] = feel.damage ?? [0, 0, 0];
      new Float32Array(data, 688, 16).set([
        field.x0, field.y0, field.x1, field.y1, house.x0, house.y0, house.x1, house.y1,
        well.x, well.y, well.radius, 0, fieldDamage, wellDamage, houseDamage, 0,
      ]);
    }
    for (let k = 0; k < shovelCount; k++) {
      const s = feel.shovels?.list[k];
      new Float32Array(data, 752 + 16 * k, 4).set(s ? [s.pos.x, s.pos.y, s.angle, ['rack', 'held', 'planted', 'fallen'].indexOf(s.state)] : [0, 0, 0, -1]);
      if (s) new Float32Array(data, 816 + 16 * k, 4).set([feel.shovels!.base(k), feel.shovels!.strain(k), gameplay.shovelWidth / 2, gameplay.shovelHeight]);
    }
    if (feel.gate) {
      const { y, base, height, full, progress, open } = feel.gate;
      new Float32Array(data, 880, 8).set([y, base, height, full, progress, open ?? -1, 1, 0]);
    }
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
      { binding: 5, visibility: visible, buffer: { type: 'read-only-storage' } },
    ],
  });
  const module = device.createShaderModule({ code });
  // The hand markers draw over everything and leave depth alone; the minimap has no depth at all.
  const pipeline = (name: 'ground' | 'sand' | 'water' | 'marker' | 'map' | 'tap' | 'ball' | 'shovel' | 'gate', blend?: GPUBlendState, depth: 'test' | 'over' | 'none' = 'test') => device.createRenderPipeline({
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
  const ballPipeline = pipeline('ball');
  const shovelPipeline = pipeline('shovel');
  const gatePipeline = pipeline('gate');
  const mapPipeline = pipeline('map', undefined, 'none');
  // The simulator alternates between two buffers per field, so there are two bind groups to choose from.
  const groups = new Map<string, GPUBindGroup>();
  const group = () => {
    const buffers = [uniforms, simulator.fields.H, simulator.current('hs'), simulator.current('hwMixed'), simulator.current('hw'), simulator.current('pack')];
    const key = buffers.map((b) => b.label).join();
    if (!groups.has(key)) {
      groups.set(key, device.createBindGroup({ layout, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) }));
    }
    return groups.get(key)!;
  };

  const still: Feel = { balls: [], ghost: null, flights: [], time: 0 };
  /** Draws a frame; `selected` is the hand the player controls. */
  return (hands: Hand[], selected: number, timestampWrites?: GPURenderPassTimestampWrites, feel: Feel = still) => {
    writeView(hands, selected, feel);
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
    for (const p of [groundPipeline, sandPipeline]) {
      pass.setPipeline(p);
      pass.drawIndexed(indices.length);
    }
    // Before the water, which is see-through.
    pass.setPipeline(shovelPipeline);
    pass.draw(shovelVertices, shovelCount);
    pass.setPipeline(gatePipeline);
    pass.draw(gateVertices);
    pass.setPipeline(waterPipeline);
    pass.drawIndexed(indices.length);
    pass.setPipeline(tapPipeline);
    pass.draw(6);
    pass.setPipeline(markerPipeline);
    // Each hand's fingertip ring, then its reach ring.
    const shown = Math.min(hands.length, maxHands);
    if (shown > 0) pass.draw(6, 2 * shown);
    // The balls sit above the ground and hide behind ridges, so they test depth like the ground.
    pass.setPipeline(ballPipeline);
    pass.draw(6, ballInstances);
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
