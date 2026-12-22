# Fluent Controls Implementation Plan

> **For agentic workers:** Implement this plan task by task, in order. If available, use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking. Stop after each task so the user can try the result.

**Goal:** Replace the nine-tool system with gesture controls that feel fluent: a fingertip that is the pointer, two buttons + Shift for both teams, soft brushes, a flow ramp, smoothed strokes and throwing; then add rising source pressure and breach alerts to the flood.

**Architecture:** The physics is untouched. A pure TypeScript gesture layer turns mouse input into one `Action` per simulation step. GPU brush passes apply actions at the fingertip with a soft falloff, reusing the per-hand `loads` buffer so sand and water stay conserved.

**Tech Stack:** unchanged (TypeScript, Vite, WebGPU/WGSL, Playwright, Vitest).

**Spec:** `docs/superpowers/specs/2026-12-17-sand-vs-water-design.md`, section "How a round plays" (controls redesigned 2026-12-19).

**What exists now:** `src/game/hand.ts` (body chasing the pointer, `teamTools`, `selectTool`, `pushLeft`), `src/game/play.ts` (`advance` applies a tool at `hand.pos` each step), `src/sim/tools.ts` and `src/sim/shaders/tool-*.wgsl` (nine tools, the `loads` and `reports` buffers), `gameplay` in `src/sim/params.ts`.

## Global Constraints

- Do not change the paper model's equations. Brushes only edit fields between steps, once per simulation step.
- Sand is never created or destroyed by a brush. Water is created only at the tap or source and removed only past the far end.
- The water hand never edits `hs`, the deformation fields or `packBonus`.
- No timers, cooldowns or error messages in the controls. Remove `pushTime` and the report codes from the UI (keep reports for tests if useful).
- No per-frame full-field readback. Frame budget unchanged: 16.7 ms total, simulation at most 8 ms on the M3.
- All new numbers go in `gameplay` and the debug panel. Starting values:

| Name | Value |
| --- | --- |
| Arm reach (fingertip from body) | 0.6 m |
| Flow ramp from 10% to 100% | 1.0 s |
| Brush radius / falloff | 6 cells, smoothstep from 40% of the radius to the edge |
| Sand ball / water ball (water team) / water ball (sand team) | 30 L / 50 L / 5 L |
| Full rates (grab, pour, carve) | sand 30 L/s, water 25 L/s |
| Ridge width / bank width | 8 cells / 3 cells |
| Stroke smoothing ("lazy mouse" string length) | 0.15 m |
| Flick: pointer speed to count as a throw | above 3 m/s in the last 0.1 s before release |
| Throw range | up to 3 m, flight 0.4 s |
| Source rate through the flood | 20 L/s at the start, rising linearly to 40 L/s at the end |
| Breach alert | sand cell with φ above φ3 next to pure water, in a tile that had none 2 s ago |

- The user is new to Claude Code. After each task, say in plain language how to run it and what to try.

## Review Focus

1. Pointer outside reach or off the sandbox: the fingertip stops at the reach ring and at the grid edge, and brushes clip to the grid. Pinned in Tasks 1 and 3.
2. Releasing a button mid-stroke, or pressing both buttons: the result is predictable (the later press wins) and nothing is left half-applied. Pinned in Task 2.
3. A very fast drag between two steps: carve and draw cover the whole segment, with no gaps of untouched ground. Pinned in Task 3.
4. Pat on a slope: it flattens toward the start height without creating or losing sand. Pinned in Task 3.
5. Throwing past the sandbox edge: the ball lands at the edge, never outside the grid. Pinned in Task 3.

---

### Task 1: Body and fingertip (use Sonnet 5.5)

**Produces:** `Hand.tip: Vec2` and `Hand.update(pointer: Vec2, dt: number)`: the body chases the pointer as now; `tip = body + clamp(pointer - body, reach)`, clipped to the grid. Removes `teamTools`, `selectTool`, `cycleTool`, `pushLeft`.

- [x] Write failing Vitest tests: with the pointer within 0.6 m of a still body, `tip` equals the pointer exactly; with the pointer 5 m away, `|tip - body| = 0.6` and `tip` lies on the line toward the pointer; the tip never leaves the grid; body speed is still capped at 4.5 m/s.
- [x] Implement it. Brushes now act at `tip`, not `pos`. Draw a soft ring at reach around the body and a small marker at the tip. Remove the tool number keys and wheel.
- [x] Run tests. Commit.

**User check:** move the pointer near the hand, the tip follows instantly. Move far away, the body runs and the tip waits at the ring.

### Task 2: Gestures (use Sonnet 5.5)

**Produces:** `src/game/gesture.ts` with `type Action = { kind: 'idle' | 'grab' | 'carve' | 'pour' | 'draw' | 'pat' | 'shove' | 'throw'; strength: number; from: Vec2; to: Vec2; dir: Vec2; targetHeight?: number }` and `class Gesture { update(input: { left: boolean; right: boolean; shift: boolean; pointer: Vec2 }, tip: Vec2, dt: number): Action }`.

