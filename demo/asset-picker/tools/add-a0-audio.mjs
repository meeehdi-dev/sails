// A0 sfx candidates (Freesound, CC0 only). Fetches each sound page, refuses anything that isn't CC0, downloads the hq preview mp3
// (data only, never executed) and appends manifest entries to candidates/audio/sfx/manifest.json (idempotent).
// Run: node demo/asset-picker/tools/add-a0-audio.mjs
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
  ['rain_canvas', 457594, 'Rain on tent, 81 s'], ['rain_canvas', 317452, 'Rain on canvas tent, 109 s'], ['rain_canvas', 534551, 'Rain on tarp, 62 s'],
  ['rain_deck', 611421, 'Rain on wood deck, 143 s'], ['rain_deck', 727743, 'Light rain on wooden deck with birds'],
  ['rain_glass', 457153, 'Rain on window'], ['rain_glass', 243781, 'Rain against window'], ['rain_glass', 202636, 'Rain against window pane'],
  ['drizzle_water', 399281, 'Rain on pond'], ['drizzle_water', 572429, 'Light-to-medium rain on lake water, 349 s'], ['drizzle_water', 192441, 'Light rain to drizzle'],
  ['thunder', 574384, 'Muffled rolling thunder, distant'], ['thunder', 577315, 'Single long rolling thunder, distant'], ['thunder', 574387, 'Rolling thunder, a bit closer'], ['thunder', 396995, 'Rolling thunder'], ['thunder', 118806, 'Rolling thunder, short'],
  ['drip', 352638, 'Water dripping'], ['drip', 154905, 'Single drip'], ['drip', 117302, 'Sink drip'],
  ['foghorn', 507471, 'Long distant foghorn'], ['foghorn', 371290, 'Foghorn'], ['foghorn', 181949, 'Fog horn'],
  ['bottle_clink', 135039, 'Glass bottle clink'], ['bottle_clink', 506913, 'Bottle clink'],
  ['cork_pop', 335358, 'Cork pop'], ['cork_pop', 622150, 'Popping cork'], ['cork_pop', 506142, 'Liquor bottle cork open'],
  ['stamp', 362624, 'Stamp thunk'], ['stamp', 362622, 'Stamp'], ['stamp', 470710, 'Traditional stamp'],
  ['page_turn', 429724, 'Book page'], ['page_turn', 442858, 'Page flip'], ['page_turn', 676674, 'Page flip'],
  ['fishing_cast', 725426, 'Rod cast swoosh'], ['fishing_cast', 853287, 'Casting rod, game sfx'], ['fishing_cast', 529665, 'Fly rod casting'],
  ['bobber_plop', 853279, 'Lure plop in water'], ['bobber_plop', 792927, 'Fine water drop'],
  ['fishing_reel', 725424, 'Fishing reel'], ['fishing_reel', 831928, 'Reel winding'], ['fishing_reel', 464701, 'Reeling'],
  ['fireworks', 434225, 'Distant fireworks, 30 s'], ['fireworks', 83292, 'Distant fireworks, 42 s'], ['fireworks', 569846, 'Fireworks'],
  ['bonfire', 563766, 'Fire crackles, 51 s'], ['bonfire', 729395, 'Campfire, 109 s'], ['bonfire', 448361, 'Small fire crackling'],
  ['boat_horn', 346108, 'Boat horn'], ['boat_horn', 437687, 'Loud boat horn'], ['boat_horn', 118644, 'Horn'],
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
