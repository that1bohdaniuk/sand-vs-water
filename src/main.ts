import { createOverlay } from './debug/overlay';
import { PassTimer } from './debug/timing';
import { initGPU } from './gpu/device';
import { stepsFor } from './loop';
import { params } from './sim/params';
import { Simulator } from './sim/simulator';

async function main() {
  const device = await initGPU();
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const context = canvas.getContext('webgpu')!;
  context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat() });

  const simulator = new Simulator(device);
  simulator.load({ name: 'empty' });
  const timer = new PassTimer(device, ['simulation', 'render'] as const);
  const overlay = createOverlay(document.getElementById('overlay')!);

  let last = performance.now();
  let pending = 0;
  function frame(now: number) {
    pending += Math.max(0, now - last);
    last = now;
    const steps = stepsFor(pending);
    // After a hitch, drop the backlog instead of racing to catch up.
    pending = steps === params.maxStepsPerFrame ? 0 : pending - steps * params.stepMs;
    for (let i = 0; i < steps; i++) simulator.step(timer.writes('simulation'));

    const encoder = device.createCommandEncoder();
    encoder.beginRenderPass({
      colorAttachments: [{
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0.55, g: 0.45, b: 0.29, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      timestampWrites: timer.writes('render'),
    }).end();
    device.queue.submit([encoder.finish()]);

    timer.collect();
    overlay(now, timer.ms, timer.supported);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// initGPU already puts a message on screen; this keeps the reason in the console too.
main().catch((error) => console.error(error));
