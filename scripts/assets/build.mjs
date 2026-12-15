#!/usr/bin/env node
// Asset pipeline: demo/asset-picker/candidates (git-ignored downloads) -> public/assets (git-ignored) +
// src/assets/{catalog,credits}.json + CREDITS.md. Needs blender, ffmpeg, ffprobe on PATH. No npm deps.
// Usage: node scripts/assets/build.mjs [--force] [--only=models|audio|music|town]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CAND = join(ROOT, 'demo/asset-picker/candidates');
const PUB = join(ROOT, 'public/assets');
const SRC_ASSETS = join(ROOT, 'src/assets');
const TMP = join('/tmp', 'sails-assets-work');
const FORCE = process.argv.includes('--force');
const ONLY = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
const SR = 48000;
const LOUD = { bed: -28, spatial: -26, oneshot: -20, music: -22 };
const TP = -2;

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const picks = readJson(join(ROOT, 'demo/asset-picker/picks.json'));
const sources = readJson(join(HERE, 'sources.json'));
const modelMan = new Map(readJson(join(CAND, 'models/manifest.json')).map((m) => [m.id, m]));
const sfxMan = readJson(join(CAND, 'audio/sfx/manifest.json'));
const townPicks = picks.town ?? { music: [], chatter: [] };
const musicMan = new Map(readJson(join(CAND, 'audio/music/manifest.json')).map((m) => [m.id, m]));
const sha = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
const normalizeHash = sha(readFileSync(join(HERE, 'normalize.py')));
const buildHash = sha(readFileSync(fileURLToPath(import.meta.url)));
const stampsPath = join(PUB, '.stamps.json');
const stamps = existsSync(stampsPath) ? readJson(stampsPath) : {};
const saveStamps = () => {
  mkdirSync(PUB, { recursive: true });
  writeFileSync(stampsPath, JSON.stringify(stamps, null, 1));
};

// ---------------------------------------------------------------- process helpers
function run(cmd, args, { input, timeout = 120, binary = false } = {}) {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [],
      err = [];
    const t = setTimeout(() => {
      p.kill('SIGKILL');
      rej(new Error(`${cmd} timed out after ${timeout}s`));
    }, timeout * 1000);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.stdin.on('error', () => {});
    p.on('error', (e) => {
      clearTimeout(t);
      rej(e);
    });
    p.on('close', (code) => {
      clearTimeout(t);
      const stdout = Buffer.concat(out),
        stderr = Buffer.concat(err).toString();
      if (code !== 0) rej(new Error(`${cmd} ${args.slice(0, 6).join(' ')} exited ${code}\n${stderr.slice(-1500)}`));
      else res({ stdout: binary ? stdout : stdout.toString(), stderr });
    });
    p.stdin.end(input);
  });
}

async function pool(items, n, fn) {
  const queue = [...items];
  const workers = Array.from({ length: n }, async () => {
    for (let it = queue.shift(); it !== undefined; it = queue.shift()) await fn(it);
  });
  await Promise.all(workers);
}

const fresh = (out, hash, srcPath) =>
  !FORCE && existsSync(out) && stamps[out]?.hash === hash && statSync(out).mtimeMs >= statSync(srcPath).mtimeMs;

// ---------------------------------------------------------------- credits bookkeeping
const credits = []; // one per source asset
function addCredit(kind, m, files, modified) {
  credits.push({
    kind,
    id: m.id,
    category: m.category ?? m.mood,
    title: m.title,
    author: m.author,
    license: m.license,
    licenseUrl: m.licenseUrl,
    sourceUrl: m.sourceUrl,
    nc: /(^|[^A-Za-z])NC([^A-Za-z]|$)/.test(m.license),
    modified,
    files,
  });
}

// ---------------------------------------------------------------- models
const blenderNorm = (args, timeout) =>
  run('blender', ['-b', '--factory-startup', '--python', join(HERE, 'normalize.py'), '--', ...args], { timeout });

