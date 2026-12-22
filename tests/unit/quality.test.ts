import { afterEach, describe, expect, it } from 'vitest';
import { cellsPer5cm, defaults, in5cmCells, maxDiffusion, maxSpeed, maxStableDepth, params, qualities, sandWaveCells, setQuality, type Quality } from '../../src/sim/params';

afterEach(() => setQuality('standard'));

const at = <T>(quality: Quality, read: () => T): T => {
  setQuality(quality);
  return read();
};

describe('simulation quality', () => {
  it('is 104 x 600 cells of 5 cm at standard and 208 x 1200 of 2.5 cm, with twice the water substeps, at high', () => {
    const grid = () => [params.gridWidth, params.gridHeight, params.cellSize, params.waterSubsteps];
    expect(grid()).toEqual([104, 600, 0.05, 3]);
    expect(at('high', grid)).toEqual([208, 1200, 0.025, 6]);
  });

  it('covers the same strip in whole 8-cell tiles', () => {
    for (const quality of Object.keys(qualities) as Quality[]) {
      setQuality(quality);
      expect([params.gridWidth % 8, params.gridHeight % 8]).toEqual([0, 0]);
      expect(params.gridWidth * params.cellSize).toBeCloseTo(5.2, 9);
      expect(params.gridHeight * params.cellSize).toBeCloseTo(30, 9);
    }
  });

  it('keeps the top water speed and the deepest stable water at high', () => {
    expect(at('standard', maxSpeed)).toBeCloseTo(2.25, 9);
    expect(at('high', maxSpeed)).toBeCloseTo(2.25, 9);
    expect(at('high', maxStableDepth)).toBeCloseTo(at('standard', maxStableDepth), 9);
  });

  it('keeps the sand step as stable at high: a wave crosses the same share of a cell, below 0.7', () => {
    const standard = at('standard', sandWaveCells);
    expect(at('high', sandWaveCells)).toBeCloseTo(standard, 9);
    expect(standard).toBeLessThan(0.7);
  });

  it('leaves seepage below its limit at both', () => {
    for (const quality of ['standard', 'high'] as const) expect(params.diffusion).toBeLessThan(at(quality, maxDiffusion));
  });

  it('survives a scene resetting the parameters to their defaults', () => {
    setQuality('high');
    Object.assign(params, defaults);
    expect(params.cellSize).toBe(0.025);
  });

  it('maps cells to the 5 cm cells scenes are laid out in, exactly at standard', () => {
    expect([cellsPer5cm(), in5cmCells(0), in5cmCells(599)]).toEqual([1, 0, 599]);
    setQuality('high');
    // Cells 0 and 1 lie on either side of the centre of the first 5 cm cell.
    expect([cellsPer5cm(), in5cmCells(0), in5cmCells(1)]).toEqual([2, -0.25, 0.25]);
  });
});
