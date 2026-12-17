import { describe, expect, it } from 'vitest';
import { PanCamera } from '../../src/game/pan';
import { gameplay, params } from '../../src/sim/params';

const dt = params.stepMs / 1000;
const length = params.gridHeight * params.cellSize;
/** Where the scrolling band starts, in screen units from the centre (the screen spans -1..1). */
const inner = 1 - 2 * gameplay.cameraPanZone;

describe('PanCamera', () => {
  it('stays still while the pointer moves around inside the middle rectangle', () => {
    const camera = new PanCamera(10);
    for (let k = 0; k < 600; k++) camera.update(inner * Math.sin(k * 0.37) * 0.999, dt);
    expect(camera.y).toBe(10);
  });

  it('stays still when the pointer is off the view', () => {
    const camera = new PanCamera(10);
    for (let k = 0; k < 60; k++) camera.update(null, dt);
    expect(camera.y).toBe(10);
  });

  it('scrolls towards the far end at the bottom edge and towards the tap at the top edge', () => {
    const camera = new PanCamera(10);
    for (let k = 0; k < 60; k++) camera.update(-1, dt);
    expect(camera.y).toBeCloseTo(10 + gameplay.cameraPanSpeed, 6);
    for (let k = 0; k < 60; k++) camera.update(1, dt);
    expect(camera.y).toBeCloseTo(10, 6);
  });

  it('scrolls faster the deeper the pointer is in the edge band', () => {
    const camera = new PanCamera(10);
    for (let k = 0; k < 60; k++) camera.update(-(inner + 1) / 2, dt);
    expect(camera.y).toBeCloseTo(10 + gameplay.cameraPanSpeed / 2, 6);
  });

  it('stops short of both ends of the strip', () => {
    const camera = new PanCamera(10);
    for (let k = 0; k < 3000; k++) camera.update(-1, dt);
    expect(camera.y).toBe(length - gameplay.cameraEndMargin);
    for (let k = 0; k < 3000; k++) camera.update(1, dt);
    expect(camera.y).toBe(gameplay.cameraEndMargin);
  });
});
