// Downloads island-city music (incompetech CC BY 4.0, OGA CC0) + crowd chatter (Freesound) candidates
// and appends them to the music/sfx manifests (idempotent). Run: node demo/asset-picker/tools/add-town-audio.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'candidates');
const BY4 = ['CC-BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'];
const CC0 = ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'];
const INC = 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/';
// [theme, pick?, title, filename on incompetech, isrc, notes]
const mac = [
  ['sakura', 1, 'Ishikari Lore', 'Ishikari Lore.mp3', 'USUAN1100192', 'Koto, flute; calm, mystical'],
  ['sakura', 0, 'Ripples', 'Ripples.mp3', 'USUAN1100691', 'Solo koto; calm'],
  ['sakura', 0, 'Senbazuru', 'Senbazuru.mp3', 'USUAN1100821', 'Koto, synth, cello; uplifting, 1:34'],
  ['puerto', 1, 'Bossa Antigua', 'Bossa Antigua.mp3', 'USUAN1700069', 'Bossa guitar; relaxed'],
  ['puerto', 0, 'Samba Isobel', 'Samba Isobel.mp3', 'USUAN1700071', 'Samba piano; relaxed'],
  ['puerto', 0, 'Casa Bossa Nova', 'Casa Bossa Nova.mp3', 'USUAN1600012', 'Bossa nova; calm'],
  ['celtic', 0, 'Galway', 'Galway.mp3', 'USUAN1700016', 'Fiddle, flute; bright'],
  ['celtic', 1, 'Fiddles McGinty', 'Fiddles McGinty.mp3', 'USUAN1400051', 'Uilleann pipes, recorder; bouncy'],
  ['celtic', 0, 'Skye Cuillin', 'Skye Cuillin.mp3', 'USUAN1100346', 'Harp, whistle, fiddle; epic, calm'],
  ['fjord', 0, 'Frost Waltz (Alternate)', 'Frost Waltz (Alternate).mp3', 'USUAN1100531', 'Bells, strings; wintry waltz'],
  ['qasr', 1, 'Desert City', 'Desert City.mp3', 'USUAN1100564', 'Dulcimer, percussion; 1:29'],
  ['neon', 1, 'Chill Wave', 'Chill Wave.mp3', 'USUAN1600048', 'Synthwave; relaxed'],
  ['neon', 0, 'Digital Lemonade', 'Digital Lemonade.mp3', 'USUAN1700010', 'Synths; bouncy'],
  ['neon', 0, 'Voxel Revolution', 'Voxel Revolution.mp3', 'USUAN2000025', 'Synths; bouncy'],
  ['kyklades', 0, 'Greko (Sketch)', 'Greko Sketch.mp3', 'USUAN1100389', 'Bouzouki, vocals; driving'],
  ['kyklades', 0, 'Heavy Interlude', 'Heavy Interlude.mp3', 'USUAN1100515', 'Bouzouki, dulcimer; 0:53, intense'],
  ['kyklades', 1, 'Somewhere Sunny (ver 2)', 'Somewhere Sunny (ver 2).mp3', 'USUAN1100567', 'Guitar duet; bright, sunny'],
  ['motu', 1, 'Tiki Bar Mixer', 'Tiki Bar Mixer.mp3', 'USUAN2000006', 'Steel drum, marimba; relaxed'],
  ['motu', 0, 'Island Meet and Greet', 'Island Meet and Greet.mp3', 'USUAN2000004', 'Steel drum, ukulele; bouncy'],
  ['cogworth', 0, 'Gaslamp Funworks', 'Gaslamp Funworks.mp3', 'USUAN1100826', 'Bouncy, humorous'],
  ['cogworth', 1, 'Fig Leaf Rag', 'Fig Leaf Rag.mp3', 'USUAN1100701', 'Ragtime piano'],
  ['lagoon', 1, 'Bushwick Tarantella', 'Bushwick Tarantella.mp3', 'USUAN1300002', 'Accordion, clarinet; bouncy'],
  ['lagoon', 0, 'Night in Venice', 'Night in Venice.mp3', 'USUAN1900056', 'Sax, e-piano; calm'],
  ['lagoon', 0, 'Parisian', 'Parisian.mp3', 'USUAN1100120', 'Solo accordion; 0:41'],
  ['sahel', 1, 'Kumasi Groove', 'Kumasi Groove.mp3', 'USUAN1100183', 'Percussion, marimba'],
  ['sahel', 0, 'Allada', 'Allada.mp3', 'USUAN1500001', 'Marimba, percussion; bright'],
  ['sahel', 0, 'Tafi Maradi (no voice)', 'Tafi Maradi no voice.mp3', 'USUAN1100740', 'Percussion; uplifting'],
  ['mossbottom', 0, 'Fairytale Waltz', 'Fairytale Waltz.mp3', 'USUAN1100232', 'Celesta, oboe, cello; 1:39'],
  ['mossbottom', 1, 'Daily Beetle', 'Daily Beetle.mp3', 'USUAN1500025', 'Ukulele, toy piano; calm'],
];
const oga = [
  ['fjord', 0, 'Viking March', 'nightm4re', 'https://opengameart.org/sites/default/files/viking-march.ogg', 'https://opengameart.org/content/viking-march', 'Short viking march (ogg)'],
  ['motu', 0, 'Vintage Hawaii', 'Tarush Singhal', 'https://opengameart.org/sites/default/files/vintage_hawaii.mp3', 'https://opengameart.org/content/vintage-hawaii', 'Lo-fi ukulele/guitar'],
];
// [id, user, license, preview url, title, notes]
const chatter = [
  ['822917', 'hoshisato', CC0, 'https://cdn.freesound.org/previews/822/822917_17756109-hq.mp3', 'Flea market', 'Day crowd murmur (French)'],
  ['704777', 'Sadiquecat', CC0, 'https://cdn.freesound.org/previews/704/704777_5287430-hq.mp3', 'Esperaza market crowd binaural', 'Day market; rude phrase at ~0:24, cut it'],
  ['752092', 'kevp888', BY4, 'https://cdn.freesound.org/previews/752/752092_9034501-hq.mp3', 'Crowd outdoor (Bayeux, evening)', 'Evening square crowd'],
];
// free-stock-music.com (CC BY 4.0): [theme, pick?, title, author, slug, notes]; the mp3 only downloads with the track page as referer.
const fsm = [
  ['fjord', 1, 'One Bard Band', 'Alexander Nakarada', 'alexander-nakarada-one-bard-band', 'Nordic folk band; bright, F major'],
];
const get = (url, rel, referer = '') => {
  const out = join(root, rel);
  mkdirSync(dirname(out), { recursive: true });
  if (!existsSync(out)) execFileSync('curl', ['-sfL', '--max-time', '120', ...(referer ? ['-A', 'Mozilla/5.0', '-e', referer] : []), '-o', out, url]);
  const [d] = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString().trim().split('\n');
  return Math.round(+d * 10) / 10;
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const upsert = (mf, entries) => {
  const m = JSON.parse(readFileSync(mf, 'utf8'));
  for (const e of entries) if (!m.some((x) => x.id === e.id)) m.push(e);
  writeFileSync(mf, JSON.stringify(m, null, 1) + '\n');
  return m.length;
};
const music = [];
for (const [theme, pick, title, fname, isrc, notes] of mac) {
  const file = `audio/music/town-${theme}/${slug(title)}.mp3`;
  const durationSec = get(INC + encodeURIComponent(fname), file);
  music.push({ id: `town-${theme}-${slug(title)}`, mood: `town-${theme}`, title, author: 'Kevin MacLeod', license: BY4[0], licenseUrl: BY4[1], sourceUrl: `https://incompetech.com/music/royalty-free/index.html?isrc=${isrc}`, file, durationSec, notes: `${pick ? 'PICK. ' : ''}${notes}` });
}
for (const [theme, pick, title, author, url, src, notes] of oga) {
  const file = `audio/music/town-${theme}/${slug(title)}.${url.split('.').pop()}`;
  const durationSec = get(url, file);
  music.push({ id: `town-${theme}-${slug(title)}`, mood: `town-${theme}`, title, author, license: CC0[0], licenseUrl: CC0[1], sourceUrl: src, file, durationSec, notes: `${pick ? 'PICK. ' : ''}${notes}` });
}
for (const [theme, pick, title, author, slug_, notes] of fsm) {
  const page = `https://www.free-stock-music.com/${slug_}.html`;
  const file = `audio/music/town-${theme}/${slug(title)}.mp3`;
  const durationSec = get(`https://www.free-stock-music.com/music/alexander-nakarada/mp3/${slug_}.mp3`, file, page);
  music.push({ id: `town-${theme}-${slug(title)}`, mood: `town-${theme}`, title, author, license: BY4[0], licenseUrl: BY4[1], sourceUrl: page, file, durationSec, notes: `${pick ? 'PICK. ' : ''}${notes}` });
}
const sfx = chatter.map(([id, user, lic, url, title, notes]) => {
  const file = `audio/sfx/town_chatter/${id}.mp3`;
  return { id: `town_chatter/${id}`, category: 'town_chatter', title, author: user, license: lic[0], licenseUrl: lic[1], sourceUrl: `https://freesound.org/people/${user}/sounds/${id}/`, file, durationSec: get(url, file), loopable: false, notes: `Freesound hq preview (mp3). ${notes}` };
});
console.log('music', upsert(join(root, 'audio/music/manifest.json'), music), 'sfx', upsert(join(root, 'audio/sfx/manifest.json'), sfx));
