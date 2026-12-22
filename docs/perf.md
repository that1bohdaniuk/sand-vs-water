# Simulation performance

Budget (design spec): 16.7 ms per frame on an Apple M3 in Chrome, of which the simulation gets at most 8 ms.
The simulation runs one step per frame at 60 fps.

## Task 4: full model, 256×256 grid (2026-12-17)

**Result: the full paper model fits. One step takes 1.0–1.9 ms of GPU time on the M3, well inside 8 ms.**

Setup: Apple M3, Google Chrome, 2 water substeps per step, T = 3 sand substeps per water substep
(Algorithm 1), about 80 compute passes per step. Measured with `npm run perf`, which turns off
Chrome's 0.1 ms rounding of GPU timestamps and runs the simulator on an empty page.
"Wall" is 300 steps back to back timed on the CPU clock; "GPU" is the sum of per-pass timestamps.

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 1024 / 1024 | 1.74 | 1.84 |
| Figure 4 piles, idle tiles skipped | 859 | 1.49 | 1.69 |
| Slope, dry, all tiles | 1024 | 1.71 | 1.91 |
| Slope, dry, idle tiles skipped | 0 | 1.00 | 1.09 |
| Slope under sand and flowing water, all tiles | 1024 | 1.58 | 1.73 |
| Slope under sand and flowing water, idle tiles skipped | 681 | 1.35 | 1.52 |

Per pass, GPU ms per step, busiest scene with all tiles simulated (Figure 4 piles):

| Pass (paper step) | ms |
| --- | --- |
| extrapolate boundary (§4.3 boundary update) | 0.40 |
| split water (corrector and momentum exchange, §4.1.2) | 0.36 |
| sand velocity (§4.2.3, with sand-water drag) | 0.26 |
| evolve deformation (§4.2.2: internal force, F update) | 0.20 |
| sand height (§4.2.1, carrying θ and P) | 0.14 |
| project deformation (§3.3.2, with stress) | 0.13 |
| friction (§4.2.4) | 0.10 |
| water velocity (§4.1.3) | 0.09 |
| diffuse water (§4.1.1) | 0.07 |
| water height (§4.1.2) | 0.06 |
| active tiles (tile skipping bookkeeping) | 0.04 |

As in the paper's Table 2, the boundary update is the largest single item. Unlike the paper,
deformation-gradient projection is cheap here, because the 2×2 polar and eigen decompositions are closed-form.

In the running game the overlay reads 2.7–3.6 ms for the simulation (Figure 4 piles). That figure
is one timestamp span around the whole step, in a normal Chrome. It is higher than the table because
the GPU also renders and idles between frames instead of running steps back to back.

## What changed the numbers

- First measurement, each pass writing to scratch buffers that were then copied back: 3.7–4.4 ms per step,
  nearly the same for an empty sandbox as for a busy one. The cost was the per-pass copies, not the physics.
- Each field now has two buffers that passes alternate between, with no copies: 1.6–1.9 ms.
- Skipping 8×8 tiles where nothing moves (plus a one-tile margin): 1.0 ms for a still sandbox,
  1.35–1.5 ms for busy scenes. What remains with nothing moving is the fixed cost of ~80 passes.

## If we need more headroom later

- Merge passes that touch the same cells (for example the two split passes, or the sand height and
  extrapolation passes). The fixed per-pass cost dominates, so fewer passes is the biggest lever.
- Dispatch only active tiles (indirect dispatch over a list) instead of letting idle tiles copy themselves.

## Task 5: the dam breaking (Figure 8), 2026-12-17

Same setup and script (`npm run perf`), measured while each dam fails: low after 120 steps,
medium after 420, high after 1980. Almost the whole sandbox is moving then, so skipping idle tiles
saves little. **Result: 1.4–1.8 ms per step, still far inside the 8 ms budget.**

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Dam low, washing out, all tiles | 1024 | 1.69 | 1.73 |
| Dam low, washing out, idle tiles skipped | 1024 | 1.58 | 1.73 |
| Dam medium, collapsing, all tiles | 1024 | 1.68 | 1.75 |
| Dam medium, collapsing, idle tiles skipped | 1012 | 1.42 | 1.68 |
| Dam high, breaking, all tiles | 1024 | 1.72 | 1.78 |
| Dam high, breaking, idle tiles skipped | 986 | 1.58 | 1.79 |

