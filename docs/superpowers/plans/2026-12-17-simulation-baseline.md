# Simulation Baseline Implementation Plan

> **For agentic workers:** Implement this plan task by task, in order. If available, use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking. Stop after each task so the user can try the result.

**Goal:** A single-player browser sandbox running the sand-water model of Su et al. 2023 at 60 fps on an Apple M3 (stages 1-4 of the design). Gameplay and multiplayer get their own plans afterwards.

**Architecture:** All fields live in GPU buffers on a MAC grid and are advanced by WGSL compute passes following Algorithm 1 of the paper. TypeScript only schedules passes, handles input and renders. Physics is verified by GPU tests run in real Chrome through Playwright.

**Tech Stack:** TypeScript (strict), Vite, WebGPU/WGSL, Playwright. No game engine.

**Spec:** `docs/superpowers/specs/2026-12-17-sand-vs-water-design.md`. **Paper:** `docs/paper.pdf` (read §3-§5 before Task 2).

## Global Constraints

- Grid: 256x256, configurable in one place.
- Frame budget on M3 in Chrome: 16.7 ms total, simulation at most 8 ms.
- No per-frame readback of full fields to the CPU.
- The full paper model is the baseline. Do not simplify or replace a term to make a test pass; report the problem to the user.
- Physics constants live in `src/sim/params.ts` and are editable live from a debug panel.
- The user is new to Claude Code and to WebGPU. After each task, explain in plain language what was built, how to run it and what to look for.

## Review Focus

1. Dry cells (h near 0): division by h in accelerations must not produce NaN. Pinned in Tasks 2 and 3.
2. Pouring a huge amount in one spot: velocity clamping keeps the sim finite. Pinned in Task 2.
3. A frame hitch or returning from a background tab: sim uses a fixed dt and caps catch-up steps. Pinned in Task 1.
4. Water or sand at the domain edge: nothing leaks or piles up as an artifact. Pinned in Tasks 2 and 3.
5. Browser without WebGPU or a lost GPU device: a readable message instead of a black screen. Pinned in Task 1.

## Known traps in the paper

- **Eq. 7 sign.** As printed, the flux difference is added. A conservative update subtracts it: `h -= dt/dx * (U[i+1/2] - U[i-1/2])`. Verify with the mass test.
- **§4.1.3** has `h^p` in the velocity update. It should be `h^w`.
- **c0, c1, c2, c_f, c_d, c_e, mu** have no published values. Tune them against Figures 4 and 8. Published: phi1 = 0.2, phi2 = 0.25, phi3 = 0.33, T = 3.
- **CFL is not enforced** in the paper; they clamp velocities. Do the same.
- Check every other discretized formula against its continuous form (signs, indices) before coding it.

## File structure

```
src/main.ts              loop, fixed timestep
src/gpu/device.ts        adapter/device, error screen
src/sim/params.ts        all constants
src/sim/fields.ts        GPU buffers for the MAC grid
src/sim/simulator.ts     pass scheduling (Algorithm 1)
src/sim/shaders/*.wgsl   one file per pass
src/scenes/*.ts          slope, piles, dam
src/render/*             height meshes, shading
src/debug/*              overlay, parameter panel
tests/gpu/*.spec.ts      Playwright tests on real WebGPU
```

---

### Task 1: Skeleton with a test harness

**Produces:** `initGPU(): Promise<GPUDevice>`, `class Simulator { step(): void; load(scene: Scene): void; stats(): Promise<Stats> }`, `type Stats = { water: number; sand: number; maxSpeed: number; hasNaN: boolean }`, `stepsFor(elapsedMs: number): number`.

- [ ] Scaffold Vite + TypeScript, init git, add Playwright configured to launch installed Chrome with WebGPU enabled.
- [ ] Write failing tests: `initGPU` succeeds; with `navigator.gpu` removed the page shows "This game needs WebGPU"; `stepsFor(5000) <= 4`.
- [ ] Implement device init, device-lost handling, fixed-timestep loop, fps and per-pass timing overlay (timestamp queries where supported).
- [ ] Run tests, confirm pass. Commit.

**User check:** `npm run dev`, open the page, see an empty sandbox and an fps counter.

### Task 2: Water on a slope (stage 1)

