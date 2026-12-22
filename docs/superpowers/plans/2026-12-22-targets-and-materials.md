# Targets and Materials Implementation Plan

> **For agentic workers:** Implement this plan task by task, in order. If available, use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking. Stop after each task so the user can try the result.

**Goal:** Give both teams real choices: three targets instead of one goal line, three growing waves, and three items (clay, shovel, sluice) that work through the physics.

**Architecture:** Clay is one extra field carried with the sand that changes material parameters per cell. Shovels and the sluice gate share one mechanism, a barrier height on cell faces. Targets are measured by a small GPU pass and judged in TypeScript. No new buttons: items are picked up in the world.

**Tech Stack:** unchanged (TypeScript, Vite, WebGPU/WGSL, Playwright, Vitest).

**Spec:** `docs/superpowers/specs/2026-12-17-sand-vs-water-design.md`, section "How a round plays".

## Before Task 1

This plan was written without seeing the latest code. Check these first and tell the user if one fails:

- [ ] Every task in `2026-12-19-fluent-controls.md` is done: `Gesture`, `Action` and `Simulator.apply` exist, and the nine old tools are gone. If not, stop. Finishing that plan comes first.
- [ ] The quality setting exists: standard (5 cm cells) and high (2.5 cm cells). If not, stop and ask the user.
- [ ] All tests pass before any change.
- [ ] If names here differ from the code, follow the code and list the differences for the user.

## Global Constraints

- Do not change the form of the paper's equations. Clay changes parameter values per cell. A barrier is a boundary condition on faces.
- Every size below is in metres or litres, never cells, so both qualities play the same. Run every GPU test at both qualities.
- Sand, clay and water are conserved in grid plus hands. Water enters only at the tap, source and side spring, and leaves only at the far end and the well.
- The water hand never edits sand, clay or shovels.
- No new keys, menus, timers or cooldowns.
- No per-frame full-field readback. Simulation at most 8 ms per frame at the quality in use.
- New numbers go in `gameplay` and the debug panel. Starting values:

| Name | Value |
| --- | --- |
| Build / flood | 120 s / 180 s |
| Waves | 50 s at 30, 40, 50 L/s; two 15 s lulls at 5 L/s |
| Field | 2.0 × 1.5 m, centred 14 m from the top, against the left side; ruined when over 50% is under 3 cm of water for 3 s |
| Well | 0.4 m across, 21 m from the top, 1 m from the right side; ruined at 20 L |
| House | 0.8 × 0.8 m, 28 m from the top, in the middle; ruined when mean depth is above 5 cm for 3 s |
| Water wins at | 2 ruined targets |
| Clay patches | two, 0.4 × 0.4 m, full bed depth (40 L each), at 10 m on the right side and 20 m on the left side |
| Clay handling speed | one third of sand |
| Pure clay parameters | +6000 Pa cohesion at any saturation, exchange 1e6, friction 1.0, diffusion one tenth of sand |
| Shovels | four, starting in a rack at 15 m on the left side |
| Shovel size | 0.6 m wide, top 0.4 m above the ground where it is planted |
| Shovel limit | tips after 0.5 s above 250 N |
| Shovel pick-up distance | 0.15 m |
| Sluice chamber | the top 1.0 m of the strip, full width |
| Sluice gate | 0.35 m above the bed |
| Side spring | 10 L/s into the chamber during the flood |
| Opening the sluice | Shift + right at the gate for 1 s |

- The user is new to Claude Code. After each task, say in plain language how to run it and what to try.

## Review Focus

1. Sand sliding onto a target by itself: it may cover the target, but hands can't place it there, and the rule still measures water correctly. Pinned in Task 1.
2. Clay mixed with sand: a half-and-half cell behaves in between, and the clay amount never exceeds the sand amount in a cell. Pinned in Task 2.
3. A shovel planted at an angle: its staircase of faces has no leaks at corners. Pinned in Task 3.
4. A shovel planted at the edge or on another shovel: it is clipped or refused quietly, and never lost. Pinned in Task 3.
5. The sluice never opened, or opened nearly empty: the round still ends normally. Pinned in Task 4.

---

### Task 1: Targets and waves (use Sonnet 5.6)

**Produces:** `src/game/targets.ts` with `type TargetState = { kind: 'field' | 'well' | 'house'; damage: number; ruined: boolean }` and `class Targets { update(sample: TargetSample, dt: number): TargetState[] }`, where `type TargetSample = { fieldWetShare: number; wellLiters: number; houseDepth: number }`; `sourceRate(floodTime: number): number`; `Round` decides the winner from targets instead of litres.

- [ ] Write failing Vitest tests:
  - `sourceRate` is 30 at 10 s, 5 at 55 s, 40 at 70 s, 5 at 120 s, 50 at 140 s, and 0 outside the flood
  - the field is ruined after 3 s at a wet share of 0.51, not after 2.9 s, and not at 0.49; drying out before 3 s resets its damage
  - the well is ruined at 20 L; the house after 3 s at 0.051 m
  - a ruined target stays ruined after the water leaves
  - water wins the moment a second target is ruined; sand wins at the end of the flood with zero or one ruined