async function buildModels() {
  const names = Object.keys(sources.models);
  const modelCfg = {};
  let built = 0,
    skipped = 0;
  await pool(names, 4, async (name) => {
    const c = sources.models[name];
    const m = modelMan.get(c.id);
    if (!m) throw new Error(`model ${c.id} missing from manifest`);
    const src = join(CAND, m.file);
    const out = join(PUB, 'models', `${name}.glb`);
    modelCfg[name] = { ...c, name, src, out };
    const hash = sha(JSON.stringify(c) + normalizeHash);
    if (fresh(out, hash, src)) {
      skipped++;
      return;
    }
    mkdirSync(TMP, { recursive: true });
    const cfgPath = join(TMP, `${name}.json`);
    writeFileSync(cfgPath, JSON.stringify(modelCfg[name]));
    const { stdout } = await blenderNorm(['build', cfgPath], 240);
    if (!stdout.includes(`BUILT ${name}`)) throw new Error(`blender build failed for ${name}`);
    stamps[out] = { hash };
    built++;
    console.log(`  model ${name} ok`);
  });
  saveStamps();
  console.log(`models: ${built} built, ${skipped} up to date`);
  for (const name of names) {
    const c = sources.models[name],
      m = modelMan.get(c.id);
    addCredit(
      'model',
      m,
      [`models/${name}.glb`],
      'Re-oriented (+Y up, bow/head toward -Z), rescaled, origin moved, material colors/textures baked to vertex colors' +
        (c.decimate ? ', decimated' : '') +
        (c.kind === 'boat' ? ', sail/spar parts split into their own nodes, lamp anchor added' : ''),
    );
  }
  return modelCfg;
}

function parseGlb(path) {
  const b = readFileSync(path);
  const len = b.readUInt32LE(12);
  return JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
}

async function modelCatalog(modelCfg) {
  const names = Object.keys(modelCfg);
  const outJson = join(TMP, 'inspect.json');
  mkdirSync(TMP, { recursive: true });
  await blenderNorm(['inspect', outJson, ...names.map((n) => modelCfg[n].out)], 240);
  const info = readJson(outJson);
  const cat = {};
  for (const n of names) {
    const c = modelCfg[n],
      i = info[c.out],
      j = parseGlb(c.out);
    cat[n] = {
      url: `/assets/models/${n}.glb`,
      category: c.kind,
      bbox: { min: i.min, max: i.max, size: i.size },
      tris: i.tris,
      animations: (j.animations ?? []).map((a) => a.name),
      skinned: (j.skins?.length ?? 0) > 0,
      morph: (j.meshes ?? []).some((m) => m.primitives.some((p) => p.targets?.length)),
      bones: i.bones,
      nodes: (j.nodes ?? []).map((nd) => nd.name),
    };
  }
  return cat;
}

// ---------------------------------------------------------------- audio
async function decode(src, ch) {
  const { stdout } = await run(
    'ffmpeg',
    ['-v', 'error', '-i', src, '-f', 'f32le', '-ac', String(ch), '-ar', String(SR), 'pipe:1'],
    { binary: true, timeout: 180 },
  );
  const ab = stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength - (stdout.byteLength % 4));
  return new Float32Array(ab);
}

const dbOf = (x) => 20 * Math.log10(Math.max(x, 1e-9));

/** Equal-power crossfade loop: out[0..L) where out's tail flows seamlessly into out's head. */
function makeLoop(pcm, ch, loopSec, fadeSec, startSec) {
  const frames = pcm.length / ch;
  const F = Math.round(fadeSec * SR);
  const avail = frames / SR;
  let start = Math.min(startSec, Math.max(0, avail - loopSec - fadeSec));
  let L = Math.round(loopSec * SR);
  if (start * SR + L + F > frames) L = frames - Math.round(start * SR) - F; // source too short: shorter loop
  const s0 = Math.round(start * SR);
  const out = new Float32Array(L * ch);
  out.set(pcm.subarray(s0 * ch, (s0 + L) * ch));
  for (let i = 0; i < F; i++) {
    const a = Math.sin((Math.PI / 2) * (i / F)),
      b = Math.cos((Math.PI / 2) * (i / F));
    for (let c = 0; c < ch; c++) out[i * ch + c] = pcm[(s0 + i) * ch + c] * a + pcm[(s0 + L + i) * ch + c] * b;
  }
  return { pcm: out, durationSec: L / SR };
}

/** Mono envelope in dBFS peak per `win` frames. */
function envelope(pcm, win) {
  const n = Math.floor(pcm.length / win),
    env = new Float32Array(n);
  for (let w = 0; w < n; w++) {
    let m = 0;
    for (let i = w * win; i < (w + 1) * win; i++) m = Math.max(m, Math.abs(pcm[i]));
    env[w] = dbOf(m);
  }
  return env;
}

