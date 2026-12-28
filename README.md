<div align="center">
  <img src="assets/icon.svg" alt="Minesweeper logo" width="80" height="80" />

  <h1>Minesweeper</h1>

  <p>
    First-person Minesweeper in head-high grass, built from scratch with TypeScript and raw WebGPU, with a WebGL 2 fallback.
  </p>

  <p>
    <a href="https://minesweeper.satriadhikara.com"><img src="https://img.shields.io/badge/play-live%20demo-1d3a1c?style=flat-square" alt="Live Demo" /></a>
    <img src="https://img.shields.io/badge/TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/WebGPU-WGSL-005a9c?style=flat-square" alt="WebGPU" />
    <img src="https://img.shields.io/badge/Bun-1.5-14151a?style=flat-square&logo=bun&logoColor=white" alt="Bun" />
    <img src="https://img.shields.io/badge/Cloudflare-Workers-f38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
  </p>

  <p>
    <a href="https://minesweeper.satriadhikara.com">Live Demo</a>
    ·
    <a href="https://github.com/satriadhikara/minesweeper/issues">Report Bug</a>
    ·
    <a href="https://github.com/satriadhikara/minesweeper/issues">Request Feature</a>
  </p>

  <img src="docs/screenshots/ground.jpg" alt="Standing in the cleared grass with a scythe, facing numbered signs and red flags" width="100%" />
</div>

---

## Table of Contents

