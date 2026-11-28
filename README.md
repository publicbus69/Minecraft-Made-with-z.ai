# Voxelcraft

A Minecraft-style voxel sandbox that runs entirely in your browser — built with Next.js, TypeScript and Three.js. Every texture and sound is **procedurally generated at runtime** (original work — no Mojang/Minecraft assets are included or required).

![stack](https://img.shields.io/badge/Next.js-16-black) ![three.js](https://img.shields.io/badge/three.js-0.187-blue) ![tests](https://img.shields.io/badge/unit%20tests-4%20suites-brightgreen)

## Features

- **Infinite seeded terrain** — plains, forest, desert & snow biomes, caves, trees, flowers, lakes; chunks stream in as you explore
- **Mine & build** — per-block hardness, crack overlays, block outline, particles, tool speed bonuses
- **Survival** — hearts, fall damage, drowning tint, slow regen, food (bread/apple/porkchop), death & respawn with item scatter
- **Mobs** — pigs & sheep (passive), zombies & creepers (hostile): chase AI, attack knockback, creeper fuse + crater explosion
- **Crafting** — 2×2 inventory grid and 3×3 crafting table, planks/sticks/tools/swords/food recipes
- **Inventory** — 27-slot storage + 9-slot hotbar, stack splitting, shift-click, right-click half-split, drop on death
- **Multiplayer** — socket.io: shared world edits, player avatars, chat, host-authoritative mob simulation, synced drops & time of day
- **Day/night cycle** — sun, moon, stars, clouds, dawn/dusk fog colors
- **Auto-save** — per-seed world edits, inventory, position and time restore on reload
- **Sfx** — WebAudio-synthesized footsteps, digging, breaking, hits, explosions

## Controls (auto-detected)

The game detects your input device at startup and follows whichever modality you actually use — on a touchscreen laptop you get mouse + keyboard until you touch the screen.

### Mouse & keyboard
WASD move · double-tap W sprint · Space jump (double-tap = fly) · Shift sneak/descend · Left click mine/attack · Right click place/eat/use · Middle click pick block · 1–9 or wheel select · E inventory · Q drop · T chat · F fly toggle · R teleport to spawn · F3 debug · Esc pause

### Touch (phones & tablets)
Virtual joystick (pin to the edge = sprint) · drag anywhere to look · tap to mine or build · hold still to mine continuously · JUMP / FLY / SNEAK buttons · ⛏MINE ↔ 🧱BUILD mode switch · MENU / INV / CHAT / DROP buttons in the top corner

### Gamepad (Xbox / PlayStation standard mapping)
Left stick move · right stick look · **RT** mine/attack (hold) · **LT** place/use · **A** jump · **B** sneak · **X** toggle fly · **Y** inventory · **LB** drop item · **RB** pick block · **L3** sprint · **D-pad ← →** hotbar · **Start** pause/resume · rumble feedback on hits, breaks and damage

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

Production build (`output: standalone`):

```bash
npm run build
npm start
```

## Multiplayer

The client joins a socket.io relay at the **same origin** using `/?XTransformPort=3003` (see the included `Caddyfile` for the reverse-proxy rule used in this deployment). Start the relay with:

```bash
cd mini-services/mp-service
npm install
npm run dev       # socket.io on :3003
```

If the relay is unreachable the game quietly falls back to offline single-player after ~2 s.

## Tests

Headless unit suites (no browser needed):

```bash
npx tsx scripts/physics-test.ts   # wall/ceiling/frontier collision & depenetration
npx tsx scripts/gamepad-test.ts   # deadzones, response curve, edge detection
npx tsx scripts/items-test.ts     # item defs, stacking, attack/tool math
npx tsx scripts/mp-test.ts        # multiplayer state helpers
```

## Project layout

```
src/game/      the game: engine, world, worldgen, mesher, atlas, player physics,
               mobs, drops, items, crafting, inventory, hud, sfx, sky, gamepad, mp
src/app/       Next.js shell (client page mounts the engine)
scripts/       headless test suites
mini-services/ socket.io multiplayer relay
```

## A note on textures

The original plan was to load an official Minecraft texture pack, but Mojang's assets are copyrighted and cannot be redistributed here. Instead the game generates its own 16×16 pixel-art textures (noise-seeded per block type) into a texture atlas at startup — same vibe, zero copyright issues. Not affiliated with Mojang or Microsoft.