function trimSilence(pcm, thresholdDb = -50) {
  const win = Math.round(0.01 * SR),
    env = envelope(pcm, win);
  let a = env.findIndex((v) => v > thresholdDb),
    b = env.length - 1;
  while (b > a && env[b] <= thresholdDb) b--;
  if (a < 0) return pcm;
  const s = Math.max(0, (a - 2) * win),
    e = Math.min(pcm.length, (b + 9) * win);
  return pcm.slice(s, e);
}

function fadeEdges(pcm, inSec = 0.005, outSec = 0.04) {
  const fi = Math.round(inSec * SR),
    fo = Math.round(outSec * SR);
  for (let i = 0; i < Math.min(fi, pcm.length); i++) pcm[i] *= Math.sin((Math.PI / 2) * (i / fi));
  for (let i = 0; i < Math.min(fo, pcm.length); i++) pcm[pcm.length - 1 - i] *= Math.sin((Math.PI / 2) * (i / fo));
  return pcm;
}

/** Keep the loudest `sec` window (1 s steps) when longer than the cap. */
function capLength(pcm, sec) {
  const n = sec * SR;
  if (pcm.length <= n) return pcm;
  let best = 0,
    bestE = -1;
  for (let s = 0; s + n <= pcm.length; s += SR) {
    let e = 0;
    for (let i = s; i < s + n; i += 16) e += pcm[i] * pcm[i];
    if (e > bestE) {
      bestE = e;
      best = s;
    }
  }
  return pcm.slice(best, best + n);
}

/** N slices (<=2.4 s) starting just before the strongest, well-separated onsets. */
function transientSlices(pcm, count) {
  const hop = Math.round(0.02 * SR),
    env = envelope(pcm, hop),
    n = env.length;
  const score = new Float32Array(n);
  for (let i = 15; i < n; i++) {
    let mean = 0;
    for (let k = 1; k <= 15; k++) mean += env[i - k];
    score[i] = env[i] > -45 ? Math.max(0, env[i] - mean / 15) : 0;
  }
  const picks = [],
    sep = Math.round(3 / 0.02),
    margin = Math.round(0.3 / 0.02),
    tail = Math.round(1.2 / 0.02);
  const taken = new Uint8Array(n);
  for (let k = 0; k < count; k++) {
    let best = -1,
      bs = 3;
    for (let i = margin; i < n - tail; i++)
      if (!taken[i] && score[i] > bs) {
        bs = score[i];
        best = i;
      }
    if (best < 0) break;
    picks.push(best);
    for (let i = Math.max(0, best - sep); i < Math.min(n, best + sep); i++) taken[i] = 1;
  }
  picks.sort((a, b) => a - b);
  return picks.map((p) =>
    pcm.slice(Math.max(0, p - Math.round(0.15 / 0.02)) * hop, Math.min(n, p + Math.round(2.2 / 0.02)) * hop),
  );
}

function parseLoudnorm(stderr) {
  const m = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/);
  if (!m) throw new Error('no loudnorm json in output:\n' + stderr.slice(-800));
  return JSON.parse(m[0]);
}

/** Two-pass loudnorm of PCM (stdin f32le) or a file, encode to AAC-LC m4a. */
async function encode({ pcm, file, ch, target, kbps, out }) {
  const inArgs = pcm ? ['-f', 'f32le', '-ar', String(SR), '-ac', String(ch), '-i', 'pipe:0'] : ['-i', file];
  const input = pcm ? Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength) : undefined;
  const base = `I=${target}:TP=${TP}:LRA=20`;
  const p1 = await run(
    'ffmpeg',
    ['-hide_banner', '-nostats', ...inArgs, '-vn', '-af', `loudnorm=${base}:print_format=json`, '-f', 'null', '-'],
    { input, timeout: 300 },
  );
  const m = parseLoudnorm(p1.stderr);
  if (!Number.isFinite(Number(m.input_i)) || Number(m.input_i) < -70)
    throw new Error(`${out}: source is silent (${m.input_i} LUFS)`);
  const af =
    `loudnorm=${base}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:` +
    `measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=${SR}`;
  mkdirSync(dirname(out), { recursive: true });
  await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-y',
      ...inArgs,
      '-vn',
      '-af',
      af,
      '-ac',
      String(ch),
      '-c:a',
      'aac',
      '-b:a',
      `${kbps}k`,
      '-movflags',
      '+faststart',
      '-map_metadata',
      '-1',
      out,
    ],
    { input, timeout: 300 },
  );
}

