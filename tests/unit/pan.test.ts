import { describe, expect, it } from 'vitest';
import { PanCamera } from '../../src/game/pan';
import { gameplay, params } from '../../src/sim/params';

const dt = params.stepMs / 1000;
const length = params.gridHeight * params.cellSize;
const width = params.gridWidth * params.cellSize;
/** Where the scrolling bands start, in screen units from the centre (the screen spans -1..1). */
const inner = 1 - 2 * gameplay.cameraPanZone;

describe('PanCamera', () => {
  it('stays still while the pointer moves around inside the middle rectangle', () => {
    const camera = new PanCamera(5, 10);
    for (let k = 0; k < 600; k++) camera.update([inner * Math.cos(k * 0.21) * 0.999, inner * Math.sin(k * 0.37) * 0.999], dt);
    expect([camera.x, camera.y]).toEqual([5, 10]);
  });

  it('stays still when the pointer is off the view', () => {
    const camera = new PanCamera(5, 10);
    for (let k = 0; k < 60; k++) camera.update(null, dt);
    expect([camera.x, camera.y]).toEqual([5, 10]);
  });

  it('scrolls towards the far end at the bottom edge and towards the tap at the top edge', () => {
    const camera = new PanCamera(5, 10);
    for (let k = 0; k < 60; k++) camera.update([0, -1], dt);
    expect(camera.y).toBeCloseTo(10 + gameplay.cameraPanSpeed, 6);
    for (let k = 0; k < 60; k++) camera.update([0, 1], dt);
    expect(camera.y).toBeCloseTo(10, 6);
    expect(camera.x).toBe(5);
  });

  it('scrolls sideways at the left and right edges', () => {
    const camera = new PanCamera(5, 10);
    for (let k = 0; k < 20; k++) camera.update([1, 0], dt);
    expect(camera.x).toBeCloseTo(5 + gameplay.cameraPanSpeed / 3, 6);
    for (let k = 0; k < 20; k++) camera.update([-1, 0], dt);
    expect(camera.x).toBeCloseTo(5, 6);
    expect(camera.y).toBe(10);
  });

  it('scrolls faster the deeper the pointer is in the edge band', () => {
    const camera = new PanCamera(5, 10);
    for (let k = 0; k < 60; k++) camera.update([0, -(inner + 1) / 2], dt);
    expect(camera.y).toBeCloseTo(10 + gameplay.cameraPanSpeed / 2, 6);
  });

  it('stops short of both ends and both sides of the strip', () => {
    const camera = new PanCamera(5, 10);
    for (let k = 0; k < 3000; k++) camera.update([1, -1], dt);
    expect(camera.y).toBe(length - gameplay.cameraEndMargin);
    expect(camera.x).toBe(width - gameplay.cameraEndMargin);
    for (let k = 0; k < 3000; k++) camera.update([-1, 1], dt);
    expect(camera.y).toBe(gameplay.cameraEndMargin);
    expect(camera.x).toBe(gameplay.cameraEndMargin);
  });
});
