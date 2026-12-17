import { gameplay } from './params';

/** What a hand can do (design spec, "How a round plays"). */
export type Tool = 'carry' | 'shove' | 'trench' | 'pack' | 'wet' | 'fill' | 'scoop' | 'push' | 'splash';

/** The tool shaders: one per family of tools. */
export type ToolFamily = 'carry' | 'trench' | 'pack' | 'velocity' | 'water';

/** Ids shared with tool-common.wgsl, and each tool's shader. */
export const toolInfo: Record<Tool, { id: number; family: ToolFamily }> = {
  carry: { id: 0, family: 'carry' },
  shove: { id: 1, family: 'velocity' },
  trench: { id: 2, family: 'trench' },
  pack: { id: 3, family: 'pack' },
  wet: { id: 4, family: 'water' },
  fill: { id: 5, family: 'water' },
  scoop: { id: 6, family: 'water' },
  push: { id: 7, family: 'velocity' },
  splash: { id: 8, family: 'water' },
};

/** Radius of the disc a tool works on, in cells. */
export function toolRadius(tool: Tool): number {
  return tool === 'carry' ? gameplay.carryRadius : gameplay.toolRadius;
}

/** How fast a tool works and how much a hand holds, in the units tool-common.wgsl expects. */
export function toolNumbers(tool: Tool): { rate: number; capacity: number } {
  const g = gameplay;
  switch (tool) {
    case 'carry': return { rate: g.digRate / 1000, capacity: g.sandCarry / 1000 };
    case 'trench': return { rate: g.trenchRate, capacity: 0 };
    case 'pack': return { rate: g.packBonus / g.packTime, capacity: g.packBonus };
    case 'wet': return { rate: g.fillRate / 1000, capacity: g.wetScoop / 1000 };
    case 'fill':
    case 'scoop':
    case 'splash': return { rate: g.fillRate / 1000, capacity: g.waterCarry / 1000 };
    default: return { rate: 0, capacity: 0 };
  }
}