async function probeDuration(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {
    timeout: 30,
  });
  return Math.round(Number(stdout.trim()) * 1000) / 1000;
}

async function buildAudio() {
  const cat = {};
  const jobs = [];
  for (const pick of picks.sounds) {
    const c = sources.audio[pick];
    if (!c) throw new Error(`no config for sound ${pick} in sources.json`);
    const m = sfxMan.find((x) => x.file.startsWith(`audio/sfx/${pick}.`));
    if (!m) throw new Error(`sound ${pick} missing from manifest`);
    jobs.push({ pick, c, m });
  }
  let built = 0,
    skipped = 0;
  await pool(jobs, 4, async ({ pick, c, m }) => {
    const src = join(CAND, m.file);
    const category = pick.split('/')[0];
    const dir = c.kind === 'bed' || c.kind === 'spatial' ? 'amb' : 'sfx';
    const loop = c.kind === 'bed' || c.kind === 'spatial';
    const ch = c.kind === 'bed' ? 2 : 1;
    const kbps = c.kind === 'bed' ? 96 : 64;
    const hash = sha(JSON.stringify(c) + buildHash + statSync(src).size);
    const n = c.kind === 'slices' ? c.slices : 1;
    const outs = Array.from({ length: n }, (_, k) => {
      const name = c.kind === 'slices' ? `${c.name}-${k + 1}` : c.name;
      return { name, out: join(PUB, 'audio', dir, `${name}.m4a`) };
    });
    let expected = {};
    if (!outs.every((o) => fresh(o.out, hash, src))) {
      const pcm = await decode(src, ch);
      let parts; // [{pcm, name, out}]
      if (loop) {
        const L = c.kind === 'bed' ? 60 : 45;
        const lp = makeLoop(pcm, ch, L, 2, 10);
        parts = [{ ...outs[0], pcm: lp.pcm, durationSec: lp.durationSec }];
      } else if (c.kind === 'slices') {
        const sl = transientSlices(pcm, n);
        if (sl.length < n) console.log(`  note: ${pick}: found only ${sl.length}/${n} transients`);
        parts = sl.map((s, k) => ({ ...outs[k], pcm: fadeEdges(s) }));
      } else {
        // loudnorm can't measure under ~0.4 s (reports -inf): pad very short one-shots with trailing silence
        const one = fadeEdges(capLength(trimSilence(pcm), 20));
        const minLen = Math.round(0.6 * SR) * ch;
        parts = [
          { ...outs[0], pcm: one.length < minLen ? Float32Array.from({ length: minLen }, (_, i) => one[i] ?? 0) : one },
        ];
      }
      for (const p of parts) {
        await encode({ pcm: p.pcm, ch, target: LOUD[c.kind === 'slices' ? 'oneshot' : c.kind], kbps, out: p.out });
        stamps[p.out] = { hash, expected: p.durationSec ?? p.pcm.length / ch / SR };
      }
      built++;
      console.log(`  audio ${pick} -> ${parts.map((p) => p.name).join(', ')}`);
    } else skipped++;
    for (const o of outs) {
      if (!existsSync(o.out)) continue; // fewer slices than requested
      expected = stamps[o.out]?.expected;
      cat[o.name] = {
        url: `/assets/audio/${dir}/${o.name}.m4a`,
        category,
        loop,
        gain: c.gain ?? 1,
        durationSec: await probeDuration(o.out),
        title: m.title,
        source: pick,
        _target: LOUD[c.kind === 'slices' ? 'oneshot' : c.kind],
        _expected: expected,
        _kind: c.kind,
      };
    }
    addCredit(
      'sound',
      m,
      outs.filter((o) => existsSync(o.out)).map((o) => `audio/${dir}/${o.name}.m4a`),
      c.kind === 'bed'
        ? '60 s stereo crossfaded loop'
        : c.kind === 'spatial'
          ? '45 s mono crossfaded loop'
          : c.kind === 'slices'
            ? 'cut into short mono slices around transients'
            : 'trimmed, mono',
    );
    credits.at(-1).modified += ', loudness-normalized, converted to AAC (.m4a)';
  });
  saveStamps();
  console.log(`audio: ${built} built, ${skipped} up to date`);
  return cat;
}