- [x] Write failing Vitest tests:
  - strength ramps from 0.1 to 1.0 over 1.0 s of holding and drops to 0 on release
  - left held with the tip still → `grab`; left held while the tip moves above 0.2 m/s → `carve`; same for right with `pour` and `draw`
  - Shift + left → `pat`, and `targetHeight` stays fixed at the height sampled when the stroke started; Shift + right → `shove`
  - release after a fast flick (pointer above 3 m/s in the last 0.1 s) while holding something → exactly one `throw` with `dir` along the flick
  - `from`/`to` cover the whole segment the smoothed tip moved this step
  - the smoothed stroke ("lazy mouse") lags the raw tip by at most 0.15 m and removes zig-zag jitter (a jittery straight drag yields a path with less than 1 cm sideways deviation)
  - both buttons: the later press wins until it is released
- [x] Implement it. The heights for `targetHeight` come from a tiny async readback of the cells under the tip when a stroke starts. Commit.

### Task 3: Soft brushes (use Opus 5.5)

**Produces:** `Simulator.apply(hand: number, team: Team, action: Action)` replacing `applyTool`; brush shaders replacing `tool-*.wgsl`. `loads` keeps sand, water inside sand, and water per hand.

- [x] Write failing tests (Playwright, on the GPU):
  - every action conserves sand in the grid plus in hands within 1e-6, and water within 1e-6, except pour at the tap (water team grab in the tap zone creates water at 25 L/s × strength)
  - brushes have a soft edge: after a grab, the dug depth at 90% of the radius is less than a quarter of the depth at the centre
  - `carve` along a 2 m stroke done in 4 steps leaves a continuous channel: every cell on the line got deeper; spoil fills the ball first, then lands on 3-cell banks on both sides
  - `draw` along a 2 m curve builds a ridge whose crest follows the curve, 8 cells wide, with no gaps
  - `pat` on a slope moves the patch toward `targetHeight`, total sand unchanged, and raises `packBonus` there
  - `shove` and water `push` move the centre of mass along `dir`, speeds at or below `maxSpeed()`
  - `throw` deposits the ball within 3 m along `dir`, clipped to the grid; water arrives with velocity along `dir`
  - water hand actions leave `hs`, deformation and `packBonus` identical
  - carving through a sand wall leaves a gap water flows through; drawing sand across a running channel stops the flow below it
  - the same 1 s of holding gives the same result at 30 and 60 fps
- [x] Implement with one shared falloff function (smoothstep from 40% of the radius) and capsule brushes for segments (`from` → `to`). The water team's `grab` takes only pure water; the sand team's `grab` takes sand, or water when the tip is over water with no sand.
- [ ] Delete the old tools and their tests. Re-measure the busiest scene with four hands working, append to `docs/perf.md`. Commit.

**User check:** in the build phase, draw a curved dam in one stroke, carve a spillway beside it, pat the crest flat.

### Task 4: Feel (use Sonnet 5.5)

**Produces:** visuals and sound only.

- [x] Ball: a sphere at the tip whose size follows what the hand holds, sand or water coloured, with a trickle of particles while pouring; it looks visibly full at capacity.
- [x] Ghost: while right is held or hovering with sand in hand, a faint ridge preview along the smoothed stroke.
- [x] Sound with Web Audio: grab, pour, splash, carve, each pitched by strength; no audio files needed.
- [x] Remove the old tool HUD and report messages; the HUD shows phase, time, liters past the goal, and the ball. Commit.

**User check:** play the build phase without looking at the HUD. Can you tell what you're holding and what will happen?

### Task 5: Flood dynamics (use Sonnet 5.5)

**Produces:** source rate as a function of flood time; `breachAlerts(): Promise<Vec2[]>` from a small GPU pass over tiles.

- [x] Write failing tests: source rate is 20 L/s when the flood starts, 30 at half time, 40 at the end, and unchanged during the build phase; a wall soaked past φ3 next to pure water raises exactly one alert for its tile, and the same tile does not alert again within 2 s; a dry wall raises none.
- [x] Implement the ramp and the alert pass (read back the small per-tile flag buffer about every 10 frames, async). On the minimap, pulse the alert spot; play a short warning sound.
  - 2026-12-19: Sasha asked to remove the breach alerts (minimap rings and beeps). The ramp stays; the alert pass, its tests and `breachAlerts()` are gone.
- [ ] Play a full round on normal, record simulation ms in `docs/perf.md`. Commit.

**User check:** play a round. The last minute should feel more urgent than the first, and you should notice a breach starting far away from your hand.

---

## Done when

A full round plays with the new controls, all conservation tests pass, the old tool code is gone, and the user says building feels fluent. If something still feels off, describe the exact moment and we tune the numbers before multiplayer.
