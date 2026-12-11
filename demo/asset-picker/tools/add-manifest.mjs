// Appends the Freesound + generated sfx entries to candidates/audio/sfx/manifest.json (idempotent). Run from anywhere.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'candidates');
const mf = join(root, 'audio/sfx/manifest.json');
const m = JSON.parse(readFileSync(mf, 'utf8'));
const L = { cc0: ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'], by: ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'], by3: ['CC BY 3.0', 'https://creativecommons.org/licenses/by/3.0/'], nc: ['CC BY-NC 4.0', 'https://creativecommons.org/licenses/by-nc/4.0/'], nc3: ['CC BY-NC 3.0', 'https://creativecommons.org/licenses/by-nc/3.0/'] };
// [category, id, user, license, title, notes]
const fs = [
 ['whale','171945','RebekahDay','cc0','LowWhalesong.wav','Low whale song, 16 s; real recording'],
 ['whale','361423','taure','cc0','Whalesong.wav','Whale song, 46 s'],
 ['whale','706246','kevp888','by','CD_LUMIERE_006FX_Whale_1.wav','Whale call, short'],
 ['whale','706332','kevp888','by','CD_LUMIERE_007FX_Whale_2.wav','Whale call, short'],
 ['whale','860890','Wavewire','by','Ambience_Whalesong','Whale song ambience; may contain processing'],
 ['whale','325289','listeningtowhales','nc3','16 Little Beat.aif','Hydrophone whale recording (NC)'],
 ['whale_blow','834489','mrkultra','nc','blue_whale_blow_1','Blue whale blow; unverified by ear'],
 ['whale_blow','834491','mrkultra','nc','blue_whale_blow_3','Blue whale blow; unverified by ear'],
 ['whale_blow','834492','mrkultra','nc','blue_whale_blow_4','Blue whale blow; unverified by ear'],
 ['dolphin','437947','craigsmith','cc0','G12-15-Dolphins Underwater.wav','Underwater dolphins, mono'],
 ['dolphin','324114','listeningtowhales','nc3','07 Bottlenose Dolphins with Humpback Whales.aif','Dolphins + humpbacks'],
 ['dolphin','210837','abrez','by3','Dolphin Song 2.mp3','Dolphin vocalisations'],
];
const gen = [
 ['whale_gen','gen_song_deep','Generated deep whale song (low moans, upsweeps, long reverb)'],
 ['whale_gen','gen_song_humpback','Generated humpback-ish song (moans, cries, glides)'],
 ['whale_gen','gen_song_haunt','Generated eerie whale song (long tail)'],
 ['dolphin_gen','gen_whistle_up','Generated dolphin upward whistles + click trains'],
 ['dolphin_gen','gen_whistle_down','Generated dolphin downward whistles + click trains'],
 ['whale_blow_gen','gen_blow','Generated whale blow: noise burst + spray hiss'],
];
const probe = (file) => { const [sr, ch, d] = execFileSync('ffprobe', ['-v','error','-show_entries','stream=sample_rate,channels:format=duration','-of','csv=p=0', join(root, file)]).toString().trim().split(/[\n,]/); return { durationSec: Math.round(+d*10)/10, channels: +ch, sampleRate: +sr }; };
const add = (e) => { if (!m.some((x) => x.id === e.id)) m.push(e); };
for (const [c, id, u, l, t, n] of fs) { const file = `audio/sfx/${c}/${id}.mp3`; add({ id: `${c}/${id}`, category: c, title: t, author: u, license: L[l][0], licenseUrl: L[l][1], sourceUrl: `https://freesound.org/people/${u}/sounds/${id}/`, file, ...probe(file), loopable: false, notes: `Freesound hq preview (mp3). ${n}` }); }
for (const [c, id, n] of gen) { const file = `audio/sfx/${c}/${id}.mp3`; add({ id: `${c}/${id}`, category: c, title: id, author: 'generated (Sails)', license: 'CC0 (generated)', sourceUrl: 'demo/asset-picker/tools/gen-whale.mjs', file, ...probe(file), loopable: false, notes: n }); }
writeFileSync(mf, JSON.stringify(m, null, 1) + '\n');
console.log(m.length, 'entries');