async function buildMusic() {
  const list = [];
  let built = 0,
    skipped = 0;
  await pool(picks.music, 3, async (id) => {
    const m = musicMan.get(id);
    if (!m) throw new Error(`music ${id} missing from manifest`);
    const src = join(CAND, 'audio/music', m.file.split('/').slice(2).join('/'));
    const out = join(PUB, 'audio/music', `${id}.m4a`);
    const hash = sha('music' + buildHash + statSync(src).size);
    if (fresh(out, hash, src)) skipped++;
    else {
      await encode({ file: src, ch: 2, target: LOUD.music, kbps: 112, out });
      stamps[out] = { hash };
      built++;
      console.log(`  music ${id}`);
    }
  });
  saveStamps();
  console.log(`music: ${built} built, ${skipped} up to date`);
  for (const id of picks.music) {
    const m = musicMan.get(id),
      out = join(PUB, 'audio/music', `${id}.m4a`);
    list.push({
      id,
      url: `/assets/audio/music/${id}.m4a`,
      mood: m.mood,
      title: m.title,
      author: m.author,
      durationSec: await probeDuration(out),
    });
    addCredit('music', m, [`audio/music/${id}.m4a`], 'loudness-normalized, converted to AAC (.m4a)');
  }
  return list;
}

// Town audio: per-theme music (kept out of catalog.music so the game music director never plays it) + crowd chatter loops.
// start = loop start in the source (s); 704777 has a rude phrase at ~0:24, so its loop starts after 0:27.
const CHATTER = {
  'town_chatter/822917': { period: 'day', start: 10 },
  'town_chatter/704777': { period: 'day', start: 28 },
  'town_chatter/752092': { period: 'evening', start: 10 },
};
async function buildTown() {
  const town = { music: {}, chatter: { day: [], evening: '' } };
  let built = 0,
    skipped = 0;
  const musicJobs = townPicks.music.map((id) => {
    const m = musicMan.get(id);
    if (!m) throw new Error(`town music ${id} missing from manifest`);
    return {
      m,
      theme: m.mood.replace(/^town-/, ''),
      src: join(CAND, 'audio/music', m.file.split('/').slice(2).join('/')),
    };
  });
  await pool(musicJobs, 3, async ({ m, theme, src }) => {
    const out = join(PUB, 'audio/town', `${theme}.m4a`);
    const hash = sha('town' + buildHash + statSync(src).size);
    if (fresh(out, hash, src)) {
      skipped++;
      return;
    }
    await encode({ file: src, ch: 2, target: LOUD.music, kbps: 96, out });
    stamps[out] = { hash };
    built++;
    console.log(`  town music ${m.id}`);
  });
  for (const { m, theme } of musicJobs) {
    town.music[theme] = `/assets/audio/town/${theme}.m4a`;
    addCredit('music', m, [`audio/town/${theme}.m4a`], 'loudness-normalized, converted to AAC (.m4a)');
  }
  await pool(townPicks.chatter, 3, async (id) => {
    const c = CHATTER[id],
      m = sfxMan.find((x) => x.id === id);
    if (!c || !m) throw new Error(`town chatter ${id} not configured / missing from manifest`);
    const src = join(CAND, m.file),
      name = id.split('/')[1],
      out = join(PUB, 'audio/town', `chatter-${name}.m4a`);
    const hash = sha(JSON.stringify(c) + buildHash + statSync(src).size);
    if (fresh(out, hash, src)) {
      skipped++;
      return;
    }
    const lp = makeLoop(await decode(src, 1), 1, 45, 2, c.start);
    await encode({ pcm: lp.pcm, ch: 1, target: LOUD.spatial, kbps: 64, out });
    stamps[out] = { hash, expected: lp.durationSec };
    built++;
    console.log(`  town chatter ${id}`);
  });
  for (const id of townPicks.chatter) {
    const c = CHATTER[id],
      m = sfxMan.find((x) => x.id === id),
      url = `/assets/audio/town/chatter-${id.split('/')[1]}.m4a`;
    if (c.period === 'day') town.chatter.day.push(url);
    else town.chatter.evening = url;
    addCredit(
      'sound',
      m,
      [url.replace('/assets/', '')],
      '45 s mono crossfaded loop' +
        (c.start > 20 ? ' (section after 0:27 only)' : '') +
        ', loudness-normalized, converted to AAC (.m4a)',
    );
  }
  saveStamps();
  console.log(`town: ${built} built, ${skipped} up to date`);
  return town;
}