**Consumes:** `Simulator`, `Stats`. **Produces:** fields `H`, `hw`, `uw`, `vw`; `addWater(x, y, radius, volume)`.

- [ ] Write failing tests:
  - closed box, 1000 steps: `abs(water_end - water_start) / water_start < 1e-3`
  - flat water on flat ground, 1000 steps: `maxSpeed < 1e-4`
  - water released at the top of a slope: its center of mass moves downhill
  - fully dry grid, and 100x normal pour in one cell: `hasNaN === false`
- [ ] Implement semi-Lagrangian velocity advection, conservative upwind height advection, pressure-gradient update, closed boundaries, velocity clamp (§4.1).
- [ ] Render terrain and water as height meshes, tilted top-down camera. Click to pour.
- [ ] Run tests, confirm pass, confirm 60 fps. Commit.

**User check:** click at the top, water runs down and pools.

### Task 3: Sand, friction and two-layer coupling (stage 2)

**Produces:** fields `hs`, `us`, `vs`, `hwMixed`, `uwMixed`, `vwMixed`; `addSand(x, y, radius, volume)`.

- [ ] Write failing tests:
  - sand volume conserved within 1e-3 over 1000 steps, including against walls
  - total water (pure + mixed) conserved within 1e-3 while it soaks into sand
  - after every step, per cell: `hwMixed <= hs + 1e-6`
  - high `mu`: a low dry mound stays put; low `mu`: it spreads
  - `ce = 0` vs high `ce`, same flow into loose sand: sand center of mass moves farther with high `ce`
  - cells with `hs = 0` next to wet cells: `hasNaN === false`
- [ ] Implement diffusion (§4.1.1), pure/mixed split with its momentum transfer (§4.1.2), sand height and velocity integration (§4.2.1, §4.2.3), friction clamp (§4.2.4).
- [ ] Render sand, darkening with saturation. Add a sand brush and the parameter panel.
- [ ] Run tests, confirm pass. Commit.

**User check:** pour sand, pour water on it, watch it soak and push.

### Task 4: Elastoplasticity and saturation (stage 3)

**Produces:** fields `theta`, `P`; `cohesion(phi: number, p: Params): number`; scene `piles(phi: number)`.

- [ ] Write failing tests:
  - `cohesion(0)=c0`, `cohesion(0.2)=c1`, `cohesion(0.25)=c2`, `cohesion(0.33)=0`, `cohesion(0.45)=0`
  - projection onto the yield surface leaves an already admissible stress unchanged
  - `piles(phi)` run to rest: final height at phi=0.25 is greater than at phi=0 and greater than at phi=0.45
  - 5000 steps of `piles(0.25)`: `hasNaN === false`
- [ ] Implement rotation-strain advection of F, closed-form 2x2 polar decomposition, Drucker-Prager projection, internal force, boundary extrapolation (§3.3.2, §4.2.2, implementation details in §4.3).
- [ ] Run sand with T = 3 substeps per water step, in the order given by Algorithm 1.
- [ ] Add a "Piles" view showing the eight saturations from Figure 4 and tune c0, c1, c2, c_f against it. Commit.
- [ ] **Performance gate.** Implement active-tile skipping, then record simulation ms per frame on the M3 in `docs/perf.md`, per pass. If it is over 8 ms, stop and show the user the profile and options before changing the model.

**User check:** compare the piles side by side with Figure 4 in the paper.

### Task 5: The dam (stage 4)

**Produces:** scene `dam(preset: 'low' | 'medium' | 'high')`, presets for `ce` and `mu`.

- [ ] Write failing tests: with a fixed inlet, the step at which water first crosses a line behind the dam satisfies `low < medium < high`; all three runs finish with `hasNaN === false`; sand + water budgets close within 1e-3 after accounting for the inlet.
- [ ] Implement the inlet and the three presets, tune against Figure 8.
- [ ] Re-measure frame time during the collapse and append it to `docs/perf.md`. Commit.

**User check:** run all three presets. Low washes out fast, medium leaks first, high holds and then breaks.

---

## Done when

All tests pass, the dam behaves like Figure 8, and `docs/perf.md` shows whether the full model fits in 8 ms on the M3. The next plan (digging and the game loop) is written from those results.
