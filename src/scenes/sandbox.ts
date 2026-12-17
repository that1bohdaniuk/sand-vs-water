import { gameplay, params } from '../sim/params';
import type { Scene } from '../sim/simulator';

export type Difficulty = 'easy' | 'normal' | 'hard';

const drops: Record<Difficulty, () => number> = {
  easy: () => gameplay.dropEasy,
  normal: () => gameplay.dropNormal,
  hard: () => gameplay.dropHard,
};

/**
 * The game's sandbox: an even bed of damp sand on ground that falls steadily from the top row
 * (y = 0, where the tap is) to the far row, which is open: water reaching it leaves the sandbox
 * and counts towards the water team's goal. The difficulty sets how far the ground falls.
 * Values are read from `gameplay` each time the scene loads, so the debug panel's changes apply
 * on Reset.
 *
 * Water soaks into the sand at a limited rate instead of at once (params.soakInstantly), so water
 * the water team pours runs over the wet sand instead of vanishing into it.
 */
export function sandbox(difficulty: Difficulty): Scene {
  return {
    name: `Sandbox: ${difficulty}`,
    terrain: (_x, y) => (drops[difficulty]() * (params.gridHeight - 1 - y)) / (params.gridHeight - 1),
    sand: () => gameplay.bedDepth,
    // φ = mixed / (mixed + sand), so mixed = sand · φ / (1 - φ).
    mixed: () => (gameplay.bedDepth * gameplay.startSaturation) / (1 - gameplay.startSaturation),
    drain: true,
    params: { soakInstantly: false },
  };
}
