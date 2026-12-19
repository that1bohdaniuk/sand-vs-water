# Sand vs Water: game design

Approved 2026-12-17. Gameplay section revised and approved 2026-12-17.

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

1. **Build, 60 s.** Sand team shapes dams, spillways and lakes. Water team plans.
2. **Flood, 180 s.** Water team brings water from the tap and attacks. Sand team patches, digs and falls back.
3. **Result.** Water team wins if 50 liters cross the far end. Otherwise sand team wins. Teams then swap sides.

**The hand.** Your mouse pointer is where you want to go. The hand is a physics object that chases it at about 4.5 m/s, the running speed of a 10–12 year old, with limited acceleration, so crossing the sandbox takes about 7 s. The camera follows your hand, with a minimap of the whole sandbox along the edge.

| Tool | Team | What it does | Why you would pick it |
| --- | --- | --- | --- |
| Carry | Sand | Dig a handful, move, drop it | The only way to move sand far; slow and small |
| Shove | Sand | Bulldoze sand along the ground | Fast and in bulk, but only nearby and messy |
| Trench | Sand | Drag a line; sand piles up on both sides | A channel and its banks in one stroke |
| Pack | Sand | Press a patch to raise its cohesion | Same sand, much harder to erode |
| Wet | Sand | Splash a scoop of water from a puddle | A little water makes sand sticky; too much collapses it |
| Fill | Water | Hold the hand at the tap | The only source of new water |
| Scoop | Water | Lift water from any puddle and carry it | Reuse water that broke through the first dam |
| Push | Water | Drag through water to shove it | Steer a stream into a weak spot |
| Splash | Water | Throw carried water at a spot | Soak one patch of a wall until it gives |

**Rules that make strategy matter**

- Sand is never created. Every wall leaves a hole somewhere, and digging near your own dam weakens it.
- The water hand cannot touch sand. Water breaks sand only through the physics.
- Saturation shows as darker sand, so the sand team can read where a wall is about to fail.
- One hand cannot cover 30 m, so each team has to split up and choose what to defend or attack.
- The slope is a difficulty setting: easy 10 cm, normal 30 cm, hard 60 cm of drop over 30 m.

## Approaches

Picked: browser with TypeScript + WebGPU, because it suits Claude Code best and still gives GPU-speed simulation. Godot 4 + C# (some editor work, friends install a build) and Unity + C# (a lot of editor work, hard for Claude to test) were the alternatives. Pure C++ was ruled out.

## Technical design

One player's browser hosts the match and runs the only real simulation. Friends send their inputs to it and receive the sandbox state back.

**Simulation**

- The baseline is the full model from the paper. Any simplification is made later, against measurements from this version.
- Height fields on a 104 × 600 grid of 5 cm cells (5.2 × 30 m) in WGSL compute shaders: ground, sand, free water, water inside sand.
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
5. **Dig and dump.** Check: you build a dam, it starts failing, and you save it by digging a side channel. This is the most important gameplay test.
6. **The game loop, one computer.** Characters, tap, bottle, timers, win condition. Check: a full round is fun while switching teams yourself.
7. **Multiplayer.** Check: you on the Mac and a friend on Windows see the same dam break.
8. **Polish.** Better water and wet sand visuals, sound.

## Risks and open choices

The biggest risk is that the full model doesn't hold 60 fps on the M3, or is unstable in WebGPU. Stage 3 measures this before any gameplay or multiplayer work. If it misses the budget, we profile first (in the paper, deformation gradient projection and boundary updates take over 70% of the time), then choose what to simplify.

- If the host switches to another browser tab, the browser throttles it and the match freezes. The host has to keep the game in front.
- A height field can't represent tunnels or overhangs, so digging under a wall won't be possible.

**Starting choices**

- 2v2, tilted top-down camera, small simple characters
- 60 s build phase, 180 s flood, teams swap after each round
- Both teams can dig and dump, only sand team can pack
- Water team can't touch anything during the build phase

**Left to Claude Code:** libraries, file structure, shader details, art style within flat colors, exact physics constants.