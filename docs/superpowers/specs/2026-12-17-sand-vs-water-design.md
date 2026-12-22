# Sand vs Water: game design

Approved 2026-12-17. Gameplay section revised and approved 2026-12-17; controls redesigned and approved 2026-12-19; targets, waves, clay, shovel and sluice added 2026-12-22.

## Why

We're recreating a game played in a sandbox after rain: one team carries water up to break through, the other holds it back with sand. It's a side project for playing with friends, so when realism and fun conflict, fun wins.

**Goals**

- Players can execute strategies they invent themselves, such as a big dam with offloading channels that take stress off its weak spots.
- Sand and water behave believably, based on [Su et al. 2023](https://doi.org/10.1145/3610548.3618159).
- 60 fps on the weakest machine, a Mac with M3.
- Claude Code writes nearly all of the code.

**Not in the first version:** matchmaking, accounts, phones, multiple maps, progression.

**It has failed if** it looks realistic but only one strategy wins, or it lags, or friends need technical help to join.

## How a round plays

The sandbox is a 5 × 30 m strip of damp sand, as after rain, with a tap off the top end. Each player is a floating hand. Sand team holds the water back with the sand that is already there; water team carries water from the tap and steers it down. All numbers are starting values to tune in playtests.

1. **Build, 120 s.** Sand team shapes dams, spillways and lakes. Water team plans.
2. **Flood, 180 s.** Three waves of 50 s, each stronger than the last, with 15 s lulls between them for repairs.
3. **Result.** The map has three targets: a field, a well and a house. Water team wins by ruining two of them. Otherwise sand team wins. Teams then swap sides.

**The hand.** The hand's body chases your pointer at about 4.5 m/s, the running speed of a 10–12 year old, so crossing the sandbox takes about 7 s. Within arm's reach (0.6 m) of the body, the fingertip *is* your pointer and follows it instantly, so fine work feels direct. A soft ring shows the reach. The camera follows the body, with a minimap of the whole sandbox along the edge.

| Input | Standing still | While dragging |
| --- | --- | --- |
| Left | Grab: a ball of sand or water grows in your hand | Carve: a channel follows the stroke, spoil goes into the ball, then onto the banks once it is full |
| Right | Pour a stream | Draw: sand lands as a ridge along the smoothed stroke, higher the longer you hold; water pours in a line |
| Shift + Left | Pat: smooth and pack | Flatten toward the height where the stroke started, packing as it goes |
| Shift + Right | — | Shove sand or push water along the stroke |
| Flick, then release | — | Throw the ball: water splashes, sand lands in a clump |

Both teams use the same controls; the material under the fingertip decides what happens. The water hand grabs only water and never carves, pats or shoves sand. The sand team wets a wall by grabbing a little water and pouring it on sand.

**Two kinds of action.** Creational actions take and place material: left and right button. Physical actions apply force: the same buttons with Shift. There is no destruction class, because breaking a wall is what happens when force beats support. Special items are picked up in the world, never chosen from a menu.

| Item | Team | How it works |
| --- | --- | --- |
| Clay | Sand | Two small patches in the bed. Dug and placed like sand, but three times slower. Sticky and almost watertight |
| Shovel | Sand | Four on the map. Planted upright, it holds back sand and water, and tips over under too much load |
| Sluice | Water | A gate at the top with a side spring filling behind it. Opens once per round, and waiting longer makes a bigger wave |

**Targets**

| Target | Distance from the top | Ruined when |
| --- | --- | --- |
| Field | 14 m, left side | More than half of it is under 3 cm of water for 3 s |
| Well | 21 m, right side | 20 liters have run into it |
| House | 28 m, middle | Average water depth on it is above 5 cm for 3 s |

A ruined target stays ruined. Players can build around a target but not on it.

**How the controls feel**

- Holding a button starts slow and ramps to full flow over about 1 s: tap for a pinch, hold for a stream.
- Brushes have a soft falloff, and strength follows drag speed, so shapes come out with natural slopes.
- Carving through your own wall cuts a gap; pouring sand across a channel plugs it.
- A ghost of the ridge shows under the pointer before you pour.
- No error states, timers or cooldowns: a full ball just stops growing, and you can see it is full.

**Rules that make strategy matter**

- Sand is never created. Every wall leaves a hole somewhere, and digging near your own dam weakens it.
- The water hand cannot touch sand. Water breaks sand only through the physics.
- Saturation shows as darker sand. When sand next to water passes the soaked threshold, that spot pulses on the minimap with a sound.
- The source at the top runs in three growing waves (30, 40 and 50 L/s, 5 L/s in the lulls), so pressure rises toward the end.
- One hand cannot cover 30 m, so each team has to split up and choose what to defend or attack.
- The slope is a difficulty setting: easy 10 cm, normal 30 cm, hard 60 cm of drop over 30 m.

## Approaches

Picked: browser with TypeScript + WebGPU, because it suits Claude Code best and still gives GPU-speed simulation. Godot 4 + C# (some editor work, friends install a build) and Unity + C# (a lot of editor work, hard for Claude to test) were the alternatives. Pure C++ was ruled out.

## Technical design

One player's browser hosts the match and runs the only real simulation. Friends send their inputs to it and receive the sandbox state back.

**Simulation**

- The baseline is the full model from the paper. Any simplification is made later, against measurements from this version.
- Height fields on a 5.2 × 30 m grid, 104 × 600 cells of 5 cm at standard quality or 208 × 1200 cells of 2.5 cm at high quality, in WGSL compute shaders: ground, sand, free water, water inside sand.
- The paper's terrain is static. Here the diggable layer is sand, deep enough to cut channels into.
- Water uses the two-layer shallow water equations (§3.2).
- Sand uses the shallow sand equations with external friction, Drucker-Prager elastoplastic internal force and saturation-dependent cohesion (§3.3).
- Erosion and seepage come from diffusion and momentum exchange between sand and water (§3.4). There is no separate erosion rule.

**Performance on M3, in Chrome**

- 16.7 ms per frame in total. Simulation gets at most 8 ms.
- Simulation data stays on the GPU. Readbacks are small and asynchronous.
- Only tiles where something is moving are simulated.
- Rendering interpolates the coarse grid so it looks smooth.
- A debug overlay shows fps and time per pass from the first week.

**Multiplayer**

- WebRTC data channels, with a tiny signaling server only to connect players. A relay is added if some home networks block direct connections.
- The host sends compressed changes to the height fields 15–20 times per second. Clients interpolate between them.
- Joining is a link with a room code.

## Build order

Each stage ends with something you can try yourself, and we don't start the next one until its check passes.

1. **Water on a slope.** Check: click to pour, water runs downhill and pools, 60 fps on the M3, no water appears or vanishes.
2. **Sand with friction and water coupling.** Check: water soaks into sand and flow moves sand.
3. **Elastoplasticity and saturation.** Check: sand piles at different saturations behave like the paper's Figure 4. Measure frame time on the M3 here, against the 8 ms budget.
4. **A dam.** Check: it seeps and breaks like the paper's Figure 8.
5. **The long sandbox and the hand.** Check: still 60 fps, and crossing the sandbox takes about 7 s.
6. **Tools.** Check: you build a dam, it starts failing, and you save it with a spillway and a packed patch.
7. **The game loop, one computer.** Check: a full round is fun while switching teams yourself.
8. **Targets, waves, clay, shovel and sluice.** Check: three full rounds where the choice of what to save or attack changed the result.
9. **Multiplayer.** Check: you and a friend on another computer see the same dam break.
10. **Polish.** Better water and wet sand visuals, sound.

## Risks and open choices

The biggest risk is that the full model doesn't hold 60 fps on the M3, or is unstable in WebGPU. Stage 3 measures this before any gameplay or multiplayer work. If it misses the budget, we profile first (in the paper, deformation gradient projection and boundary updates take over 70% of the time), then choose what to simplify.

- If the host switches to another browser tab, the browser throttles it and the match freezes. The host has to keep the game in front.
- A height field can't represent tunnels or overhangs, so digging under a wall won't be possible.

**Starting choices**

- 2v2, tilted top-down camera, small simple characters
- 120 s build phase, 180 s flood, teams swap after each round
- Target positions and ruin limits, clay amount, shovel strength
- Water team can't touch anything during the build phase

**Left to Claude Code:** libraries, file structure, shader details, art style within flat colors, exact physics constants.
