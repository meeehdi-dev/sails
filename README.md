# Sails

Godot 4.7 game, shipped as a web build (later hosted on Coolify).

## Web build (local)

```sh
mkdir -p build/web
godot --headless --path . --export-release Web build/web/index.html
python3 tools/serve.py   # http://localhost:8060
```

The Web preset has threads on, so the host must send
`Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp` (`tools/serve.py` does this; Coolify must too).
