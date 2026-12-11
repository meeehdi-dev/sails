---
name: threejs
description: Three.js (r187, WebGLRenderer + custom GLSL ShaderMaterial) rules for this repo. Use when writing or changing rendering, shaders, materials, render targets, post passes, or anything importing `three`.
---

# Three.js in Sails

## Official docs (fetch when unsure; do not guess APIs)

- https://threejs.org/docs/llms.txt: official guide for LLMs (import style, WebGL vs WebGPU).
- https://threejs.org/docs/llms-full.txt: full API reference. It's large, so grep it rather than reading it whole: `curl -s https://threejs.org/docs/llms-full.txt | grep -n -A20 'WebGLRenderTarget'`.
- Pinned version: `three@0.187.0` (see `package.json`). Check the docs against this version; APIs change between releases.

## House rules

- **Renderer:** `WebGLRenderer` (WebGL2) with GLSL `ShaderMaterial`. Don't switch to `WebGPURenderer`/TSL without asking: every shader is GLSL.
- **Color:** `THREE.ColorManagement.enabled = false`, and colors are written in display space. Never turn on sRGB conversion or tone mapping silently; every color would shift.
- **Imports:** `import * as THREE from 'three'` or named imports. Addons come from `three/addons/...`.
- **Shaders:** live in `src/**/*.glsl` and are imported with `?raw`. Shared chunks get prepended by string concatenation (no include plugin). Declare every uniform in the stage that uses it, and give varyings matching names in both stages. `dFdx`/`fwidth` are fine (WebGL2).
- **Noise:** sin-free hashes only (`fract(sin(x)*43758)` breaks at large coordinates). Noise inputs must be local (floating-origin) coordinates.
- **Hot paths:** don't allocate per frame in `update`/`render` (no `new Vector3`, arrays, closures, or string building). Reuse module-scoped scratch objects (`_v1`, `_c1`).
- **Shared wave math:** the CPU and GPU share one wave table (`src/ocean/waves.ts`). If you change the GLSL, change the TS too, and keep the parity test passing.
- **Disposal:** dispose geometries, materials and render targets you replace (`.dispose()`). Resize render targets in the one resize handler.
- **Verify visuals** with the headless screenshot flow in `AGENTS.md`. A clean `tsc` doesn't mean the shader compiles; read the console log for `THREE.WebGLProgram` errors.