// ---------------------------------------------------------------- credits
function writeCredits() {
  // Not built from candidates: committed woff2 files in src/ui/fonts (license text next to them).
  credits.push({
    kind: 'font',
    id: 'caveat',
    category: 'ui',
    title: 'Caveat',
    author: 'The Caveat Project Authors',
    license: 'SIL OFL 1.1',
    licenseUrl: 'https://openfontlicense.org/',
    sourceUrl: 'https://github.com/googlefonts/caveat',
    nc: false,
    modified: 'latin and latin-ext woff2 subsets as served by Google Fonts (src/ui/fonts/OFL.txt)',
    files: ['src/ui/fonts/caveat-latin.woff2', 'src/ui/fonts/caveat-latin-ext.woff2'],
  });
  const fmt = (c) => {
    const lic = c.licenseUrl ? `[${c.license}](${c.licenseUrl})` : c.license;
    return `- **${c.title}** by ${c.author} (${c.category}, ${lic}${c.nc ? ', **NC: non-commercial**' : ''}), [source](${c.sourceUrl}). Modified: ${c.modified}.`;
  };
  // stable order so rebuilds don't churn CREDITS.md / credits.json
  const kindOrder = ['model', 'sound', 'music', 'font'];
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  credits.sort(
    (a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || byText(a.title, b.title) || byText(a.id, b.id),
  );
  const group = (kind) =>
    credits
      .filter((c) => c.kind === kind)
      .map(fmt)
      .join('\n');
  const md = `# Credits

Third-party models, sounds and music used in Sails. Entries marked **NC** are licensed CC BY-NC (non-commercial only).

The processed assets live in \`public/assets/\` (not committed) and are rebuilt from the downloaded candidates with \`pnpm assets\`.
Generated from \`src/assets/credits.json\`; do not edit by hand.

## Models

${group('model')}

## Sounds

${group('sound')}

## Music

${group('music')}

## Fonts

${group('font')}
`;
  writeFileSync(join(ROOT, 'CREDITS.md'), md);
  writeFileSync(join(SRC_ASSETS, 'credits.json'), JSON.stringify(credits, null, 1) + '\n');
}

// ---------------------------------------------------------------- self-check
async function measure(file) {
  const { stderr } = await run(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { timeout: 120 },
  );
  const s = stderr.slice(stderr.lastIndexOf('Summary:'));
  return { lufs: Number(s.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]), tp: Number(s.match(/Peak:\s+(-?[\d.]+) dBFS/)?.[1]) };
}

