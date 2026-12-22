import { gameplay } from '../sim/params';
import type { Vec2 } from './hand';

/**
 * What a hand does on one simulation step (design spec, "How a round plays"):
 *   grab   left, tip still: a ball of sand or water grows in the hand
 *   carve  left, dragging: a channel follows the stroke
 *   pour   right, tip still: a stream from the ball
 *   draw   right, dragging: a ridge (or a line of water) along the stroke
 *   pat    Shift + left: smooth and pack toward `targetHeight`
 *   shove  Shift + right: push sand or water along the stroke
 *   throw  release after a fast flick with something in hand: the ball flies along `dir`
 * `from` → `to` is the segment the smoothed stroke moved this step, so a brush covering it leaves no
 * gaps. `dir` is the unit direction of the stroke (of the flick for a throw), or zero when still.
 */
export type Action = {
  kind: 'idle' | 'grab' | 'carve' | 'pour' | 'draw' | 'pat' | 'shove' | 'throw';
  strength: number;
  from: Vec2;
  to: Vec2;
  dir: Vec2;
  targetHeight?: number;
};

/**
 * One step of a player's input: the buttons, where the pointer is on the sandbox (metres), and
 * whether the hand holds anything (only a full or part-full hand can throw).
 */
export type Input = { left: boolean; right: boolean; shift: boolean; pointer: Vec2; holding?: boolean };

type Button = 'left' | 'right';

/**
 * Turns a player's input into one `Action` per simulation step. Pure: no timers of its own, it
 * counts time only through `dt`, so 1 s of holding is the same at any frame rate.
 *
 * - Strength ramps from 10% to 100% over `gameplay.flowRampTime` of holding: tap for a pinch, hold
 *   for a stream. It is 0 when nothing is held.
 * - The button pressed last wins until it is let go; if the other is still held, it then starts a
 *   fresh stroke. Shift is read when a stroke starts and holds for the whole stroke.
 * - The stroke is smoothed like a "lazy mouse": a point on a string of `gameplay.strokeSmoothing`
 *   metres, pulled along by the tip. It never lags more than the string, and jitter shorter than
 *   the string never reaches it.
 */
export class Gesture {
  private active: Button | null = null;
  private shifted = false;
  private held = 0;
  private strength = 0;
  private smooth: Vec2 = { x: 0, y: 0 };
  private target: number | undefined;
  /** Counts strokes, so a height sampled for an old stroke is not used by a new one. */
  private stroke = 0;
  private was = { left: false, right: false };
  /** The pointer over the last `gameplay.flickWindow` seconds, newest last. */
  private trail: { t: number; p: Vec2 }[] = [];
  private time = 0;

  /**
   * `sampleHeight`: the sand surface height under a point, metres, for pat's target. It may answer
   * later (a small GPU readback): until it does, pat has no `targetHeight`.
   */
  constructor(private readonly sampleHeight?: (at: Vec2) => number | Promise<number>) {}

  update(input: Input, tip: Vec2, dt: number): Action {
    this.time += dt;
    this.remember(input.pointer);
    const pressed = { left: input.left && !this.was.left, right: input.right && !this.was.right };
    this.was = { left: input.left, right: input.right };

    const before = this.active;
    // The later press wins; pressed together, right counts as the later one.
    if (pressed.right) this.active = 'right';
    else if (pressed.left) this.active = 'left';
    else if (this.active && !input[this.active]) this.active = input.left ? 'left' : input.right ? 'right' : null;

    if (this.active === null) {
      const released = before !== null;
      const strength = this.strength;
      this.strength = 0;
      this.held = 0;
      const flick = this.flick();
      if (released && input.holding && flick) {
        return { kind: 'throw', strength, from: { ...this.smooth }, to: { ...this.smooth }, dir: flick };
      }
      return idle(tip);
    }

    if (this.active !== before) this.start(input.shift, tip);
    else this.held += dt;
    this.strength = 0.1 + 0.9 * Math.min(1, this.held / gameplay.flowRampTime);

    const from = { ...this.smooth };
    this.follow(tip);
    const to = { ...this.smooth };
    const moved = Math.hypot(to.x - from.x, to.y - from.y);
    const dragging = moved / dt > gameplay.dragSpeed;
    const dir = moved > 1e-12 ? { x: (to.x - from.x) / moved, y: (to.y - from.y) / moved } : { x: 0, y: 0 };
    const kind: Action['kind'] = this.shifted
      ? (this.active === 'left' ? 'pat' : 'shove')
      : this.active === 'left' ? (dragging ? 'carve' : 'grab') : (dragging ? 'draw' : 'pour');
    const action: Action = { kind, strength: this.strength, from, to, dir };
    if (kind === 'pat' && this.target !== undefined) action.targetHeight = this.target;
    return action;
  }

  /** A new stroke: strength starts over, the smoothed point jumps to the tip, pat samples its height. */
  private start(shift: boolean, tip: Vec2): void {
    this.stroke++;
    this.shifted = shift;
    this.held = 0;
    this.smooth = { ...tip };
    this.target = undefined;
    if (shift && this.active === 'left' && this.sampleHeight) {
      const stroke = this.stroke;
      const h = this.sampleHeight({ ...tip });
      if (typeof h === 'number') this.target = h;
      else h.then((v) => { if (this.stroke === stroke && this.active === 'left') this.target = v; }, () => {});
    }
  }

  /** Pulls the smoothed point along the string towards the tip. */
  private follow(tip: Vec2): void {
    const dx = tip.x - this.smooth.x;
    const dy = tip.y - this.smooth.y;
    const d = Math.hypot(dx, dy);
    const string = gameplay.strokeSmoothing;
    if (d <= string) return;
    const pull = (d - string) / d;
    this.smooth = { x: this.smooth.x + dx * pull, y: this.smooth.y + dy * pull };
  }

  private remember(pointer: Vec2): void {
    this.trail.push({ t: this.time, p: { ...pointer } });
    // Keep one sample at or before the start of the window, to measure across all of it.
    const start = this.time - gameplay.flickWindow - 1e-9;
    while (this.trail.length > 2 && this.trail[1].t <= start) this.trail.shift();
  }

  /** The direction of a fast flick over the last `gameplay.flickWindow`, or null if it was slower. */
  private flick(): Vec2 | null {
    const first = this.trail[0];
    const last = this.trail[this.trail.length - 1];
    const t = last.t - first.t;
    if (t <= 0) return null;
    const dx = last.p.x - first.p.x;
    const dy = last.p.y - first.p.y;
    const d = Math.hypot(dx, dy);
    if (d / t <= gameplay.flickSpeed) return null;
    return { x: dx / d, y: dy / d };
  }
}

const idle = (at: Vec2): Action => ({ kind: 'idle', strength: 0, from: { ...at }, to: { ...at }, dir: { x: 0, y: 0 } });
