Style lab: a standalone Three.js demo (no build step) for comparing visual styles (clean cel, modern low-res, PS1) of a chill low-poly sailing game.
Run: `python3 -m http.server 8070 -d demo/style-lab` (from the repo root), then open http://localhost:8070 (needs internet for Three.js from jsDelivr).
Controls: W/S throttle, A/D steer, drag to orbit, wheel to zoom, L toggles the lamp; the top-left panel switches presets and tweaks everything.
Fireworks lab: standalone page (no build) previewing the game firework mix (two CC0 recordings in shell clusters). Run `python3 -m http.server 8071` from the repo root, open http://localhost:8071/demo/fireworks-lab/. The mix constants are `MIX` in src/audio/fireworkmix.ts; run `pnpm assets` first.
The fireworks lab's recordings are not committed: run `node demo/asset-picker/tools/add-fireworks-audio.mjs` first (needs internet, curl and ffprobe) to download the CC0 candidates it plays.
