# Sails: agent guide

Chill, endless sailing game for the web. There's no objective; you just sail. It's low-poly and cel-shaded, and the main focus is the water shaders, how the boat feels, and audio. It has a day/night cycle, a boat lamp, and moonlight. The world is infinite and generated from a seed. Only agents write code here, so keep it explicit and well-typed.

## Stack

- TypeScript (strict), Vite 8, pnpm, three.js r187 (`WebGLRenderer` + GLSL). Versions are pinned exactly in `package.json`.
- Skills in `.agents/skills/`: `threejs` (house rules + official llms.txt), `vite`, `pnpm`, and `frontend-design` (for menus/overlays only).
- `demo/style-lab/index.html` is the original single-file prototype and is the **visual reference** for the port. Don't edit it, except to fix it for comparison.

## Commands

- `pnpm dev`: dev server (HMR).
- `pnpm build`: typecheck + production build into `dist/`.
- `pnpm typecheck`: `tsc --noEmit`.
- `pnpm test`: unit tests (`node --test`, pure modules only: waves, physics, time of day, world gen).
- `pnpm lint` (oxlint), `pnpm format` / `pnpm format:check` (oxfmt), `pnpm knip` (unused files/exports/deps), `pnpm dupes` (jscpd copy-paste).
- `pnpm check`: typecheck + lint + format check + knip + dupes + tests. Run it before handing work back. A lefthook pre-commit hook (`lefthook.yml`, installed by `pnpm install`) runs the same checks.
- New dependencies, lockfile changes, deploys and git writes need explicit user approval.

## Conventions

- Plain modules, no framework/ECS. Pure logic (waves, physics, time, world gen) has no `three` import, so it can be unit-tested in Node.
- Frame order: input → fixed-step sim (60 Hz) → environment → camera → render.
- No per-frame allocations in hot paths. Dispose of GPU resources you replace.
- Debug UI only with `?debug`.

## Visual verification (headless screenshots)

Type checks don't catch shader errors or ugly output. After visual changes:

1. `pnpm build && pnpm preview --port 8073 &` (or use the dev server).
2. Screenshot with the Playwright headless shell, always with a **fresh profile** (a reused profile serves cached HTML) and a **new output filename** each time (the image viewer caches by path):
   ```sh
   CH=~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell
   timeout 60 "$CH" --use-angle=swiftshader --enable-unsafe-swiftshader --enable-logging=stderr --v=0 \
     --window-size=960,540 --virtual-time-budget=8000 --user-data-dir="$(mktemp -d)" \
     --screenshot=/tmp/sails-shot-$(date +%s).png 'http://localhost:8073/?debug&hour=17.75' > /tmp/sails-shot.log 2>&1
   ```
3. `grep -E 'CONSOLE|WebGLProgram' /tmp/sails-shot.log | grep -v ReadPixels`: anything left over is an error to fix.
4. Look at the PNG. SwiftShader is slow, so fps numbers from it mean nothing.

These are not E2E tests: don't add Playwright as a dependency or write automated browser tests unless asked.
