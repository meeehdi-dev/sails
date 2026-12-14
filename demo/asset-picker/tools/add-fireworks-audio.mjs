// Firework recording candidates: fetches the listed Freesound sounds (CC0 only, the page's own licence link is checked), downloads the hq preview mp3
// (data only, never executed) and appends manifest entries to demo/asset-picker/candidates/audio/sfx/manifest.json (idempotent).
// Same flow as add-a0-audio.mjs, only the list differs. Needs internet, curl and ffprobe.
// Run: node demo/asset-picker/tools/add-fireworks-audio.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'candidates');
const mf = join(root, 'audio/sfx/manifest.json');
const m = JSON.parse(readFileSync(mf, 'utf8'));
const CC0 = ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'];
// [category, freesound id, note]
const list = [
  ['fireworks', 394174, 'Single firework burst'], ['fireworks', 372077, 'Distant firework'], ['fireworks', 388206, 'Firework boom'], ['fireworks', 388205, 'Firework boom (wav source)'],
  ['fireworks', 505264, 'Crackle'], ['fireworks', 750682, 'Crackle'], ['fireworks', 140717, 'Firework cluster'], ['fireworks', 500816, 'Firework'],
  ['fireworks', 260665, 'Firework'], ['fireworks', 649296, 'Distant 4th of July firework'], ['fireworks', 543844, 'Distant fireworks'], ['fireworks', 456313, 'Distant firework in town'],
];
const he = (s) => s.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"');
const probe = (f) => { const [sr, ch, d] = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels:format=duration', '-of', 'csv=p=0', f]).toString().trim().split(/[\n,]/); return { durationSec: Math.round(+d * 10) / 10, channels: +ch, sampleRate: +sr }; };
for (const [c, id, note] of list) {
  if (m.some((x) => x.id === `${c}/${id}`)) continue;
  const html = await (await fetch(`https://freesound.org/s/${id}/`, { headers: { 'user-agent': 'Mozilla/5.0' } })).text();
  // the sound's own licence link, not any mention elsewhere on the page (comments, descriptions)
  if (!/<a title="Go to the full license text" href="https?:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/?"/.test(html)) { console.log('SKIP not CC0', id); continue; }
  const url = html.match(/data-mp3="([^"]*)"/)?.[1].replace('-lq.mp3', '-hq.mp3');
  const user = html.match(/<title>Freesound - .* by ([^<]*)<\/title>/)?.[1].trim();
  const title = he(html.match(/<title>Freesound - (.*) by [^<]*<\/title>/)?.[1] ?? String(id));
  if (!url || !user) { console.log('SKIP unparsed', id); continue; }
  const file = `audio/sfx/${c}/${id}.mp3`;
  mkdirSync(dirname(join(root, file)), { recursive: true });
  if (!existsSync(join(root, file))) execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '-sfL', '--max-time', '120', '-o', join(root, file), url]);
  m.push({ id: `${c}/${id}`, category: c, title, author: user, license: CC0[0], licenseUrl: CC0[1], sourceUrl: `https://freesound.org/people/${user}/sounds/${id}/`, file, ...probe(join(root, file)), loopable: false, notes: `Freesound hq preview (mp3). ${note}` });
  console.log('ok', c, id, user, title.slice(0, 50));
}
writeFileSync(mf, JSON.stringify(m, null, 1) + '\n');