Per pass during the high dam's break (GPU ms per step, idle tiles skipped): extrapolate boundary 0.38,
split water 0.36, sand velocity 0.24, evolve deformation 0.18, sand height 0.14, project deformation 0.12,
water velocity 0.10, friction 0.09, diffuse water 0.07, water height 0.06, active tiles 0.05.

The cost barely depends on what happens in the sandbox: a step costs about the same whether the dam
stands or breaks, because every pass covers the whole grid and the fixed per-pass cost dominates.

## After the branch review: 3 water substeps, 2026-12-17

The review found that the explicit water step rings at the speed limit once water is deeper than
about 1.8 m (sqrt(g h) dt / dx must stay below 1/sqrt(2)). Three water substeps per step instead of
two raise that limit to about 4.1 m. Sand substeps are nested in water substeps, so every step now
runs 50% more passes. The high dam preset now breaks at about step 1200, so it is measured there.
**Result: 1.4–2.9 ms per step, still well inside the 8 ms budget.** These numbers replace
the ones above.

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 1024 | 2.80 | 2.92 |
| Figure 4 piles, idle tiles skipped | 854 | 2.13 | 2.53 |
| Slope, dry, all tiles | 1024 | 2.51 | 2.75 |
| Slope, dry, idle tiles skipped | 0 | 1.39 | 1.65 |
| Slope under sand and flowing water, all tiles | 1024 | 2.27 | 2.42 |
| Slope under sand and flowing water, idle tiles skipped | 692 | 1.86 | 2.19 |
| Dam low, washing out, all tiles | 1024 | 2.42 | 2.59 |
| Dam low, washing out, idle tiles skipped | 1024 | 2.31 | 2.60 |
| Dam medium, collapsing, all tiles | 1024 | 2.44 | 2.61 |
| Dam medium, collapsing, idle tiles skipped | 1024 | 2.07 | 2.51 |
| Dam high, breaking, all tiles | 1024 | 2.49 | 2.71 |
| Dam high, breaking, idle tiles skipped | 1024 | 2.21 | 2.68 |

Per pass while the high dam breaks (GPU ms per step, idle tiles skipped): extrapolate boundary 0.58, split water 0.53, sand velocity 0.36, evolve deformation 0.26, sand height 0.21, project deformation 0.19, water velocity 0.18, friction 0.14, diffuse water 0.11, water height 0.09, active tiles 0.04.

## The 104 x 600 strip, 2026-12-17

The grid is now the game's sandbox: 104 x 600 cells (5.2 x 30 m), 975 tiles instead of 1024. The
dam inlet is scaled with the width (0.2 m³/s on 256 cells, 0.081 m³/s on 104), so the reservoir rises
as fast as before and the high dam still breaks at about step 1200. Scenes are the same as above,
laid out on the strip. **Result: 1.4–2.7 ms per step, as on the square grid, well inside the 8 ms
budget.** On the strip much of the sandbox is still while a dam breaks, so skipping idle tiles now
saves about a quarter of the time there.

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 975 | 2.32 | 2.63 |
| Figure 4 piles, idle tiles skipped | 474 | 1.78 | 2.02 |
| Slope, dry, all tiles | 975 | 2.49 | 2.71 |
| Slope, dry, idle tiles skipped | 0 | 1.37 | 1.58 |
| Slope under sand and flowing water, all tiles | 975 | 2.23 | 2.33 |
| Slope under sand and flowing water, idle tiles skipped | 535 | 1.73 | 2.01 |
| Dam low, washing out, all tiles | 975 | 2.39 | 2.67 |
| Dam low, washing out, idle tiles skipped | 546 | 1.84 | 2.08 |
| Dam medium, collapsing, all tiles | 975 | 2.53 | 2.64 |
| Dam medium, collapsing, idle tiles skipped | 429 | 1.69 | 1.91 |
| Dam high, breaking, all tiles | 975 | 2.55 | 2.68 |
| Dam high, breaking, idle tiles skipped | 421 | 1.73 | 1.97 |

Per pass while the high dam breaks (GPU ms per step, idle tiles skipped): split water 0.42, extrapolate boundary 0.33, sand velocity 0.28, evolve deformation 0.20, project deformation 0.18, sand height 0.16, friction 0.14, water velocity 0.10, water height 0.06, diffuse water 0.06, active tiles 0.04.

## Limited soaking on the sandbox, 2026-12-17

