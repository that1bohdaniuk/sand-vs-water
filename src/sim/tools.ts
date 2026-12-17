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

/** What a tool did on a step, or why it did nothing (tool-common.wgsl's report codes). */
export const reportCodes = {
  idle: 0,
  took: 1,
  gave: 2,
  worked: 3,
  nothingToTake: 10,
  handFull: 11,
  nothingToGive: 12,
  offSand: 13,
  notMoving: 14,
  nothingThere: 15,
  alreadyDone: 16,
  notAtTap: 17,
  noRoom: 18,
} as const;

export type ReportCode = keyof typeof reportCodes;

/**
 * A hand's tool report: what its tool did on the last step (`amount`: m³ moved, Pa added or faces
 * dragged), and its last success, kept until the next (`okCount` counts successes).
 */
export type ToolReport = {
  tool: Tool;
  code: ReportCode;
  amount: number;
  okCount: number;
  okTool: Tool;
  okCode: ReportCode;
  okAmount: number;
};

const toolById = Object.fromEntries(Object.entries(toolInfo).map(([tool, { id }]) => [id, tool])) as Record<number, Tool>;
const codeById = Object.fromEntries(Object.entries(reportCodes).map(([code, id]) => [id, code])) as Record<number, ReportCode>;

/** Reads one report from tool-common.wgsl's Report layout (8 words). */
export function readReport(words: Uint32Array, floats: Float32Array, k: number): ToolReport {
  const at = 8 * k;
  return {
    tool: toolById[words[at]] ?? 'carry',
    code: codeById[words[at + 1]] ?? 'idle',
    amount: floats[at + 2],
    okCount: words[at + 3],
    okTool: toolById[words[at + 4]] ?? 'carry',
    okCode: codeById[words[at + 5]] ?? 'idle',
    okAmount: floats[at + 6],
  };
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
