# Playtests

## How to play a test round

Run `npm run dev` in the project folder and open http://localhost:5173. Choose Normal. Tab switches
between the four hands, so one person can play both teams. A round lasts at most 5 minutes. On the
result screen press "Copy summary" (it shows for 20 seconds). After the third round one copy holds
all three, as long as the page was not reloaded.

Things to try:

- **Targets**: let water reach the field, the well and the house. Two ruined and water wins.
- **Clay** (terracotta patches at the sides): build one wall of sand and one of clay, and compare.
- **Shovels** (rack at the left, just below the field): left click takes one, drag with right to
  plant it. Prop up a dam that has started to slide, then switch to water and try to push it over.
- **Sluice** (top end): as a water hand, hold Shift + right at the gate for a second. Open it early
  in one round and late in the next.

Questions: did either team feel hopeless? Did anything go unused?

## Rounds

None yet. Paste the summaries here, with your comments.

## Choices the plan left open

These are the places where the build had to pick something. Each can be changed.

- One full ball of water (50 L) poured into the well ruins it at once, since its limit is 20 L. The
  plan keeps only sand off the targets.
- Sand thrown at a target or into the sluice's chamber lands beside it.
- The source pours nothing while the sand team builds.
- A clay wall's leak is measured as the extra water a pond pushes through, because the wall's own
  damp drains out either way.
- Clay seeps a fixed share of what sand does, and its patches lie 0.3 m from the sides.
- A shovel stands 0.4 m above the sand's surface where it is planted, and only what pushes above
  that surface counts towards tipping it.
- A shovel is planted when the right button is let go, at the point where it was pressed.
- Two shovels may stand end to end or cross near their tips, but not middle on blade.
- Water does not seep past a shovel, and water hands cannot take shovels.
- The sluice's chamber starts empty, so opened in roughly the first 75 seconds the basin runs back
  into it instead of a wave coming out.
- Water hands may pour water into the chamber to fill it faster.
- The gate opens for any water hand within 0.3 m of it.
- The summary has no breach alerts, because those were removed on 2026-12-19.
- The result shows for 20 seconds instead of 6, and one copy holds every round since the page loaded.
