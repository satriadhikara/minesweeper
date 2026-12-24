<img src="assets/icon.svg" width="64" height="64" alt="">

# Minesweeper

First-person Minesweeper in head-high grass. You have a scythe, and ten of the plots explode.

Written in TypeScript and raw WebGPU, with no engine. The terrain, grass, clouds, props and sounds are all generated in code.

## Run it

```sh
pnpm install
pnpm dev
```

Needs a browser with WebGPU. It plays with a mouse and keyboard, or by touch on phones and tablets. `pnpm build` writes a static site to `.cloudflare/output`. `pnpm test` checks the rules, walking, aiming and physics.

`pnpm run deploy` publishes it to Cloudflare Workers, at the domain set in `cloudflare.config.ts`.

## How to play

Pick a plot from the sky. The first cut is always safe and opens a clearing, and you drop into it.

| Input | Action |
| --- | --- |
| Click | Cut the plot you are aiming at |
| Click a number | Cut all its unflagged neighbors, once it has enough flags around it |
| Right click | Plant or remove a flag |
| W A S D, Shift | Walk, run |
| Tab | Rise to the sky, or drop back down. Click any open plot to land there |
| Esc | Pause, settings and the menu |

On a touch screen (phones play in landscape, with rotation lock on or off):

| Input | Action |
| --- | --- |
| Tap a plot in the sky | Cut it or land on it. Slide before lifting to change plots |
| Left thumb | Walk. Push past the ring to run |
| Right thumb | Look around |
| Cut, Flag | Act on the plot at the center dot |
| Sky, Land, Pause | Rise, drop back down, pause, settings and the menu |

Uncut grass blocks your way. Flagged plots can be walked through.

## Code

| File | Role |
| --- | --- |
| `src/board.ts` | Minesweeper rules, independent of everything else |
| `src/game.ts` | Game flow, camera moves, scythe and prop animation |
| `src/touch.ts` | Thumb stick, looking and tapping on touch screens |
| `src/player.ts` | Walking, collision and aiming |
| `src/physics.ts` | Flags and signs as simulated bodies: throws, springy poles, cloth, blasts |
| `src/renderer.ts` | WebGPU setup and the render passes |
| `src/shaders/` | WGSL for grass, props, particles and post-processing |
| `src/shaders/land.wgsl` | Mountains and islands: heights, erosion, sun shadows and tree placement, baked at load |
| `src/shaders/skybake.wgsl` | Atmosphere and volumetric clouds, baked at load |
| `src/shaders/trees.wgsl` | Tree portraits grown at load, and the forest drawn with them |
| `src/mesh.ts`, `src/terrain.ts` | Generated geometry and noise |
| `src/effects.ts`, `src/audio.ts` | Explosions, dust and synthesized sound |

Created in [T3 Code](https://t3.codes).