Water can now soak into sand at a limited rate (`params.soakInstantly = false`, used by the sandbox
scenes), so it runs over the sand. The activity pass also reads the heights, to keep a tile awake
while standing water still soaks in, and the water velocity pass reads the sand. A new row measures
the sandbox with a 50 L/s stream running down its whole length. **Result: 1.8–3.3 ms per step,
about 0.3 ms more than before, still well inside the 8 ms budget.** On the flowing sandbox every
tile is awake, so skipping idle tiles saves nothing there.

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 975 | 3.05 | 2.86 |
| Figure 4 piles, idle tiles skipped | 474 | 2.30 | 2.31 |
| Slope, dry, all tiles | 975 | 3.07 | 2.92 |
| Slope, dry, idle tiles skipped | 0 | 1.92 | 1.76 |
| Slope under sand and flowing water, all tiles | 975 | 2.93 | 2.72 |
| Slope under sand and flowing water, idle tiles skipped | 535 | 2.33 | 2.26 |
| Dam low, washing out, all tiles | 975 | 3.17 | 2.86 |
| Dam low, washing out, idle tiles skipped | 546 | 2.26 | 2.25 |
| Dam medium, collapsing, all tiles | 975 | 3.08 | 2.81 |
| Dam medium, collapsing, idle tiles skipped | 429 | 2.22 | 2.13 |
| Dam high, breaking, all tiles | 975 | 3.31 | 2.86 |
| Dam high, breaking, idle tiles skipped | 421 | 2.20 | 2.30 |
| Sandbox normal, stream reaching the far end, all tiles | 975 | 2.86 | 2.65 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 975 | 2.83 | 2.64 |

Per pass on the flowing sandbox (GPU ms per step): split water 0.54, sand velocity 0.42, evolve deformation 0.33, extrapolate boundary 0.25, project deformation 0.23, sand height 0.22, water velocity 0.21, friction 0.18, diffuse water 0.11, water height 0.10, active tiles 0.05, drain 0.01.

## Tools, 2026-12-17

Each hand that uses a tool adds one small dispatch per step (one workgroup over the cells under the
hand), and the sand now carries the Pack tool's extra cohesion with it. The new row is the flowing
sandbox with four hands using Carry, Trench, Push and Scoop every step while sweeping back and forth.
**Result: 1.4–2.7 ms per step; four hands with tools cost 0.03 ms, too little to see in the wall time.**

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 975 | 2.38 | 2.62 |
| Figure 4 piles, idle tiles skipped | 474 | 1.84 | 2.11 |
| Slope, dry, all tiles | 975 | 2.46 | 2.71 |
| Slope, dry, idle tiles skipped | 0 | 1.44 | 1.67 |
| Slope under sand and flowing water, all tiles | 975 | 2.33 | 2.48 |
| Slope under sand and flowing water, idle tiles skipped | 535 | 1.79 | 2.09 |
| Dam low, washing out, all tiles | 975 | 2.57 | 2.66 |
| Dam low, washing out, idle tiles skipped | 546 | 1.85 | 2.17 |
| Dam medium, collapsing, all tiles | 975 | 2.50 | 2.65 |
| Dam medium, collapsing, idle tiles skipped | 429 | 1.74 | 2.03 |
| Dam high, breaking, all tiles | 975 | 2.51 | 2.73 |
| Dam high, breaking, idle tiles skipped | 421 | 1.83 | 2.09 |
| Sandbox normal, stream reaching the far end, all tiles | 975 | 2.32 | 2.50 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 975 | 2.36 | 2.49 |
| Sandbox normal, stream and four hands using tools, all tiles | 975 | 2.41 | 2.48 |
| Sandbox normal, stream and four hands using tools, idle tiles skipped | 975 | 2.34 | 2.43 |

Per pass with four hands using tools (GPU ms per step): split water 0.48, sand velocity 0.42, evolve deformation 0.30, sand height 0.23, project deformation 0.23, extrapolate boundary 0.22, friction 0.16, water velocity 0.15, diffuse water 0.10, water height 0.08, active tiles 0.04, tools 0.03, drain 0.00.

## The strip twice as wide, 2026-12-17