- [ ] Write failing GPU tests: water flowing into the well leaves the grid and equals `wellLiters` within 1e-3; no hand action changes sand inside a target's footprint; sand sliding onto the field leaves `fieldWetShare` between 0 and 1.
- [ ] Implement a small GPU pass that measures the three targets, with an async readback about every 10 frames. Water still leaves at the far end, but no longer decides the round.
- [ ] Draw the targets in simple flat shapes, in the scene and on the minimap, with visible damage. The HUD shows the three targets, the current wave and a countdown to the next one. Commit.

**User check:** play a round. You should have to choose which target to give up.

### Task 2: Clay (use Opus 5.6)

**Produces:** field `clay` (depth of clay in a cell, part of the sand depth `hs`), carried with the sand like `packBonus`; `clay` added to each hand's load.

- [ ] Write failing GPU tests:
  - total clay in grid plus hands is constant within 1e-6 through grab, carve, draw, pat, shove and throw, and in every cell `0 <= clay <= hs`
  - grabbing pure clay fills the hand at one third of the sand rate
  - the same wall holding the same water for 60 s: a clay wall leaks less than one fifth as much as a sand wall, and a half-and-half wall leaks an amount in between
  - a clay wall soaked past φ3 still stands when the same sand wall has collapsed
  - with no clay on the map, results match the version before this task
  - 5000 steps with clay and running water: `hasNaN === false`
- [ ] Implement it. The parameters of a cell are blended by its clay share: cohesion, exchange, friction and diffusion. Clay's cohesion is added after the saturation curve, like `packBonus`.
- [ ] Add the two patches, with a clearly different colour that blends with the sand and shows on the ball. Measure and append to `docs/perf.md`. Commit.

**User check:** build one short dam from sand and one with a clay core. Watch which one leaks.

### Task 3: The shovel (use Opus 5.6)

**Produces:** field `barrier` (blocked height on each cell face, in metres of absolute elevation); `type Shovel = { id: number; pos: Vec2; angle: number; state: 'rack' | 'held' | 'planted' | 'fallen' }`; `setBarrier(id: number, from: Vec2, to: Vec2, top: number): void` and `clearBarrier(id: number): void`, reused by Task 4.

- [ ] Write failing GPU tests:
  - water below the top of a shovel does not pass through it, at 0, 30, 45 and 90 degrees
  - water above the top flows over, and only the part above the top moves
  - sand resting against a shovel stays; when the shovel is taken away, it slides
  - 0.2 m of water on one side holds, and 0.4 m tips the shovel within 1 s
  - the same 0.4 m of water with a sand dam supporting the other side does not tip it
  - planting and removing shovels conserves sand and water within 1e-6
- [ ] Implement it. A face below the barrier's top has zero velocity for sand and water. Above it, only the depth over the top counts. The load is the difference in pressure between the two sides, water plus sand, plus the push of moving water against the plate. Read back only the four loads, async.
- [ ] Write failing Vitest tests for handling: left near a shovel with an empty hand picks it up; right plants it across the drag direction, or keeps the last angle on a tap; a fallen shovel can be picked up again; planting outside the grid or on another shovel leaves it in the hand.
- [ ] Draw the shovel. It leans and creaks as the load approaches the limit, so players can see it coming. Measure and append to `docs/perf.md`. Commit.

**User check:** let a dam start sliding, then prop it with a shovel. Switch to water and try to push it over.

### Task 4: The sluice (use Sonnet 5.6)

**Consumes:** `setBarrier` and `clearBarrier` from Task 3.

**Produces:** `class Sluice { state: 'closed' | 'open'; hold(dt: number): void; release(): void; reset(): void }`.

- [ ] Write failing tests:
  - the side spring adds 10 L/s to the chamber during the flood, and nothing during the build phase
  - closed: no water passes the gate until the chamber overflows it
  - holding for 1 s opens it; letting go at 0.9 s doesn't, and the next try starts from zero
  - it opens once per round, stays open, and resets with the round
  - opened after 120 s of flood, more water passes in the first 5 s than when opened after 30 s
  - a sand hand can't open it, and hands can't put sand into the chamber
- [ ] Implement it. Move the existing basin and source below the chamber, and make sure they still work. The gate shows how full the chamber is. Opening it has a strong sound and a pulse on the minimap for everyone. Commit.

**User check:** open it early in one round and late in the next. Late should be scarier, but riskier to wait for.

### Task 5: Round summary and balance (use Sonnet 5.6)

**Produces:** a result screen, and one line of JSON per round that the user can copy.

- [ ] Write failing Vitest tests: the summary holds the winner, difficulty, quality, time each target was ruined, breach alerts, clay used, shovels tipped and sluice opening time.
- [ ] Implement the screen with a "Copy summary" button. Commit.
- [ ] Ask the user to play three rounds on normal and paste the summaries. Save them in `docs/playtests.md` with the user's own comments. Suggest number changes, but don't apply them without a yes.

**User check:** three rounds. Did either team feel hopeless? Did anything go unused?

---

## Done when

Three full rounds have been played, every item was useful at least once, all tests pass at both qualities, and `docs/perf.md` has the new numbers. Multiplayer gets the next plan.
