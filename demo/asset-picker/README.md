# Asset picker

Audition candidate models, sounds and music, then keep the ones for Sails.

    python3 -m http.server 8075 -d demo/asset-picker   # then open http://localhost:8075/

- `candidates/` is git-ignored (downloaded assets + manifests); the page reads `candidates/**/manifest.json`.
- three.js 0.187.0 comes from jsDelivr, so you need a network connection.
- Picks (and per-item notes) live in localStorage (`sails-asset-picks`). **Export picks** gives the full manifest entries plus `tab`; save the file as `demo/asset-picker/picks.json`.
- Debug URL: `?tab=models&view=3LzFgI3GLO&cel=1` opens the viewer on a model in cel preview.