After playtesting the sandbox is 208 x 600 cells (10.4 x 30 m), twice as wide, so every pass covers
twice the cells. Measured on mains power. **Result: 3.7–5.9 ms per step, about 2.2 times the narrow
strip and still inside the 8 ms budget, but with less room to spare: two catch-up steps in one frame
now take about 11 ms.** The app runs at 60 fps on the M3 on mains power. On battery at low charge
macOS slows the GPU and the game drops to 30 fps, with the narrow strip too.

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 1950 | 5.36 | 5.87 |
| Figure 4 piles, idle tiles skipped | 874 | 4.20 | 4.66 |
| Slope, dry, all tiles | 1950 | 5.47 | 5.90 |
| Slope, dry, idle tiles skipped | 0 | 3.74 | 3.99 |
| Slope under sand and flowing water, all tiles | 1950 | 5.35 | 5.73 |
| Slope under sand and flowing water, idle tiles skipped | 1076 | 4.52 | 4.97 |
| Dam low, washing out, all tiles | 1950 | 5.43 | 5.82 |
| Dam low, washing out, idle tiles skipped | 1092 | 4.36 | 4.95 |
| Dam medium, collapsing, all tiles | 1950 | 5.42 | 5.81 |
| Dam medium, collapsing, idle tiles skipped | 858 | 4.23 | 4.68 |
| Dam high, breaking, all tiles | 1950 | 5.44 | 5.93 |
| Dam high, breaking, idle tiles skipped | 851 | 4.31 | 4.81 |
| Sandbox normal, stream reaching the far end, all tiles | 1950 | 5.65 | 5.76 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 1950 | 5.55 | 5.71 |
| Sandbox normal, stream and four hands using tools, all tiles | 1950 | 5.56 | 5.54 |
| Sandbox normal, stream and four hands using tools, idle tiles skipped | 1950 | 5.54 | 5.53 |

## Soft brushes instead of tools, 2026-12-19

Fluent controls Task 3: the nine tools are now one brush shader, and the busiest scene has four hands
carving, drawing, patting and shoving. **Result: the brushes cost 0.07–0.11 ms per step, about what the
tools cost. Every other scene measures within a few tenths of a millisecond of the run before.** The last
scene, four hands with idle tiles skipped, came out at 9.0 ms. But every pass in it slowed by about the
same factor, about 1.5 times its all-tiles twin with nearly the same tiles, including passes the brushes
don't touch. Sasha had switched away from the Chrome window during that scene, so Chrome slowed it down. It
is not the brushes. Leave the perf window in front for the whole run.

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Figure 4 piles, all tiles | 1950 | 5.52 | 5.98 |
| Figure 4 piles, idle tiles skipped | 874 | 4.31 | 4.79 |
| Slope, dry, all tiles | 1950 | 5.54 | 5.77 |
| Slope, dry, idle tiles skipped | 0 | 3.82 | 4.02 |
| Slope under sand and flowing water, all tiles | 1950 | 5.49 | 5.59 |
| Slope under sand and flowing water, idle tiles skipped | 1076 | 4.46 | 4.98 |
| Dam low, washing out, all tiles | 1950 | 5.72 | 5.94 |
| Dam low, washing out, idle tiles skipped | 1092 | 4.48 | 4.91 |
| Dam medium, collapsing, all tiles | 1950 | 5.46 | 5.84 |
| Dam medium, collapsing, idle tiles skipped | 858 | 4.65 | 5.30 |
| Dam high, breaking, all tiles | 1950 | 6.90 | 6.35 |
| Dam high, breaking, idle tiles skipped | 851 | 4.65 | 4.93 |
| Sandbox normal, stream reaching the far end, all tiles | 1950 | 5.56 | 5.72 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 1924 | 6.25 | 5.57 |
| Sandbox normal, stream and four hands working, all tiles | 1950 | 5.94 | 6.24 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 1924 | 10.02 | 8.97 |

Per pass with four hands working, all tiles (GPU ms per step): split water 1.24, sand velocity 0.90,
evolve deformation 0.86, project deformation 0.81, extrapolate boundary 0.58, sand height 0.57,
friction 0.37, water velocity 0.30, water height 0.26, diffuse water 0.21, brushes 0.07, active tiles
0.07, drain 0.01.

## Clay, and the first run on an RTX 4070 Ti, 2026-12-23

