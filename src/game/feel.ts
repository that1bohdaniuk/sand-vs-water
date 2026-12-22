import { gameplay } from '../sim/params';
import type { Load } from '../sim/simulator';
import type { Action } from './gesture';
import type { Team, Vec2 } from './hand';

/**
 * How a hand's ball looks: its radius in metres (a sphere of what it holds), the share of it that
 * is sand (the rest is water), how wet that sand is and how much of it is clay (0 to 1), whether it is full, and how strongly
 * it pours (0 when it doesn't).
 */
export type Ball = { radius: number; sandShare: number; wetness: number; clay: number; full: boolean; pouring: number };

/** Below this (m³, a millilitre) a hand holds nothing worth drawing. */
const nothing = 1e-6;
/** Water in sand, as a share of the sand, at which a ball looks soaked. */
const soakedShare = 0.4;
/** The smallest ball drawn, metres, so a pinch still shows. */
const smallestBall = 0.03;

/** The ball a hand of `team` holding `load` shows; pouring if `action` pours or draws. */
export function ballOf(load: Load, team: Team, action?: Action): Ball {
  const volume = load.sand + load.water;
  if (volume < nothing) return { radius: 0, sandShare: 0, wetness: 0, clay: 0, full: false, pouring: 0 };
  const litres = 0.001;
  // The brushes stop a hair short of the cap (brush.wgsl's 10 µL), so full is within that.
  const sandFull = load.sand >= gameplay.sandCarry * litres - 1e-5;
  const waterFull = load.water >= (team === 'water' ? gameplay.waterCarry : gameplay.sandTeamWater) * litres - 1e-5;
  const pours = action && (action.kind === 'pour' || action.kind === 'draw');
  return {
    radius: Math.max(smallestBall, Math.cbrt((3 * volume) / (4 * Math.PI))),
    sandShare: load.sand / volume,
    wetness: load.sand > nothing ? Math.min(1, load.sandWater / (soakedShare * load.sand)) : 0,
    clay: load.sand > nothing ? Math.min(1, (load.clay ?? 0) / load.sand) : 0,
    full: sandFull || waterFull,
    pouring: pours ? action.strength : 0,
  };
}

/** The faint preview of a ridge: segments along the ground (metres), how wide, and whether it is water. */
export type GhostShape = { segments: [Vec2, Vec2][]; halfWidth: number; water: boolean };

/** Most segments a ghost keeps (surface.wgsl's View.ghost). */
export const ghostSegments = 16;

/**
 * Keeps the ghost ridge: while the right button pours or draws, the path of the smoothed stroke so
 * far (a point every `gameplay.ghostSpacing`, the last 16 segments), ending at the fingertip; while
 * hovering with sand in hand, the spot under the fingertip where a pour would land.
 */
export class Ghost {
  private points: Vec2[] = [];

  update(action: Action | undefined, load: Load, tip: Vec2): GhostShape | null {
    const holds = load.sand + load.water >= nothing;
    const water = load.water >= nothing;
    const pours = action && (action.kind === 'pour' || action.kind === 'draw');
    if (pours && holds) {
      const last = this.points[this.points.length - 1];
      if (!last) this.points.push({ ...action.from });
      const end = this.points[this.points.length - 1];
      if (Math.hypot(action.to.x - end.x, action.to.y - end.y) >= gameplay.ghostSpacing) this.points.push({ ...action.to });
      while (this.points.length > ghostSegments) this.points.shift();
      const path = [...this.points, { ...tip }];
      const segments = path.slice(1).map((p, k): [Vec2, Vec2] => [path[k], p]);
      const halfWidth = action.kind === 'draw' ? gameplay.ridgeWidth / 2 : gameplay.brushRadius;
      return { segments, halfWidth, water };
    }
    this.points = [];
    if (holds && !water && (!action || action.kind === 'idle')) {
      return { segments: [[{ ...tip }, { ...tip }]], halfWidth: gameplay.brushRadius, water: false };
    }
    return null;
  }
}

/** The hands' looped sounds: grab (a low rumble), carve (a scrape) and pour (a hiss). */
export type Voice = 'grab' | 'carve' | 'pour';

/**
 * How loud (0 to 1) and how high (a factor on each voice's pitch) each looped sound plays for one
 * hand this frame, and whether it is water rather than sand. Pure, so it can be tested; sound.ts
 * plays it.
 */
export type SoundLevels = Record<Voice, { gain: number; pitch: number }> & { water: boolean };

export function soundLevels(action: Action | undefined, ball: Ball, team: Team): SoundLevels {
  const silent = { gain: 0, pitch: 1 };
  const levels: SoundLevels = { grab: { ...silent }, carve: { ...silent }, pour: { ...silent }, water: team === 'water' };
  if (!action || action.kind === 'idle') return levels;
  const s = action.strength;
  // Stronger is louder and higher, from a soft low start.
  const pitch = 0.6 + 0.8 * s;
  switch (action.kind) {
    case 'grab':
      // A full hand takes nothing more, so it makes no sound.
      if (!ball.full) levels.grab = { gain: 0.7 * s, pitch };
      break;
    case 'carve':
      levels.carve = { gain: 0.6 * s, pitch };
      break;
    case 'pour':
    case 'draw':
      if (ball.radius > 0) levels.pour = { gain: 0.6 * s, pitch };
      levels.water = ball.radius > 0 ? ball.sandShare < 0.5 : levels.water;
      break;
    case 'pat':
      levels.grab = { gain: 0.3 * s, pitch: 0.5 * pitch };
      break;
    case 'shove':
      levels.carve = { gain: 0.35 * s, pitch: 0.7 * pitch };
      break;
    default:
      break;
  }
  return levels;
}