- [About](#about)
- [Screenshots](#screenshots)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Browser Support](#browser-support)
- [Getting Started](#getting-started)
- [Controls](#controls)
- [Project Structure](#project-structure)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [Acknowledgments](#acknowledgments)

## About

**Minesweeper** reimagines classic 9×9 Minesweeper (10 bombs) as a first-person experience on a coastal clifftop. You start in the sky to pick your opening plot, drop into the clearing with a scythe, and work through head-high grass on foot.

There is no game engine and no external 3D models, textures, or audio files—the terrain, grass, clouds, forest, props, physics, and soundscape are all generated procedurally in code.

## Screenshots

| Pick a plot from the sky | Read the field |
| --- | --- |
| ![Main menu over the uncut 9 by 9 field](docs/screenshots/menu.jpg) | ![The field from above, with number signs and flags](docs/screenshots/sky.jpg) |

Hit a bomb and all ten go off:

![A bomb exploding in the grass, throwing sparks, dirt and smoke](docs/screenshots/blast.jpg)

## Features

- **Raw WebGPU Renderer** — Custom WGSL pipelines with HDR rendering, 4× MSAA, shadow mapping, adaptive exposure, bloom, light shafts, motion blur, shockwave distortion, and ACES tonemapping. Desktops add ambient occlusion and soft smoke.
- **WebGL 2 Fallback** — Browsers without WebGPU get the same scene from the same renderer and shaders, loaded only when needed.
- **Load-Time World Baking** — Eroded mountains and islands, atmospheric scattering with raymarched volumetric clouds, and 16 procedural tree portraits grown leaf-by-leaf into a texture atlas.
- **Interactive Grass & Physics** — Instanced grass blades that part around the player, fall in cutting waves, and char around blast craters; Verlet cloth flags, ballistic flag throws, springy poles, and blast-torn number signs.
- **Procedural Web Audio** — Wind, footsteps, scythe swings, spreading grass cuts, flag planting, reverb-tailed explosions, and victory chords synthesized at runtime.
- **Desktop & Mobile Input** — Automatic switching between mouse/keyboard and touch controls, forced landscape mode on upright phones (even with rotation lock enabled), a lighter mobile rendering profile, and adaptive resolution scaling.
- **Quality of Life** — Local best-time tracking, configurable look speed / graphics quality / audio settings, and `prefers-reduced-motion` support.

## Tech Stack

- **Language:** [TypeScript](https://www.typescriptlang.org/)
- **Graphics:** [WebGPU](https://www.w3.org/TR/webgpu/) & WGSL shaders (zero engine dependencies), translated to GLSL with [naga](https://github.com/gfx-rs/wgpu/tree/trunk/naga) for WebGL 2
- **Audio:** Web Audio API (fully synthesized)
- **Tooling:** [Bun](https://bun.com/) for packages, dev server, bundling, type checking, linting, formatting, and tests
- **Deployment:** [Cloudflare Workers](https://developers.cloudflare.com/workers/) (`cf`)

## Browser Support

Minesweeper uses **WebGPU** where it can:

| Platform | Browsers with WebGPU |
| --- | --- |
| Desktop | Current Chrome, Edge, or Safari with WebGPU enabled |
| iOS | Safari on iOS 26 or later |
| Android | Current Chrome with WebGPU support |

Elsewhere it falls back to **WebGL 2** with the `EXT_color_buffer_float` extension. Add `?webgl` to the address to try the fallback in any browser.

## Getting Started

### Prerequisites

- [Bun](https://bun.com/) 1.5 or later
- A browser with WebGPU or WebGL 2
- [naga](https://crates.io/crates/naga-cli), only to change shaders: `cargo install naga-cli`

### Installation

```sh
git clone https://github.com/satriadhikara/minesweeper.git
cd minesweeper
bun install
```

### Development

Start the local dev server:

```sh
bun dev
```

### Available Scripts

| Command | Description |
| --- | --- |
| `bun dev` | Start the development server with hot reloading |
| `bun run build` | Type-check and build static assets to `dist` |
| `bun run preview` | Serve the production build locally |
| `bun run shaders` | Translate the WGSL shaders to GLSL for the fallback. Run it after every shader change |
| `bun test` | Run unit tests (board rules, player movement/aiming, physics) and check that the GLSL is up to date |
| `bun check` | Type-check the project |
| `bun lint` | Lint the project |
| `bun fmt <files>` | Format files with the style in `bunfig.toml` |
| `bun run deploy` | Type-check, build, and deploy to Cloudflare Workers |

## Controls

Pick any plot from the sky to start—the first cut is always safe and opens a clearing. Uncut grass blocks movement, while open and flagged plots can be walked through.

### Mouse & Keyboard

| Input | Action |
| --- | --- |
| `Left Click` | Cut the targeted plot |
| `Left Click` (on a number) | Chord/sweep all unflagged neighbors once enough flags surround it |
| `Right Click` | Plant or remove a flag |
| `W` `A` `S` `D` | Walk |
| `Mouse` / `Arrow Keys` | Look around (use the arrows with a touchpad, which Windows and Linux usually ignore while a key is held) |
| `Shift` | Run |
| `Tab` | Switch between ground view and sky view (click any open plot to land there) |
| `Esc` | Pause, settings (look speed, graphics, sound), new field, and main menu |

### Touch Screens

Phones play in landscape with rotation lock on or off.

| Input | Action |
| --- | --- |
| Tap plot in sky | Cut or land on the plot (slide before lifting to change selection) |
| Left thumb | Move (push past the outer ring to run) |
| Right thumb | Look around |
| `Cut` / `Flag` | Act on the plot at the center dot (drag to keep aiming) |
| `Sky` / `Land` / `Pause` | Toggle sky view or open the pause menu and settings |

## Project Structure

```text
minesweeper/
├── assets/
│   ├── icon.svg               # App icon and menu logo
│   └── touch-icon.png         # Apple touch icon
├── docs/screenshots/          # Images used in this README
├── scripts/
│   ├── build.ts               # Production build with Bun.build
│   ├── shaders.ts             # Translates WGSL to GLSL for the WebGL fallback
│   ├── shader-sources.ts      # Reads and hashes the WGSL sources
│   └── preview.ts             # Static server for the production build
├── src/
│   ├── main.ts                # Boot flow, UI panels, pointer lock, settings, and render loop
│   ├── board.ts               # Pure 9x9 Minesweeper rules (safe first cut, chording, win/loss)
│   ├── board.test.ts          # Unit tests for board rules
│   ├── game.ts                # Game modes, camera flights, scythe swings, flags, and blasts
│   ├── player.ts              # First-person walking, collision, and ray-marched aiming
│   ├── player.test.ts         # Unit tests for movement, collision, and aiming
│   ├── touch.ts               # Virtual thumbstick, touch look, and sky plot picking
│   ├── physics.ts             # Verlet cloth flags, throws, springy poles, and blast-torn signs
│   ├── physics.test.ts        # Unit tests for flag and sign physics
│   ├── renderer.ts            # WebGPU setup, load-time baking passes, and frame rendering
│   ├── webgl.ts               # The parts of WebGPU the renderer uses, on top of WebGL 2
│   ├── webgl.test.ts          # Checks that webgl.json matches the WGSL shaders
│   ├── mesh.ts                # Procedural geometry (tubes, plaques, SDF surface nets)
│   ├── terrain.ts             # Clifftop heightfield, noise textures, and polar terrain mesh
│   ├── effects.ts             # Cut clippings, explosion debris, seeds, pollen, and smoke puffs
│   ├── audio.ts               # Synthesized Web Audio sound effects and ambient wind
│   ├── math.ts                # Vector, matrix, camera, and shadow-projection math
│   ├── files.d.ts             # Types for CSS and WGSL imports
│   ├── style.css              # HUD, menu, pause dialog, and mobile landscape styles
│   └── shaders/
│       ├── common.wgsl        # Shared uniforms, lighting, fog, and noise utilities
│       ├── land.wgsl          # Baked mountains/islands, erosion, sun shadows, tree placement
│       ├── skybake.wgsl       # Baked atmospheric scattering and volumetric clouds
│       ├── trees.wgsl         # Procedural tree portrait atlas and instanced forest
│       ├── world.wgsl         # Sky dome, clifftop terrain, craters, and sea
│       ├── grass.wgsl         # Instanced grass blades, wind, player parting, cutting waves
│       ├── mesh.wgsl          # Scythe, gloves, cloth flags, stencil signs, and props
│       ├── particles.wgsl     # Closed-form debris bursts and smoke puffs
│       ├── post.wgsl          # Ambient occlusion, exposure, bloom, light shafts, motion blur, shockwave, ACES tonemapping
│       └── webgl.json         # Generated GLSL for the WebGL fallback
├── bunfig.toml                # Formatter settings
├── cloudflare.config.ts       # Cloudflare Workers deployment config
├── index.html                 # Entry HTML and UI markup
├── package.json
└── tsconfig.json
```

## Deployment

The project deploys as a static site to Cloudflare Workers via `cloudflare.config.ts`:

1. Update the `name` and `domains` in [`cloudflare.config.ts`](cloudflare.config.ts) for your own account/domain.
2. Run:

```sh
bun run deploy
```

Pushes to `main` also deploy by themselves through [GitHub Actions](.github/workflows/deploy.yml), after lint, tests and the build pass. This needs two repository secrets: `CLOUDFLARE_API_TOKEN` (made from the **Edit Cloudflare Workers** template) and `CLOUDFLARE_ACCOUNT_ID`.

Pull requests from this repository get a preview deployment, named `pr-<number>`, which leaves the live site alone.

Asset paths are relative, so you can also run `bun run build` and host the `dist` folder on any static file host.

## Contributing

Contributions are welcome!

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/your-feature`)
3. Make your changes and verify tests and types pass:
   ```sh
   bun test
   bun lint
   bun run build
   ```
4. Commit your changes and open a pull request

## Acknowledgments

- Created by [@satriadhikara](https://x.com/satriadhikara) in [T3 Code](https://t3.codes)
- Typography powered by [Saira](https://fontsource.org/fonts/saira) and [Saira Stencil One](https://fontsource.org/fonts/saira-stencil-one) via Fontsource
