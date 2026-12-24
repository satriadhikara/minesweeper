<img src="assets/icon.svg" width="64" height="64" alt="">

# Minesweeper

First-person Minesweeper in head-high grass. You have a scythe, and ten of the plots explode.

Written in TypeScript and raw WebGPU, with no engine. The terrain, grass, clouds, props and sounds are all generated in code.

## Run it

```sh
pnpm install
pnpm dev
```

Needs a browser with WebGPU, plus a mouse and keyboard. `pnpm build` writes a static site to `dist`. `pnpm test` checks the rules, walking and aiming.

## How to play

Pick a plot from the sky. The first cut is always safe and opens a clearing, and you drop into it.

| Input | Action |
| --- | --- |
| Click | Cut the plot you are aiming at |
| Click a number | Cut all its unflagged neighbors, once it has enough flags around it |
| Right click | Plant or remove a flag |
| W A S D, Shift | Walk, run |
| Tab | Rise to the sky, or drop back down. Click any open plot to land there |
| Esc | Pause and settings |

Uncut grass blocks your way. Flagged plots can be walked through.

## Code

| File | Role |
| --- | --- |
| `src/board.ts` | Minesweeper rules, independent of everything else |
| `src/game.ts` | Game flow, camera moves, scythe and prop animation |
| `src/player.ts` | Walking, collision and aiming |
| `src/renderer.ts` | WebGPU setup and the render passes |
| `src/shaders/` | WGSL for grass, world, clouds, props, particles and post-processing |
| `src/mesh.ts`, `src/terrain.ts` | Generated geometry and noise |
| `src/effects.ts`, `src/audio.ts` | Explosions, dust and synthesized sound |

Created in [T3 Code](https://t3.codes).