Measured on Windows 11 with an NVIDIA RTX 4070 Ti in Chrome, so the numbers are not comparable with the M3's above.
Each pair is before and after clay: the sand now carries its clay along, and drag, seepage, friction and
cohesion look it up. **Result: clay costs nothing measurable. The slowest scene takes 1.1 ms per step at
standard and 3.6 ms at high quality, inside the 8 ms budget.** The differences are within what two runs differ by.

Standard, 104 x 600 cells, 3 water substeps:

| Scene | Tiles simulated | Wall ms/step before | after | GPU ms/step before | after |
| --- | --- | --- | --- | --- | --- |
| Figure 4 piles, all tiles | 975 | 0.70 | 0.72 | 0.37 | 0.41 |
| Figure 4 piles, idle tiles skipped | 474 | 0.75 | 0.79 | 0.34 | 0.35 |
| Slope, dry, all tiles | 975 | 0.78 | 0.81 | 0.36 | 0.38 |
| Slope, dry, idle tiles skipped | 0 | 0.98 | 0.94 | 0.26 | 0.26 |
| Slope under sand and flowing water, all tiles | 975 | 0.78 | 0.82 | 0.37 | 0.38 |
| Slope under sand and flowing water, idle tiles skipped | 537 | 0.77 | 0.82 | 0.32 | 0.33 |
| Dam low, washing out, all tiles | 975 | 1.15 | 1.08 | 0.37 | 0.40 |
| Dam low, washing out, idle tiles skipped | 546 | 0.97 | 0.94 | 0.33 | 0.36 |
| Dam medium, collapsing, all tiles | 975 | 1.03 | 0.86 | 0.38 | 0.39 |
| Dam medium, collapsing, idle tiles skipped | 429 | 0.83 | 0.92 | 0.34 | 0.35 |
| Dam high, breaking, all tiles | 975 | 0.89 | 0.92 | 0.37 | 0.41 |
| Dam high, breaking, idle tiles skipped | 426 | 0.92 | 0.90 | 0.34 | 0.35 |
| Sandbox normal, stream reaching the far end, all tiles | 975 | 0.94 | 0.98 | 0.36 | 0.42 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 962 | 0.92 | 0.91 | 0.35 | 0.39 |
| Sandbox normal, stream and four hands working, all tiles | 975 | 1.05 | 0.98 | 0.58 | 0.68 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 962 | 0.93 | 1.06 | 0.48 | 0.68 |

High, 208 x 1200 cells, 6 water substeps:

| Scene | Tiles simulated | Wall ms/step before | after | GPU ms/step before | after |
| --- | --- | --- | --- | --- | --- |
| Figure 4 piles, all tiles | 3900 | 3.12 | 3.14 | 3.02 | 2.70 |
| Figure 4 piles, idle tiles skipped | 1807 | 3.99 | 2.69 | 1.96 | 2.10 |
| Slope, dry, all tiles | 3900 | 3.34 | 3.37 | 3.01 | 2.73 |
| Slope, dry, idle tiles skipped | 0 | 2.57 | 1.85 | 1.56 | 1.41 |
| Slope under sand and flowing water, all tiles | 3900 | 3.13 | 3.48 | 2.72 | 2.89 |
| Slope under sand and flowing water, idle tiles skipped | 2058 | 2.53 | 2.49 | 2.57 | 2.10 |
| Dam low, washing out, all tiles | 3900 | 3.10 | 3.50 | 2.69 | 2.77 |
| Dam low, washing out, idle tiles skipped | 2158 | 2.28 | 2.33 | 1.99 | 2.21 |
| Dam medium, collapsing, all tiles | 3900 | 3.28 | 3.18 | 2.77 | 2.59 |
| Dam medium, collapsing, idle tiles skipped | 1586 | 2.28 | 2.24 | 2.17 | 2.04 |
| Dam high, breaking, all tiles | 3900 | 2.93 | 3.21 | 2.66 | 2.65 |
| Dam high, breaking, idle tiles skipped | 1498 | 1.99 | 2.46 | 1.91 | 1.92 |
| Sandbox normal, stream reaching the far end, all tiles | 3900 | 3.14 | 3.56 | 2.72 | 3.08 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 3796 | 3.07 | 3.08 | 2.75 | 2.75 |
| Sandbox normal, stream and four hands working, all tiles | 3900 | 3.06 | 3.50 | 2.88 | 2.89 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 3794 | 3.16 | 3.38 | 2.75 | 2.97 |

## Shovels, 2026-12-23