async function selfCheck(modelCfg, cat) {
  const results = [];
  const check = (ok, msg) => {
    results.push(ok);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  };
  console.log('\n== self-check ==');
  const axisSize = (s, ax) =>
    ax === 'maxHoriz' ? Math.max(s[0], s[2]) : ax === 'max' ? Math.max(...s) : s[{ x: 0, y: 2, z: 1 }[ax]];
  for (const [n, e] of Object.entries(cat.models)) {
    const c = modelCfg[n];
    check(existsSync(c.out), `${n}.glb exists`);
    const got = axisSize(e.bbox.size, c.sizeAxis);
    check(Math.abs(got / c.size - 1) <= 0.1, `${n} ${c.sizeAxis} = ${got.toFixed(2)} m (target ${c.size} m)`);
    if (c.decimate) check(e.tris <= c.decimate * 1.1, `${n} tris ${e.tris} <= ~${c.decimate}`);
    if (c.kind === 'boat')
      check(
        e.nodes.includes('LampAnchor') && (c.rig ?? []).every((r) => e.nodes.includes(r.node)),
        `${n} has LampAnchor${
          c.rig
            ? ' + ' +
              c.rig
                .map((r) => r.node)
                .filter((r) => e.nodes.includes(r))
                .join(',')
            : ' (no rig)'
        }`,
      );
    const src = parseGlb(join(CAND, modelMan.get(c.id).file));
    const srcAnims = (src.animations ?? []).map((a) => a.name),
      srcBones = src.skins?.[0]?.joints.length ?? 0;
    if (srcAnims.length) {
      check(
        srcAnims.every((a) => e.animations.includes(a)),
        `${n} animations kept (${e.animations.length}/${srcAnims.length})`,
      );
      if (srcBones)
        check(e.skinned && parseGlb(c.out).skins[0].joints.length === srcBones, `${n} bone count = ${srcBones}`);
    }
  }
  const all = [
    ...Object.entries(cat.audio).map(([n, a]) => [n, a, a._target, a._expected, a._kind]),
    ...cat.music.map((m) => [m.id, m, LOUD.music, null, 'music']),
    ...Object.entries(cat.town.music).map(([t, url]) => [`town-${t}`, { url }, LOUD.music, null, 'music']),
    ...[...cat.town.chatter.day, cat.town.chatter.evening].map((url) => [url, { url }, LOUD.spatial, null, 'music']),
  ];
  for (const [n, a, target, expected, kind] of all) {
    const file = join(PUB, a.url.replace('/assets/', ''));
    if (!existsSync(file)) {
      check(false, `${n} exists`);
      continue;
    }
    const m = await measure(file);
    // A short, peaky clip can't reach the target without exceeding the true-peak cap: "peak-limited" passes if it sits at the cap.
    const limited = m.lufs < target - 1.5 && m.tp >= TP - 0.6;
    check(
      (Math.abs(m.lufs - target) <= 1.5 || limited) && m.tp <= -0.5,
      `${n} ${m.lufs} LUFS (target ${target}${limited ? ', peak-limited' : ''}), TP ${m.tp} dBFS`,
    );
    if (kind === 'bed' || kind === 'spatial') {
      const want = expected ?? (kind === 'bed' ? 60 : 45);
      check(
        Math.abs(a.durationSec - want) <= 0.15,
        `${n} loop duration ${a.durationSec}s (expected ${want.toFixed(2)}s)`,
      );
    }
  }
  const bad = results.filter((r) => !r).length;
  console.log(`self-check: ${results.length - bad}/${results.length} passed`);
  return bad === 0;
}

// ---------------------------------------------------------------- main
async function main() {
  const t0 = Date.now();
  mkdirSync(SRC_ASSETS, { recursive: true });
  const catalogPath = join(SRC_ASSETS, 'catalog.json');
  const prev = existsSync(catalogPath) ? readJson(catalogPath) : null;
  let modelCfg, models, audio, music, town;
  const want = (k) => !ONLY || ONLY === k;
  modelCfg = {};
  for (const [n, c] of Object.entries(sources.models))
    modelCfg[n] = { ...c, name: n, src: join(CAND, modelMan.get(c.id).file), out: join(PUB, 'models', `${n}.glb`) };
  if (want('models')) {
    console.log('== models ==');
    await buildModels();
    models = await modelCatalog(modelCfg);
  } else models = prev?.models ?? {};
  if (want('audio')) {
    console.log('== sounds ==');
    audio = await buildAudio();
  } else audio = prev?.audio ?? {};
  if (want('music')) {
    console.log('== music ==');
    music = await buildMusic();
  } else music = prev?.music ?? [];
  if (want('town')) {
    console.log('== town ==');
    town = await buildTown();
  } else town = prev?.town ?? { music: {}, chatter: { day: [], evening: '' } };
  const internal = { ...audio };
  const clean = Object.fromEntries(
    Object.entries(audio).map(([k, v]) => [
      k,
      Object.fromEntries(Object.entries(v).filter(([f]) => !f.startsWith('_'))),
    ]),
  );
  if (!ONLY) {
    writeFileSync(catalogPath, JSON.stringify({ models, audio: clean, music, town }, null, 1) + '\n');
    writeCredits();
    const ok = await selfCheck(modelCfg, { models, audio: internal, music, town });
    const du = (await run('du', ['-sk', PUB], { timeout: 30 })).stdout.split('\t')[0];
    console.log(
      `\npublic/assets: ${(Number(du) / 1024).toFixed(1)} MB, ${Date.now() - t0 > 0 ? ((Date.now() - t0) / 1000).toFixed(0) : 0}s`,
    );
    const items = join(TMP, 'sheet.json'),
      png = `/tmp/sails-assets-sheet-${Date.now()}.png`;
    writeFileSync(items, JSON.stringify(Object.values(modelCfg).map((c) => ({ glb: c.out, label: c.name }))));
    await blenderNorm(['sheet', png, 'side', 'VERTEX', items, 'final'], 240);
    console.log(`contact sheet: ${png}`);
    if (!ok) process.exitCode = 1;
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