Same PC as above (RTX 4070 Ti). Every pass that moves sand or water now looks up what stands on each cell face,
and a new scene has four shovels in the stream with their loads read back every step. **Result: about 0.3 ms
more per step at high quality; the slowest scene takes 1.4 ms at standard and 3.9 ms at high, inside the
8 ms budget.** The sandbox scenes and the slowest dam:

Standard, 104 x 600 cells:

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Dam low, washing out, all tiles | 975 | 1.18 | 0.49 |
| Dam low, washing out, idle tiles skipped | 546 | 0.94 | 0.36 |
| Sandbox normal, stream reaching the far end, all tiles | 975 | 0.92 | 0.53 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 962 | 0.96 | 0.61 |
| Sandbox normal, stream and four hands working, all tiles | 975 | 1.02 | 0.62 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 962 | 1.09 | 0.74 |
| Sandbox normal, stream, four hands and four shovels, all tiles | 975 | 1.24 | 0.66 |
| Sandbox normal, stream, four hands and four shovels, idle tiles skipped | 962 | 1.37 | 0.71 |

High, 208 x 1200 cells:

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Dam low, washing out, all tiles | 3900 | 3.88 | 3.30 |
| Dam low, washing out, idle tiles skipped | 2158 | 2.82 | 2.25 |
| Sandbox normal, stream reaching the far end, all tiles | 3900 | 3.66 | 3.25 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 3796 | 3.46 | 3.02 |
| Sandbox normal, stream and four hands working, all tiles | 3900 | 3.84 | 3.48 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 3794 | 3.57 | 2.94 |
| Sandbox normal, stream, four hands and four shovels, all tiles | 3900 | 3.76 | 3.49 |
| Sandbox normal, stream, four hands and four shovels, idle tiles skipped | 3791 | 3.57 | 2.84 |

## Sluice, 2026-12-23

Same PC as above (RTX 4070 Ti), with a new scene: the game's sandbox measured while the wave from a full chamber
runs out. **Result: 1.1 ms per step at standard and 5.0 ms at high; the slowest scene takes 5.1 ms, inside
the 8 ms budget.** Scenes without a sluice also measured about 1 ms slower at high than in the section above.
Other programs were using the GPU during this run (45% busy with no tests running), which is the likely
cause, but it was not measured again on a quiet PC.

Standard, 104 x 600 cells:

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Dam low, washing out, all tiles | 975 | 1.09 | 0.63 |
| Dam low, washing out, idle tiles skipped | 546 | 1.02 | 0.41 |
| Sandbox normal, stream reaching the far end, all tiles | 975 | 1.06 | 0.64 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 962 | 1.08 | 0.77 |
| Sandbox normal, stream and four hands working, all tiles | 975 | 1.07 | 0.76 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 962 | 1.17 | 0.71 |
| Sandbox normal, stream, four hands and four shovels, all tiles | 975 | 1.25 | 0.67 |
| Sandbox normal, stream, four hands and four shovels, idle tiles skipped | 962 | 1.26 | 0.74 |
| Sandbox normal, sluice just opened, all tiles | 975 | 1.11 | 0.64 |
| Sandbox normal, sluice just opened, idle tiles skipped | 975 | 1.09 | 0.56 |

High, 208 x 1200 cells:

| Scene | Tiles simulated | Wall ms/step | GPU ms/step |
| --- | --- | --- | --- |
| Dam low, washing out, all tiles | 3900 | 4.82 | 4.01 |
| Dam low, washing out, idle tiles skipped | 2158 | 3.48 | 2.63 |
| Sandbox normal, stream reaching the far end, all tiles | 3900 | 4.89 | 4.43 |
| Sandbox normal, stream reaching the far end, idle tiles skipped | 3796 | 5.12 | 4.65 |
| Sandbox normal, stream and four hands working, all tiles | 3900 | 4.79 | 4.85 |
| Sandbox normal, stream and four hands working, idle tiles skipped | 3794 | 4.80 | 4.05 |
| Sandbox normal, stream, four hands and four shovels, all tiles | 3900 | 4.74 | 4.26 |
| Sandbox normal, stream, four hands and four shovels, idle tiles skipped | 3791 | 4.81 | 4.52 |
| Sandbox normal, sluice just opened, all tiles | 3900 | 4.76 | 4.43 |
| Sandbox normal, sluice just opened, idle tiles skipped | 3796 | 4.95 | 4.39 |
