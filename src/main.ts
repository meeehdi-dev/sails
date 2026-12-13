import { catalog } from './assets/catalog.ts';
import { ColorManagement, Vector3 } from 'three';
import { createAmbience } from './audio/ambience.ts';
import { createCityAudio } from './audio/city.ts';
import { createWeatherAudio } from './audio/weather.ts';
import { createAudio } from './audio/engine.ts';
import { createMusicDirector, type MusicCommand, type MusicTrack } from './audio/music.ts';
import { makeAudioState } from './audio/state.ts';
import { createBoat as createBoatModel } from './boat/model.ts';
import { createDropDetector } from './boat/drop.ts';
import { MAX_SPEED, createBoat, stepBoat } from './boat/physics.ts';
import { createBowSpray } from './boat/spray.ts';
import { createChaseCamera } from './camera.ts';
import { DEFAULT_PITCH, createInput } from './input.ts';
import { createOcean } from './ocean/ocean.ts';
import { packWake, pushWake, createWake } from './ocean/wake.ts';
import {
  WP,
  waveParams,
  waveStrength,
  setWaveHeading,
  calmAt,
  calmCount,
  setCalmSources,
  waveHeight,
  wavePhase,
} from './ocean/waves.ts';
import { makeWeather, weatherAt, weatherFor } from './sky/weather.ts';
import { parseParams } from './params.ts';
import { createBeacons } from './render/beacons.ts';
import { createRenderer } from './render/renderer.ts';
import { createZoo } from './render/zoo.ts';
import { createAutosave, loadSave, writeSave } from './save.ts';
import type { Settings } from './settings.ts';
import type { ThemeId } from './world/themes.ts';
import { createRain } from './sky/rain.ts';
import { createSky } from './sky/sky.ts';
import { createSkyStars } from './sky/skystars.ts';
import { createTelescope } from './sky/telescope.ts';
import { demoSky, loadSky, mergeSky, saveSky } from './sky/skylog.ts';
import { createWindTrails } from './sky/trails.ts';
import { setWindSeed, windAt, windWeather, windBase, type Wind } from './world/wind.ts';
import { createDebugUI } from './ui/debug.ts';
import { createDiscovery, REARM_DIST } from './world/discovery.ts';
import { loadDiscovered, markDiscovered } from './discovered.ts';
import { createMap, type MapMark } from './ui/map.ts';
import {
  chartGhost,
  chartIsle,
  chartSecret,
  chartVisited,
  demoCharts,
  loadCharts,
  saveCharts,
  type Charts,
} from './charts.ts';
import { createCharting, islandById } from './world/charting.ts';
import { SHORE } from './world/shore.ts';
import { loadProfile, saveProfile } from './profile.ts';
import { createOnline } from './net/online.ts';
import { createGestureHud } from './players/hud.ts';
import { HUD_R, createRemotes } from './players/remote.ts';
import { serverConfig } from './net/client.ts';
import { createClockFeed, loadOffset } from './net/clocksync.ts';
import { outbox } from './net/outbox.ts';
import { cellsAround, claimIsland, fetchCharts, handleClaims } from './net/shared.ts';
import { emptyShared, loadShared, mergeCharted, saveShared, type SharedCharts } from './sharedcharts.ts';
import { createShell } from './ui/shell.ts';
import { createCabin } from './cabin/cabin.ts';
import { createGarden } from './plant/garden.ts';
import { defaultGarden } from './plant/store.ts';
import { speciesById, speciesForTheme } from './plant/species.ts';
import { plant as plantSeed, emptyPot } from './plant/growth.ts';
import { createPlantPanel } from './ui/plantpanel.ts';
import { createCabinItems } from './cabin/items.ts';
import { createBottles } from './bottles/bottles.ts';
import { createDrawer } from './bottles/drawer.ts';
import { createFinds } from './bottles/finds.ts';
import { loadLog } from './bottles/log.ts';
import { newBottleId } from './bottles/pick.ts';
import { clearOfIslands } from './bottles/spawn.ts';
import { addThrow, loadThrows, throwsLeft } from './bottles/throws.ts';
import { createWriter } from './bottles/writer.ts';
import { BOTTLE_RANGE_M, DAILY_ERROR } from './shared/bottles.ts';
import {
  fetchBottles,
  fetchMine,
  handleBottles,
  mergeRemote,
  nearestRemote,
  postBottle,
  postFound,
  type RemoteBottle,
} from './net/sharedbottles.ts';
import { loadFish } from './fishing/log.ts';
import { demoFish } from './fishing/demo.ts';
import { SPECIES as FISH_SPECIES } from './fishing/species.ts';
import { createFishLog } from './ui/fishlog.ts';
import { createFishZoo } from './render/fishzoo.ts';
import { DOCK_LEAVE } from './requests/dock.ts';
import { createCargo } from './requests/cargo.ts';
import { createRequests, PROMPT_DELIVER } from './requests/requests-ui.ts';
import { createFishing, FISH_SOUNDS, type FishSound, type Landed } from './fishing/fishing.ts';
import { recordCatch } from './fishing/log.ts';
import { catchSentence } from './fishing/text.ts';
import {
  fetchFish,
  firstNoteTarget,
  handleCatches,
  applyAck,
  mergeFish,
  newCatchId,
  postCatch,
  type WorldFish,
} from './net/sharedfish.ts';
import { createCatchCard } from './ui/catchcard.ts';
import { createPrompt } from './ui/prompt.ts';
import { createLanterns, LANTERN_PROMPT } from './lanterns/lanterns.ts';
import { fetchLanterns, handleLanterns, postLantern } from './net/sharedlanterns.ts';
import { loadOwn } from './cairns/store.ts';
import { fetchCairn, handleStones, postStone, requeueStones } from './net/sharedcairns.ts';
import { fetchSky, handleStars, pendingStars, postStar, requeueStars } from './net/sharedsky.ts';
import { createCairns, CAIRN_PROMPT, CAIRN_RANGE } from './cairns/cairns.ts';
import { createLetter } from './ui/letter.ts';
import { createStampbook } from './ui/stampbook.ts';
import { addBonus, collectStamps } from './stamps/stamps.ts';
import { demoStamps } from './stamps/demo.ts';
import { cityById, type AtlasCity } from './world/atlas.ts';
import { G, NOISE_PERIOD, TIME_PERIOD } from './uniforms.ts';
import { createIslands } from './world/islands.ts';
import { createSecrets } from './render/secrets.ts';
import {
  SECRET_NAMES,
  VISIT_R,
  nearestSecret,
  secretById,
  secretStampId,
  secretsNear,
  type Secret,
} from './world/secrets.ts';
import { liveIslands, nearestCity, nearestIsland, type NearestCity } from './world/query.ts';
import { createWildlife, type Wildlife } from './wildlife/wildlife.ts';
import { parseSpecies } from './wildlife/spawn.ts';
import { THEMES } from './world/themes.ts';
import { createOrigin, rebase, recenter, type Shift } from './world/origin.ts';
import { bindSession, getSnapshot } from './world/session.ts';
import { WORLD_SEED, WORLD_SPAWN, type WorldSnapshot } from './world/state.ts';
import { debugOffsetMs, worldClock, type WorldClock } from './world/clock.ts';
import { FESTIVALS, festivalAt, festivalOffsetMs, reminderDue } from './world/festival.ts';
import { createFestive } from './render/festive.ts';
import { festivalStampId } from './stamps/stamps.ts';
import { randomStart } from './world/start.ts';

// Colors are authored in display space and passed straight through (no sRGB conversion).
ColorManagement.enabled = false;

const container = document.getElementById('app');
if (!container) throw new Error('#app missing');

const params = parseParams(location.search);
const STEP = 1 / 60,
  MAX_STEPS = 5;

// Boot: save -> settings -> start world (URL params win when given, else the saved world, else a random point on the shared sea).
const save = loadSave();
let settings: Settings = save.settings;
const urlWorld = [params.seed, params.x, params.z, params.yaw].some((v) => v !== null);
// A ?seed other than the shared one is a dev session: its world is never saved.
const devSeed = params.seed !== null && params.seed !== WORLD_SEED;
// A forced festival (?debug&festival) is a no-save session too: nothing it does may reach storage.
const noSave = devSeed || params.festival !== null;
const freshStart = (): WorldSnapshot => ({
  seed: WORLD_SEED,
  ...randomStart(Math.random),
  yaw: Math.random() * Math.PI * 2,
});
const start: WorldSnapshot = urlWorld
  ? {
      seed: params.seed ?? WORLD_SEED,
      x: params.x ?? WORLD_SPAWN.x,
      z: params.z ?? WORLD_SPAWN.z,
      yaw: params.yaw ?? 0,
    }
  : (save.world ?? freshStart());

// ?debug&secret=<kind>: start 16 m south of the nearest hidden spot of that kind, facing it.
if (params.secret) {
  const sp = nearestSecret(start.x, start.z, params.secret, start.seed, 24, params.city);
  if (sp) Object.assign(start, { x: sp.x, z: sp.z + 16, yaw: 0 });
}

// The sim runs in world coordinates (doubles); rendering uses local = world - origin (floating origin).
const origin = createOrigin(start.x, start.z);
const shift: Shift = { x: 0, z: 0 };
let seed = start.seed;

const r = createRenderer(container);
r.sunShadow = params.sunShadow;
r.lampShadow = params.lampShadow;
const sky = createSky(r.scene);
const skyStars = createSkyStars(r.scene);
const trails = createWindTrails(r.scene);
const rain = createRain(r.scene);
const wind: Wind = { x: 0, z: 0, strength: 0 };
const seedWind = (): void => {
  setWindSeed(seed);
  setWaveHeading(windBase());
};
seedWind();
const ocean = createOcean(r.scene, r.underRT);
const islands = createIslands(r.scene, origin, seed, WORLD_SPAWN, params.city);
const beacons = createBeacons(r.scene, seed, params.city);
const festive = createFestive(r.scene, seed, params.city);
const festivals: ThemeId[] = []; // themes celebrating now (reused)
const secrets = createSecrets(r.scene, origin, seed, params.city);
const model = createBoatModel(r.scene);
const boat = createBoat(start.x, start.z, start.yaw);
const wake = createWake();
const drop = createDropDetector(),
  bowSpray = createBowSpray(r.scene);
let dropLvl = 0;
const input = createInput(r.gl.domElement, params.pitch ?? DEFAULT_PITCH);
if (params.dist !== null) input.camDist = params.dist; // ?dist=<m>: orbit distance
input.orbitYaw = params.camyaw ?? 0; // ?camyaw=<rad>: fixed orbit for screenshots
const cam = createChaseCamera(r.camera, start.yaw);
// The hour and moon come from the shared world clock; ?hour / ?moon set a fixed debug offset (S22 adds the server offset).
const debugClockMs = params.festival
  ? festivalOffsetMs(Date.now(), params.festival) // ?debug&festival=<theme>: 23:00 on that theme's festival night
  : debugOffsetMs(Date.now(), params.hour, params.moon);
// The server offset (slewed, stored for offline starts) adds to the debug offset. Fixed ?hour/?moon sessions skip it: they must stay put.
const clockFeed = createClockFeed(params.hour !== null || params.moon !== null || params.festival ? 0 : loadOffset());
let clockOffsetMs = debugClockMs + clockFeed.target;
const world: WorldClock = { worldSec: 0, hour: 0, day: 0, moon: 0, night: false };
worldClock(Date.now() + clockOffsetMs, world);
const weather = makeWeather();
const clock = { hour: world.hour, moon: world.moon, auto: true };
const ui = createDebugUI(params.debug, clock, input, r);
const audio = createAudio();
const audioState = makeAudioState();
const cityAudio = createCityAudio(audio);
const ambience = createAmbience(audio, nearestIsland);
const weatherAudio = createWeatherAudio(audio);
islands.update(boat.x, boat.z, true);
secrets.update(boat.x, boat.z, true);

// Music: the director decides, the engine plays.
const musicTracks: readonly MusicTrack[] = catalog.music;
const music = createMusicDirector(musicTracks, Math.random);
const runMusic = (c: MusicCommand | null): void => {
  if (c?.type === 'play') audio.playMusic(c.track.url, c.fadeIn);
  else if (c?.type === 'fadeOut') audio.fadeOutMusic(c.duration);
};
audio.onMusicEnded(() => music.onEnded());
/** Hook for later slices (wildlife etc.): plays a stinger if nothing is playing and the cooldown allows. */
export const musicStinger = (event: string): void => runMusic(music.stinger(event, musicT));
let musicT = 0,
  musicNext = 0; // music clock: advances only while playing

function applySettings(s: Settings): void {
  const q = params.quality ?? s.quality;
  r.setDprCap(s.dprCap);
  r.setQuality(q);
  trails.setQuality(q);
  rain.setQuality(q);
  r.shadows = params.shadows ?? q !== 'low';
  ocean.setQuality(q);
  islands.setQuality(q);
  audio.setVolumes(s.muted ? { ...s.volume, master: 0 } : s.volume);
  boatLoad = model.setBoat(s.boat);
}
let boatLoad: Promise<void> = Promise.resolve();
if (params.boat) settings = { ...settings, boat: params.boat }; // ?boat=<id> wins at boot only
applySettings(settings);

// The next position fix may jump (first fix, load, teleport): the server accepts that once a minute.
let tpPending = true;
let started = false; // false until the first start: nothing to save yet
bindSession({
  getSnapshot: (): WorldSnapshot => ({ seed, x: boat.x, z: boat.z, yaw: boat.yaw }),
  applySnapshot(s) {
    seed = s.seed;
    seedWind();
    beacons.setSeed(seed);
    festive.setSeed(seed);
    tpPending = true;
    boat.x = s.x;
    boat.z = s.z;
    boat.yaw = s.yaw;
    boat.speed = 0;
    boat.yawRate = 0;
    recenter(origin, s.x, s.z);
    wake.t.fill(-1e9);
    islands.setWorld(seed, WORLD_SPAWN);
    islands.update(boat.x, boat.z, true);
    secrets.setWorld(seed);
    secrets.update(boat.x, boat.z, true);
    cam.snap(s.yaw);
  },
});

const autosave = createAutosave(
  () => (started && !noSave && !params.secret ? getSnapshot() : null),
  () => settings,
);
// Wildlife: created at the first start (its GLBs load lazily after that); events are for the audio/music hooks.
let wildlife: Wildlife | null = null;
function begin(): void {
  started = true;
  if (!wildlife) {
    const wq = new URLSearchParams(location.search);
    wildlife = createWildlife(r.scene, {
      nearestIsland,
      getSeed: () => seed,
      cityTheme: params.city,
      force: parseSpecies(wq.get('wildlife')),
      forceEscort: wq.get('wildlife') === 'flock',
      rate: Number(wq.get('wildlifeRate')) || 1,
      warm: Number(wq.get('warm') ?? 8),
    });
    wildlife.onEvent((e) => {
      ambience.onWildlife(e);
      if (e.type === 'whaleSighted') musicStinger('whale');
    });
  }
  autosave.start();
  startMusic();
}
// Music begins only once sailing has started AND audio is unlocked (else the director would wait for a track that never plays).
let musicStarted = false;
function startMusic(): void {
  if (musicStarted || !started || audio.graph()?.ctx.state !== 'running') return;
  musicStarted = true;
  musicT = 0;
  musicNext = 1;
  runMusic(music.start(musicT, clock.hour));
}
const unlock = (): void => {
  void audio
    .unlock()
    .then(() => {
      ambience.start();
      weatherAudio.start();
      startMusic();
      void loadBottleSounds();
      void loadFishSounds();
      loadHorn();
      if (audio.graph()?.ctx.state === 'running') removeGestures();
    })
    .catch(() => {});
};
// The first gesture of any kind unlocks audio (ambience plays on the title); listeners stay until the context is actually running.
const GESTURES = ['pointerdown', 'keydown', 'wheel'] as const;
const removeGestures = (): void => {
  for (const e of GESTURES) window.removeEventListener(e, unlock, true);
};
for (const e of GESTURES) window.addEventListener(e, unlock, true);

const discovery = createDiscovery();
const nearDock = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;
const nearLantern = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;
const nearCity = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;
let discoverySeed = -1;
const map = createMap();
const charting = createCharting();
let charts: Charts = { ghost: [], visited: [], isles: [], secrets: [] };
const CHARTING_DT = 0.25; // charting checks run at ~4 Hz
let chartingT = 0;
const nearSecrets: Secret[] = [];
// Mark arrays live here and are handed to the map by reference; an event appends or removes one entry.
const chartMarks = {
  visited: [] as MapMark[],
  ghost: [] as MapMark[],
  silhouette: [] as MapMark[],
  secret: [] as MapMark[],
  first: [] as MapMark[],
  others: [] as MapMark[],
};
const markOf = (id: string, silhouette: boolean): MapMark | null => {
  const i = islandById(id, seed);
  if (!i) return null;
  return silhouette ? { id, x: i.x, z: i.z, r: i.r * SHORE } : { id, x: i.x, z: i.z };
};
const marksOf = (ids: readonly string[], silhouette = false): MapMark[] =>
  ids.map((id) => markOf(id, silhouette)).filter((m): m is MapMark => m !== null);
function resetChartMarks(): void {
  chartMarks.visited = marksOf(charts.visited);
  chartMarks.ghost = marksOf(charts.ghost);
  chartMarks.silhouette = marksOf(charts.isles, true);
  chartMarks.secret = charts.secrets
    .map((id) => secretById(id, seed, params.city))
    .filter((q): q is Secret => q !== null)
    .map((q) => ({ id: q.id, x: q.x, z: q.z }));
  for (const l of ['visited', 'ghost', 'silhouette', 'secret'] as const) map.setMarks(l, chartMarks[l]);
  refreshSharedMarks();
}
function addChartMark(layer: 'visited' | 'ghost' | 'silhouette', id: string): void {
  const m = markOf(id, layer === 'silhouette');
  if (m) chartMarks[layer].push(m);
  map.setMarks(layer, chartMarks[layer]); // same array: refreshes the legend
  if (layer !== 'ghost') refreshSharedMarks(); // a visit or a pass hides that island's ◌
}
/** Visiting a hidden spot: a mark on the chart and a bonus stamp (a ?debug&secret session saves nothing). */
function foundSecret(q: Secret): void {
  if (!chartSecret(charts, q.id)) return;
  const save = !noSave && !params.chartsDemo && !params.secret;
  if (save) saveCharts(seed, charts);
  chartMarks.secret.push({ id: q.id, x: q.x, z: q.z });
  map.setMarks('secret', chartMarks.secret);
  const id = secretStampId(q, seed);
  if (save && addBonus({ kind: 'secret', id, at: Date.now() })) stampbook.markNew(`secret:${id}`);
  shell.announce('Hidden spot found', SECRET_NAMES[q.kind]);
}
function dropGhostMark(id: string): void {
  const i = chartMarks.ghost.findIndex((m) => m.id === id);
  if (i >= 0) chartMarks.ghost.splice(i, 1);
  map.setMarks('ghost', chartMarks.ghost);
}

// Shared map: first discoverers. Claims go through the outbox; replies and chart fetches fill `shared` (★ yours, ◌ others').
let shared: SharedCharts = emptyShared();
// Debug teleports and dev seeds never claim, fetch or drain: they would give away firsts for places nobody sailed to.
const claimsOn =
  !noSave &&
  !params.chartsDemo &&
  !(params.debug && (params.x !== null || params.z !== null || params.secret !== null));
const sharedOn = (): boolean => claimsOn && seed === WORLD_SEED;
let bannerFreeAt = 0; // arrival banners last ~5 s; later ones in the same burst wait their turn
function queueBanner(kicker: string | null, name: string, sub?: string): void {
  const wait = Math.max(0, bannerFreeAt - Date.now());
  bannerFreeAt = Date.now() + wait + 5300;
  if (wait === 0) shell.announce(kicker, name, sub);
  else window.setTimeout(() => shell.announce(kicker, name, sub), wait);
}
const giftWaiting = new Map<string, () => void>(); // seed gift per city, shown after the first-discoverer line
const pendingClaims = new Map<string, { name: string; at: number; city: boolean }>(); // fresh arrivals waiting for the server's word
const dateText = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
function refreshSharedMarks(): void {
  const mine = new Set([...charts.visited, ...charts.isles]);
  chartMarks.first = marksOf(Object.keys(shared.firsts));
  chartMarks.others = marksOf(Object.keys(shared.others).filter((id) => !mine.has(id)));
  map.setMarks('first', chartMarks.first);
  map.setMarks('others', chartMarks.others);
}
function applyClaim(id: string, res: { first: { name: string; at: number }; you: boolean }): void {
  if (mergeCharted(shared, [{ id, you: res.you, ...res.first }]) && sharedOn()) saveShared(seed, shared);
  refreshSharedMarks();
  const p = pendingClaims.get(id);
  pendingClaims.delete(id);
  if (p && p.city && Date.now() - p.at <= 15_000) {
    if (res.you) queueBanner('You are the first to find', p.name);
    else queueBanner('Island discovered', p.name, `First discovered by ${res.first.name} · ${dateText(res.first.at)}`);
  }
  giftWaiting.get(id)?.();
}
function claimFresh(id: string, name: string, city: boolean): void {
  if (!sharedOn()) return;
  pendingClaims.set(id, { name, at: Date.now(), city });
  claimIsland(outbox, id);
}
let chartsFetchAt = 0,
  chartsFetchCell = '',
  chartsFetching = false,
  chartsNextTry = 0;
/** Others' discoveries around the boat: when it enters a new cell or every 2 minutes; offline does nothing. */
function refreshSharedCharts(): void {
  if (chartsFetching || !sharedOn() || online.status !== 'online') return;
  const key = `${Math.floor(boat.x / 512)},${Math.floor(boat.z / 512)}`;
  const now = Date.now();
  if (now < chartsNextTry || (key === chartsFetchCell && now - chartsFetchAt < 120_000)) return;
  chartsNextTry = now + 30_000; // a failing server is asked at most twice a minute
  chartsFetching = true;
  void fetchCharts(online, cellsAround(boat.x, boat.z, 3)).then((list) => {
    chartsFetching = false;
    if (!list) return;
    chartsFetchAt = Date.now();
    chartsFetchCell = key;
    if (mergeCharted(shared, list)) saveShared(seed, shared);
    refreshSharedMarks();
  });
}

// Stamp sounds load on first use (the audio graph exists once unlocked).
const stampSounds: Partial<Record<'stamp' | 'page-turn', AudioBuffer>> = {};
let stampLoad: Promise<void> | null = null;
const loadStampSounds = (): Promise<void> =>
  (stampLoad ??= Promise.all(
    (['stamp', 'page-turn'] as const).map((name) =>
      audio
        .loadBuffer(catalog.audio[name]!.url)
        .then((b) => void (stampSounds[name] = b))
        .catch(() => {}),
    ),
  ).then(() => {}));
const bookOpts = {
  play(name: 'stamp' | 'page-turn'): void {
    const buf = stampSounds[name];
    if (buf) audio.playOneShot(buf, { gain: 0.8 });
  },
  canOpen: () => (shell.state === 'playing' || shell.state === 'paused') && !stampbook.isOpen && !fishLog.isOpen,
  onChange(open: boolean): void {
    if (open) void loadStampSounds();
  },
};
const skyLog = params.sky !== null ? demoSky(params.sky, WORLD_SEED, Date.now()) : loadSky();
const stampbook = createStampbook({
  ...bookOpts,
  getWorldSec: () => world.worldSec,
  getSky: () => ({ log: skyLog, seed }),
  getStamps: () => (params.debug && params.stampbook !== null ? demoStamps() : collectStamps(seed, params.city)),
});
const fishLog = createFishLog({
  ...bookOpts,
  getEntries: () => (params.fishlog ? demoFish() : loadFish()),
  getWorld: () => worldFish,
  onChange(open: boolean): void {
    bookOpts.onChange(open);
    fishWant = open;
  },
});

// Bottles: a floating bottle every 10-20 min of sailing; the letter overlay is shared (requests reuse it later).
const bottleSounds: Partial<Record<'clink' | 'cork-pop' | 'splash-small-1', AudioBuffer>> = {};
let bottleLoad: Promise<void> | null = null;
const loadBottleSounds = (): Promise<void> =>
  (bottleLoad ??= Promise.all(
    (['clink', 'cork-pop', 'splash-small-1'] as const).map((name) =>
      audio
        .loadBuffer(catalog.audio[name]!.url)
        .then((b) => void (bottleSounds[name] = b))
        .catch(() => {}),
    ),
  ).then(() => {}));
const letter = createLetter();
const finds = createFinds({
  letter,
  map,
  getSeed: () => seed,
  persist: () => !noSave,
  playSong: (theme) => cityAudio.play(theme, 75),
  stamped: (key) => stampbook.markNew(key),
});
const bottles = createBottles(r.scene, {
  getSeed: () => seed,
  cityTheme: params.city,
  known: () => charts.visited,
  secrets: () => charts.secrets,
  setOrbit: (site, warm) => wildlife?.setOrbit(site, warm),
  play(sound, lx, y, lz) {
    const buf = bottleSounds[sound];
    if (buf) audio.playOneShot(buf, { x: lx, y, z: lz, gain: sound === 'clink' ? 0.9 : 0.8 });
  },
  onPickup(b, debug) {
    finds.receive(b, debug);
    if (b.source === 'remote' && bottlesOn()) postFound(outbox, b.id); // the first finder claims it for good
  },
  forceKind: params.bottle,
  remote(x, z) {
    const pick = nearestRemote(remotePool, x, z, BOTTLE_RANGE_M);
    if (pick) remotePool.splice(remotePool.indexOf(pick), 1); // floating now; a fetch brings it back if it is lost
    return pick;
  },
  remoteFirst: params.bottleRemote,
});
// Player bottles: throws and finds go through the outbox; others' unfound bottles are fetched per area into a pool the spawner draws from.
// Dev seeds, no-save sessions, forced themes, debug clocks and debug teleports stay local (the ?bottlethrow / ?bottleremote helpers override the teleport rule).
const bottlesOn = (): boolean =>
  seed === WORLD_SEED &&
  !noSave &&
  params.city === null &&
  params.hour === null &&
  params.moon === null &&
  (params.bottleThrow ||
    params.bottleRemote ||
    !(params.debug && (params.x !== null || params.z !== null || params.secret !== null)));
let remotePool: RemoteBottle[] = [];
let bottlesFetchAt = 0,
  bottlesFetchCell = '',
  bottlesFetching = false,
  bottlesNextTry = 0,
  mineNextTry = 0;
/** Others' bottles around the boat: on entering a new cell or every 3 minutes; at most one try per 30 s, failures included. */
function refreshBottles(): void {
  if (bottlesFetching || !bottlesOn() || online.status !== 'online') return;
  const key = `${Math.floor(boat.x / 512)},${Math.floor(boat.z / 512)}`;
  const now = Date.now();
  if (now < bottlesNextTry || (key === bottlesFetchCell && now - bottlesFetchAt < 180_000)) return;
  bottlesNextTry = now + 30_000;
  bottlesFetching = true;
  void fetchBottles(online, cellsAround(boat.x, boat.z, 2)).then((list) => {
    bottlesFetching = false;
    if (!list) return;
    bottlesFetchAt = Date.now();
    bottlesFetchCell = key;
    const skip = new Set(loadLog().map((f) => f.bottle.id));
    if (bottles.floatingId) skip.add(bottles.floatingId);
    remotePool = mergeRemote(list, skip);
  });
}
const writer = createWriter({
  getName: () => profile.name,
  letterOpen: () => letter.isOpen,
  left: () => throwsLeft(loadThrows(), Date.now()),
  async mine() {
    if (!bottlesOn() || online.status !== 'online' || Date.now() < mineNextTry) return null;
    mineNextTry = Date.now() + 30_000;
    const m = await fetchMine(online);
    if (!m) return null;
    return {
      left: m.left,
      note: m.found > 0 ? `Your bottles were found ${m.found} ${m.found === 1 ? 'time' : 'times'}.` : null,
    };
  },
  throwIt(phrases) {
    const d = 14,
      tx = boat.x + Math.sin(boat.yaw) * d,
      tz = boat.z + Math.cos(boat.yaw) * d;
    if (!clearOfIslands(tx, tz, seed)) return 'Too close to land. Sail into open water to throw it.';
    throwBottle(phrases, tx, tz);
    writer.close(); // before the drawer, so focus is not handed back into a hidden root
    drawer.close();
    if (shell.state === 'paused') shell.resume();
    return null;
  },
});
function throwBottle(phrases: readonly string[], tx: number, tz: number): void {
  if (bottlesOn() && !noSave) addThrow(Date.now());
  if (bottlesOn()) postBottle(outbox, newBottleId(), phrases, tx, tz);
  bottles.toss(boat.x, boat.z, tx, tz);
  void loadBottleSounds();
  shell.announce(null, 'The bottle is away');
}
// Fishing: F casts when the boat is nearly still; a catch opens the card (keep / release).
const fishSounds: Partial<Record<FishSound, AudioBuffer>> = {};
let fishLoad: Promise<void> | null = null;
const loadFishSounds = (): Promise<void> =>
  (fishLoad ??= Promise.all(
    FISH_SOUNDS.map((name) =>
      audio
        .loadBuffer(catalog.audio[name]!.url)
        .then((b) => void (fishSounds[name] = b))
        .catch(() => {}),
    ),
  ).then(() => {}));
const catchCard = createCatchCard(letter);
const fishPersist = (): boolean => !noSave && !params.fish && params.catchId === null;
function showCatch(l: Landed): void {
  const sentence = catchSentence(l.place, l.hour, l.weather);
  const first = !loadFish().some((e) => e.id === l.species.id);
  const catchId = newCatchId();
  // posted only when it is also saved locally, so the server's counts and the log never disagree
  if (fishPostOn() && fishPersist()) postCatch(outbox, catchId, l.species.id, l.cm, Date.now() + clockOffsetMs);
  catchCard.show(
    {
      catchId,
      species: l.species,
      cm: l.cm,
      sentence,
      note: first ? 'A new kind for your log.' : 'Keep it for the log, or let it go.',
    },
    (keep) => {
      if (keep) {
        if (fishPersist())
          recordCatch({ id: l.species.id, cm: l.cm, at: Date.now(), hour: l.hour, place: l.place, weather: l.weather });
      } else {
        const buf = fishSounds['splash-small-2'];
        if (buf) audio.playOneShot(buf, { gain: 0.7 });
      }
      fishing.finish();
    },
  );
}
// Fish online: every landed fish (kept or released) is posted; the server says who was first and how many were caught. Dev seeds, no-save
// sessions, forced clocks/weather/cities and debug teleports stay local; ?debug&fish / ?debug&catch catches are not saved, so they are not posted either.
const fishPostOn = (): boolean =>
  seed === WORLD_SEED &&
  !noSave &&
  params.hour === null &&
  params.moon === null &&
  !params.festival &&
  params.weather === null &&
  params.city === null &&
  !(params.debug && (params.x !== null || params.z !== null || params.secret !== null));
const worldFish: WorldFish = new Map();
let fishFetching = false,
  fishWant = false,
  fishNextAt = 0;
/** Wanted from opening the log until a fetch succeeds (the session may still be connecting): at most one try per 30 s, failures included. */
function refreshFish(): void {
  if (fishFetching || !fishPostOn() || online.status !== 'online' || Date.now() < fishNextAt) return;
  fishNextAt = Date.now() + 30_000;
  fishFetching = true;
  void fetchFish(online).then((res) => {
    fishFetching = false;
    if (!res) return; // fishWant stays: the next try comes after the 30 s gap, while the log is open
    fishWant = false;
    mergeFish(worldFish, res);
    fishLog.repaint();
  });
}
const fishing = createFishing({
  scene: r.scene,
  boat: model.group,
  boatId: () => settings.boat,
  play(sound, x, y, z, gain) {
    const buf = fishSounds[sound];
    if (buf) audio.playOneShot(buf, { x, y, z, gain });
  },
  enabled: () =>
    shell.state === 'playing' &&
    !telescope.active &&
    !cairns.focused &&
    !letter.isOpen &&
    !drawer.isOpen &&
    !stampbook.isOpen &&
    !fishLog.isOpen &&
    !map.isOpen &&
    !catchCard.isOpen,
  assist: () => settings.biteAssist,
  clock,
  weather,
  festival: (theme) => festivals.includes(theme),
  note(text) {
    if (text) shell.announce(null, text);
  },
  onLanded: showCatch,
});
const cargo = createCargo(model.slots);
const prompt = createPrompt({
  enabled: () =>
    shell.state === 'playing' &&
    !cairns.focused &&
    !letter.isOpen &&
    !drawer.isOpen &&
    !stampbook.isOpen &&
    !fishLog.isOpen &&
    !map.isOpen,
  use: (id) => (id === LANTERN_PROMPT ? lanterns.use() : id === CAIRN_PROMPT ? cairns.use() : requests.use(id)),
});
const lanterns = createLanterns(r.scene, {
  getSeed: () => seed,
  force: params.city,
  persist: () => !noSave,
  showPrompt: (id, label) => prompt.show(id, label),
  hidePrompt: (id) => prompt.hide(id),
  deliveryBusy: () => letter.isOpen || prompt.id === PROMPT_DELIVER,
  restorePrompt: () => requests.repaint(),
  demo: params.lanterns,
  autoRelease: params.lanternRelease,
  onRelease(l, cityId) {
    if (lanternsPostOn()) postLantern(outbox, l, cityId);
  },
});
// Lanterns online: dev seeds, no-save sessions, debug teleports and a debug clock never post (the server would refuse a daytime one).
const lanternsPostOn = (): boolean =>
  seed === WORLD_SEED &&
  !noSave &&
  params.hour === null &&
  params.moon === null &&
  params.city === null &&
  (params.lanternRelease || !(params.debug && (params.x !== null || params.z !== null || params.secret !== null)));
let lanternsFetchAt = 0,
  lanternsFetchCell = '',
  lanternsFetching = false,
  lanternsNextTry = 0;
/** Others' lanterns around the boat: on entering a new cell or every 3 minutes; offline does nothing. */
function refreshLanterns(): void {
  if (lanternsFetching || seed !== WORLD_SEED || online.status !== 'online') return;
  const key = `${Math.floor(boat.x / 512)},${Math.floor(boat.z / 512)}`;
  const now = Date.now();
  if (now < lanternsNextTry || (key === lanternsFetchCell && now - lanternsFetchAt < 180_000)) return;
  lanternsNextTry = now + 30_000;
  lanternsFetching = true;
  void fetchLanterns(online, cellsAround(boat.x, boat.z, 2)).then((list) => {
    lanternsFetching = false;
    if (!list) return;
    lanternsFetchAt = Date.now();
    lanternsFetchCell = key;
    lanterns.setRemote(list);
  });
}
// Cairns: a stone pile beside each city dock; the dock prompt adds a stone, C (or a tap) focuses the pile.
const nearCairn = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;
const cairns = createCairns(r.scene, {
  canvas: r.gl.domElement,
  audio,
  getSeed: () => seed,
  force: params.city,
  persist: () => cairnsOn(),
  name: () => profile.name,
  showPrompt: (id, label) => prompt.show(id, label),
  hidePrompt: (id) => prompt.hide(id),
  slotFree: () => prompt.id === null || prompt.id === CAIRN_PROMPT,
  restorePrompt: () => requests.repaint(),
  enabled: () => shell.state === 'playing' && !telescope.active && !overlayOpen(),
  dragDist: () => input.dragDist,
  releaseKeys: () => input.reset(),
  onPlace: (cid, sid) => {
    if (cairnsOn()) postStone(outbox, cid, sid);
  },
  notice: (text) => shell.announce(null, text),
  demo: params.cairn,
  focusDemo: params.cairnFocus,
});
// Cairns online: dev seeds, no-save sessions, demo piles, forced themes and debug teleports stay local.
const cairnsOn = (): boolean =>
  seed === WORLD_SEED &&
  !noSave &&
  params.cairn === null &&
  params.city === null &&
  !(params.debug && (params.x !== null || params.z !== null || params.secret !== null));
const cairnFetched = new Map<string, number>();
let cairnNear = false,
  cairnFetching = false,
  cairnFocusWas = false,
  cairnNextTry = 0;
/** The server's stack for the cairn you are near: on arrival, on focus and every 3 minutes; at most one try per 30 s, failures included. */
function refreshCairn(): void {
  const focusEdge = cairns.focused && !cairnFocusWas;
  cairnFocusWas = cairns.focused;
  const cid = cairnNear ? nearCairn.id : '';
  if (!cid || cairnFetching || !cairnsOn() || online.status !== 'online') return;
  const now = Date.now(),
    last = cairnFetched.get(cid);
  if (now < cairnNextTry || (last !== undefined && !focusEdge && now - last < 180_000)) return;
  cairnNextTry = now + 30_000;
  cairnFetching = true;
  const epoch = cairns.epoch;
  void fetchCairn(online, cid).then((list) => {
    cairnFetching = false;
    if (!list || epoch !== cairns.epoch) return; // an ack or refusal landed meanwhile: this answer may predate it
    cairnFetched.set(cid, Date.now());
    cairns.setRemote(cid, list);
  });
}
// Shared constellations: finds go through the outbox; the server's found stars merge into the log, polled every ~2 min at night.
// ?hour / ?moon / ?festival shift the clock: their finds would be judged at the wrong time, so they stay local
const skyOn = (): boolean =>
  seed === WORLD_SEED &&
  !noSave &&
  params.sky === null &&
  params.hour === null &&
  params.moon === null &&
  !params.festival;
let skyFetching = false,
  skyNextAt = 0,
  skyPoll = 0,
  skyCount = -1;
/** At most one try per 30 s, failures included; at night every 2 min, and once on arrival. */
function refreshSharedSky(night: boolean): void {
  if (skyFetching || !skyOn() || online.status !== 'online') return;
  const now = Date.now();
  if (now < skyNextAt || (skyPoll > 0 && (!night || now < skyPoll))) return;
  skyNextAt = now + 30_000;
  skyFetching = true;
  void fetchSky(online).then((res) => {
    skyFetching = false;
    if (!res) return;
    skyPoll = Date.now() + 120_000;
    const before = skyLog.finds.length;
    const { added } = mergeSky(skyLog, res, seed, pendingStars(outbox));
    saveSky(skyLog); // keeps `by` and the floor, so a taken find is not posted again after a reload
    if (skyCount === skyLog.finds.length && before === skyLog.finds.length && added.length === 0) return;
    skyCount = skyLog.finds.length;
    telescope.sync(skyCount === 0 ? 0 : added.length);
  });
}
// Telescope (T): found stars shine in the sky; a twinkling hidden star is the hint to look for it.
const overlayOpen = (): boolean =>
  letter.isOpen || drawer.isOpen || stampbook.isOpen || fishLog.isOpen || map.isOpen || catchCard.isOpen;
const telescope = createTelescope({
  camera: r.camera,
  canvas: r.gl.domElement,
  stars: skyStars,
  audio,
  log: skyLog,
  getSeed: () => seed,
  persist: () => !noSave && params.sky === null && !params.twinkle,
  onFind(k, i, at) {
    if (!skyOn()) return;
    postStar(outbox, k, i, at);
    skyNextAt = Math.min(skyNextAt, Date.now() + 5_000); // a completion advances k: look soon (still 30 s after the last try)
    skyPoll = 0;
  },
  enabled: () => shell.state === 'playing' && !overlayOpen() && !cairns.focused,
  announce: (kicker, name, sub) => shell.announce(kicker, name, sub),
  forceTwinkle: params.twinkle,
  holdAt60: params.telescope === 'hold',
  wide: params.telescope === 'wide',
});
const debugRequests = params.request !== null || params.cargo.length > 0;
const requests = createRequests({
  letter,
  map,
  cargo,
  getSeed: () => seed,
  force: params.city,
  persist: () => !noSave && !debugRequests,
  isKnown: (id) => charts.visited.includes(id) || loadDiscovered(seed).some((e) => e.id === id),
  showPrompt: (id, label) => prompt.show(id, label),
  hidePrompt: (id) => prompt.hide(id),
  stamped: (key) => stampbook.markNew(key),
  forceOffer: params.request === null || params.request === 'any' ? null : params.request,
  forceAboard: params.cargo,
  forceOpen: params.requestOpen,
  onDelivered(kind, cityId) {
    const c = kind === 'plant' || kind === 'cutting' ? cityById(cityId, seed, params.city) : null;
    if (!c) return;
    const sp = speciesForTheme(c.theme);
    if (garden.addSeed(sp.id)) shell.announce('A cutting for your sill', `${sp.name} seeds`);
  },
});
const drawer = createDrawer({
  getActive: () => requests.list(),
  getFound: () => loadLog(),
  write: () => writer.open(),
  read: (f) => finds.read(f),
  canOpen: () => shell.state === 'playing' || shell.state === 'paused',
  letterOpen: () => letter.isOpen || writer.isOpen,
});

// The windowsill plant grows one stage per local date sailed 5+ min; an open porthole in the rain waters it.
const garden = createGarden({
  persist: () => !noSave && !params.plant,
  ...(params.plant
    ? {
        initial: (() => {
          const g = defaultGarden(),
            p = plantSeed(emptyPot(), speciesById(params.plant.species) ? params.plant.species : 'bougainvillea', 0);
          g.pots[0] =
            params.plant.species === 'empty'
              ? emptyPot()
              : { ...p, stage: params.plant.stage, water: params.plant.water, watered: true };
          g.seeds = { monstera: 2, glowcap: 1, 'sakura-bonsai': 3 };
          return g;
        })(),
      }
    : {}),
});
let dripBuf: AudioBuffer | null = null;
const plantPanel = createPlantPanel({
  garden,
  letter,
  canOpen: () => shell.state === 'paused',
  onWater() {
    if (dripBuf) audio.playOneShot(dripBuf, { gain: 0.9, rate: 1.1 });
  },
});
garden.onChange((w) => {
  if (w === 'rain' && dripBuf) audio.playOneShot(dripBuf, { gain: 0.5, rate: 0.9 });
});

const profile = loadProfile();
let recoveryNotice = false; // shown once, at the next moment the player is sailing
const online = createOnline({
  config: serverConfig(import.meta.env, location.search, location),
  profile,
  saveProfile,
  readProfile: loadProfile,
  clock: params.hour !== null || params.moon !== null || params.festival ? createClockFeed(0) : clockFeed,
  outbox,
  onStatus: (s) => shell.setNetStatus(s),
  onRegistered: () => (recoveryNotice = true),
});
// Live presence (S24): other players' boats, their gestures, and ours.
let hornBuf: AudioBuffer | null = null;
const loadHorn = (): void =>
  void audio
    .loadBuffer(catalog.audio['boat-horn']!.url)
    .then((b) => void (hornBuf = b))
    .catch(() => {});
const playHorn = (x: number, y: number, z: number): void => {
  if (hornBuf) audio.playOneShot(hornBuf, { x, y, z, gain: 0.9 });
  else if (audio.graph()) loadHorn();
};
const remotes = createRemotes({
  scene: r.scene,
  camera: r.camera,
  height: waveHeight,
  horn: playHorn,
  anchored: (name) => queueBanner(null, `Anchored alongside ${name}`),
});
online.subscribe((m) => {
  if (seed === WORLD_SEED) remotes.handle(m, performance.now());
});
const gestureHud = createGestureHud({
  enabled: () => input.enabled,
  use(kind) {
    online.send({ t: 'gesture', kind });
    remotes.selfGesture(kind, performance.now());
  },
  now: () => performance.now(),
});
let posT = 0;
const cabinItems = createCabinItems();
if (fishPostOn())
  handleCatches(outbox, online, (id, species, ack) => {
    if (!ack) return;
    applyAck(worldFish, species, ack, profile.name ?? 'You', Date.now());
    if (!ack.first) return;
    const text = "You're the first sailor to catch this!";
    if (firstNoteTarget(catchCard.shownCatchId, id) === 'card') catchCard.setNote(text);
    else shell.announce(null, text, FISH_SPECIES.find((s) => s.id === species)?.name);
  });
if (claimsOn) handleClaims(outbox, online, applyClaim);
if (bottlesOn())
  handleBottles(outbox, online, (status, error) => {
    if (status === 409 && error === DAILY_ERROR) shell.announce(null, 'The sea sent your bottle back: three a day.');
  });
if (lanternsPostOn()) handleLanterns(outbox, online, (id, at, sd) => lanterns.ack(id, at, sd));
if (cairnsOn()) {
  handleStones(outbox, online, (cid, sid, res) => {
    if (res === 'ok') cairns.ack(cid, sid);
    else {
      cairns.reject(cid, sid, res === 'twice');
      cairnFetched.delete(cid); // the pile changed under us: look again soon
    }
  });
  // saved stones the server never acknowledged (a restart, a dropped entry) go up again; enqueue is idempotent by stone id
  requeueStones(outbox, loadOwn());
}
if (skyOn()) {
  // taken or refused: look again soon (still 30 s after the last try); a find someone else made first keeps shining under their name
  handleStars(outbox, online, (k, i, res) => {
    if (res === 'refused') {
      // the server says it was never a real find (not twinkling, old constellation): forget it
      const at = skyLog.finds.findIndex((f) => f.k === k && f.i === i && f.by === undefined);
      if (at >= 0) skyLog.finds.splice(at, 1);
      saveSky(skyLog);
      telescope.sync(0);
    }
    if (res !== 'ok') skyNextAt = Math.min(skyNextAt, Date.now());
  });
  requeueStars(outbox, skyLog, seed); // finds made offline or never acknowledged; enqueue is idempotent by k:i
}
const shell = createShell({
  items: cabinItems,
  initialSettings: settings,
  initialName: profile.name,
  onNameChange(name) {
    profile.name = name;
    saveProfile(profile);
    online.nameChanged();
  },
  getRecovery: () => profile.recovery,
  onRestore: (code) => online.recover(code),
  hasSave: save.world !== null,
  onEscape: () => map.close(),
  onStart() {
    unlock();
    begin();
  },
  onPause() {
    autosave.flush();
    audio.setPaused(true);
  },
  onResume() {
    audio.setPaused(false);
  },
  onSettingsChange(s) {
    settings = s;
    applySettings(s);
    writeSave({
      version: 1,
      settings: s,
      world: started && !noSave && !params.secret ? getSnapshot() : save.world,
      savedAt: Date.now(),
    });
  },
});
shell.setNetStatus(online.status);

// The pause menu is the cabin: its objects are registry items, and the DOM list in the shell mirrors the same registry.
const cabin = createCabin(
  r,
  cabinItems,
  {
    porthole: () => shell.resume(),
    stampbook: () => stampbook.open(),
    letters: () => drawer.open(),
    chart: () => {
      shell.resume();
      map.open();
    },
    settings: () => shell.openSettings(),
    credits: () => shell.openCredits(),
    fishlog: () => fishLog.open(),
    aquarium: (id) => fishLog.open(id),
    plant: () => {
      if (!dripBuf)
        void audio
          .loadBuffer(catalog.audio['drip']!.url)
          .then((b) => void (dripBuf = b))
          .catch(() => {});
      plantPanel.open();
    },
  },
  () => (params.fishlog ? demoFish() : loadFish()),
  garden,
  params.cabin,
); // ?debug&cabin settles at once (headless screenshots run at ~2 fps)
if (params.cabin) document.getElementById('ui')?.style.setProperty('display', 'none');

const zooParam = new URLSearchParams(location.search).get('zoo');
const zoo = zooParam === null ? null : createZoo(r.scene, zooParam); // ?zoo[=url#size=4,...]: model showcase
const fishZoo = params.fishzoo ? createFishZoo(r.scene) : null; // ?debug&fishzoo: all species in 3D
const fwd = new Vector3();
const mod = (v: number, m: number): number => ((v % m) + m) % m;
const IDLE = { throttle: 0, steer: 0 };
// On the title, a plain click on the sea starts sailing; a drag only moves the camera.
r.gl.domElement.addEventListener('pointerup', () => {
  if (input.dragDist < 6) {
    shell.sceneClick();
    if (fishing.biting && !telescope.active) fishing.press(); // a tap lands the fish
  }
});
// Festivals: a banner about a minute before dusk, and a gold stamp (+ a seed for the sill) for arriving at a celebrating town.
const FEST_NEAR = 150,
  FEST_LEAD_S = 60,
  FEST_EVERY = 0.5;
const festStamped = new Set<string>();
let festT = 0,
  lastRemind = -1;
const upcoming: ThemeId[] = [];
function festivalTick(dt: number): void {
  festT += dt;
  if (festT < FEST_EVERY) return;
  festT = 0;
  if (settings.festivalReminder) {
    const start = reminderDue(world.worldSec, FEST_LEAD_S, lastRemind);
    if (start >= 0) {
      lastRemind = start;
      const names = festivalAt(start + 1, upcoming).map((t) => FESTIVALS[t].name);
      shell.announce('Festival tonight', names.join(' · '), 'Begins at dusk, in about a minute');
    }
  }
  const n = festive.near;
  if (!n.active || n.dist > FEST_NEAR || festStamped.has(n.id)) return;
  festStamped.add(n.id);
  if (noSave) return; // debug sessions save nothing
  const stampId = festivalStampId(n.theme, n.id);
  if (!addBonus({ kind: 'festival', id: stampId, at: Date.now(), ink: '#b07d12' })) return;
  stampbook.markNew(`festival:${stampId}`);
  shell.announce('Festival stamp', FESTIVALS[n.theme].name);
  const sp = speciesForTheme(n.theme);
  if (garden.addSeed(sp.id)) window.setTimeout(() => shell.announce('A festival seed', sp.name), 4500);
}
let scopeWas = false;
let heldThrottle: number | null = null,
  bottleDebug = false,
  bottleThrown = false,
  fishDebug = false;
let last = performance.now(),
  acc = 0,
  T = 0;
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  T += dt;
  // The world stays alive in the pause menus (multiplayer later): only player input is gated. The title pins the boat; the world clock always runs.
  const playing = shell.state === 'playing';
  if (recoveryNotice && playing) {
    recoveryNotice = false;
    shell.announce(null, 'Your sailor is saved', 'A recovery code is waiting in Settings.');
  }
  const title = shell.atTitle || shell.state === 'loading';
  const live = !title;
  input.enabled =
    playing &&
    !cairns.focused &&
    !telescope.active &&
    !stampbook.isOpen &&
    !fishLog.isOpen &&
    !letter.isOpen &&
    !drawer.isOpen;
  input.cameraEnabled = (playing && !telescope.active && !cairns.focused) || title; // the title lets you look around the boat
  if (playing && musicStarted) {
    musicT += dt;
    if (musicT >= musicNext) {
      musicNext = musicT + 1;
      runMusic(music.update(musicT, clock.hour, ambience.quiet, cityAudio.near));
    }
  }
  clockOffsetMs = debugClockMs + clockFeed.step(dt);
  worldClock(Date.now() + clockOffsetMs, world);
  if (clock.auto) {
    clock.hour = world.hour;
    clock.moon = world.moon;
  }
  // Weather: a pure function of world time (?weather overrides). Caps only lower wind and waves, for the CPU and the GPU alike.
  if (params.weather) weatherFor(params.weather, weather);
  else weatherAt(world.worldSec, seed, weather);
  windWeather.cap = weather.windCap;
  waveParams.cap = weather.waveCap;
  G.uWaveStr.value = waveStrength();
  festivalAt(world.worldSec, festivals);
  boat.worldSec = world.worldSec; // wind (physics and visuals) runs on world time: the same for every player

  // input → fixed-step sim (world coordinates)
  input.poll();
  // paused: throttle idles so the boat coasts to a stop; the set throttle comes back on resume. title: bobs in place
  if (live && !playing) {
    heldThrottle ??= boat.throttle;
    boat.throttle = 0;
  } else if (heldThrottle !== null) {
    boat.throttle = heldThrottle;
    heldThrottle = null;
  }
  acc += dt;
  const ctl = playing ? input : IDLE;
  const hx = boat.x,
    hz = boat.z,
    hy = boat.yaw;
  for (let i = 0; i < MAX_STEPS && acc >= STEP; i++, acc -= STEP)
    stepBoat(boat, ctl, STEP, waveHeight, islands.circles);
  if (title) {
    boat.x = hx;
    boat.z = hz;
    boat.yaw = hy;
    boat.speed = 0;
    boat.yawRate = 0;
  } // bob in place: heave/pitch/roll still run
  if (acc > STEP) acc = 0; // dropped frames: don't spiral
  // bow vertical speed (bow is 2.2 m ahead); at rest a wave only laps the hull, so the splash scales with speed
  dropLvl = drop.step(dt, boat.heaveV + boat.pitchV * 2.2) * (0.12 + 0.88 * Math.min(1, Math.abs(boat.speed) / 4)); // 4 m/s: a typical cruise
  islands.update(boat.x, boat.z); // no-op unless the boat changed cell
  secrets.update(boat.x, boat.z);
  if (live) {
    if (discoverySeed !== seed) {
      discoverySeed = seed;
      const found = loadDiscovered(seed).map((e) => e.id);
      discovery.reset(found);
      charts = params.chartsDemo ? demoCharts(seed, boat.x, boat.z) : loadCharts(seed);
      shared = sharedOn() ? loadShared(seed) : emptyShared();
      chartsFetchCell = '';
      let changed = false;
      for (const id of found) changed = chartVisited(charts, id) || changed;
      if (changed && !noSave && !params.chartsDemo) saveCharts(seed, charts);
      charting.reset([...charts.ghost, ...charts.visited], charts.isles);
      resetChartMarks();
      finds.resetMarks();
      const shown = params.chartsDemo ? [...found, ...charts.visited] : found; // the demo's visited city shows its icon too
      map.setCities(shown.map((id) => cityById(id, seed, params.city)).filter((c): c is AtlasCity => c !== null));
    }
    const ev = discovery.update(nearestCity(boat.x, boat.z, nearCity, REARM_DIST) ? nearCity : null);
    if (ev?.kind === 'left') shell.announce(null, 'Open sea');
    else if (ev) {
      const first = ev.kind === 'discovered';
      if (first) {
        if (!noSave) markDiscovered(seed, ev.id, { at: Date.now(), hour: clock.hour, moon: clock.moon });
        stampbook.markNew(`city:${seed}:${ev.id}`);
        claimFresh(ev.id, ev.name, true);
        map.addCity({ id: ev.id, name: ev.name, theme: ev.theme, x: nearCity.x, z: nearCity.z });
        requests.refresh(); // a destination just found: its circle becomes a marker
        const wasGhost = charts.ghost.includes(ev.id);
        if (chartVisited(charts, ev.id)) {
          if (!noSave && !params.chartsDemo) saveCharts(seed, charts);
          if (wasGhost) dropGhostMark(ev.id);
          addChartMark('visited', ev.id);
        }
      }
      queueBanner(first ? 'Island discovered' : null, ev.name, THEMES[ev.theme].label);
      if (first) {
        const gift = garden.cityGift(ev.theme);
        if (gift) {
          // waits for the server's line (if one is coming), at most 6 s
          let done = false;
          const show = (): void => {
            if (done) return;
            done = true;
            giftWaiting.delete(ev.id);
            queueBanner('A seed from the harbour', gift.name);
          };
          if (pendingClaims.has(ev.id)) {
            giftWaiting.set(ev.id, () => window.setTimeout(show, 0));
            window.setTimeout(show, 6000);
          } else window.setTimeout(show, 4500);
        }
      }
    }
  }

  chartingT += dt;
  if (live && playing && chartingT >= CHARTING_DT) {
    chartingT = 0;
    let changed = false;
    for (const c of charting.update(boat.x, boat.z, world.worldSec, sky.env.lampFade, seed, params.city)) {
      if (c.kind === 'sighted' ? chartGhost(charts, c.id) : !c.city && chartIsle(charts, c.id)) {
        changed = true;
        addChartMark(c.kind === 'sighted' ? 'ghost' : 'silhouette', c.id);
        if (c.kind === 'passed') claimFresh(c.id, 'An uncharted island', false);
      }
    }
    if (changed && !noSave && !params.chartsDemo) saveCharts(seed, charts);
    refreshSharedCharts();
    refreshLanterns();
    refreshBottles();
    for (const q of secretsNear(boat.x, boat.z, VISIT_R, seed, nearSecrets, params.city)) foundSecret(q);
  }

  // floating origin: everything below is local = world - origin
  if (rebase(origin, boat.x, boat.z, shift)) {
    cam.shift(shift.x, shift.z);
    islands.reposition();
    secrets.reposition();
  }
  const ox = origin.x,
    oz = origin.z;
  wavePhase(ox, oz, T, WP);
  setCalmSources(liveIslands(), boat.x, boat.z, ox, oz);
  ocean.setCalmCount(calmCount()); // calm water near islands (CPU + uCalm)
  G.uTime.value = T % TIME_PERIOD; // noise/animation clock; shuffles once an hour (see noise.glsl)
  G.uNoiseOff.value.set(mod(ox, NOISE_PERIOD), mod(oz, NOISE_PERIOD));
  pushWake(wake, boat.x, boat.z, boat.yaw, boat.speed, T);
  packWake(wake, T, ocean.wake, ox, oz);
  model.apply(boat, ox, oz);
  bowSpray.update(dt, boat, dropLvl, ox, oz);
  const flash = remotes.selfFlash(now);
  remotes.update({
    nowMs: now,
    dt,
    t: boat.t,
    x: boat.x,
    z: boat.z,
    speed: boat.speed,
    y: model.group.position.y,
    ox,
    oz,
    playing,
  });
  gestureHud.update(playing && remotes.nearest.dist <= HUD_R);
  posT += dt;
  if (live && posT >= 0.2 && seed === WORLD_SEED) {
    posT = 0;
    const tp = tpPending;
    tpPending = false;
    online.send({
      t: 'pos',
      tp,
      x: boat.x,
      z: boat.z,
      yaw: boat.yaw,
      speed: boat.speed,
      boat: settings.boat,
      lamp: flash >= 0 ? flash === 1 : input.lampOn,
    });
  }

  // environment
  sky.update(clock.hour, clock.moon, weather);
  model.updateLamp(flash >= 0 ? flash === 1 : input.lampOn, T, sky.env.lampFade);
  islands.setNight(sky.env.lampFade);
  beacons.update(dt, boat.x, boat.z, world.worldSec, sky.env.lampFade, weather.mist, ox, oz);
  festive.update(dt, boat.x, boat.z, world.worldSec, sky.env.lampFade, festivals, ox, oz);
  if (live && playing) festivalTick(dt);
  ocean.follow(boat.x - ox, boat.z - oz);
  windAt(boat.worldSec, wind); // same clock as the boat physics
  sky.updateClouds(boat.x, boat.z, ox, oz, wind, dt);
  trails.update(
    dt,
    wind,
    boat.x,
    boat.z,
    ox,
    oz,
    sky.env.lampFade,
    boat.yaw,
    r.camera.position.x,
    r.camera.position.y,
    r.camera.position.z,
  );

  // camera
  if (params.camyaw !== null) input.idle = 0;
  cam.update(dt, T, boat, model.group.position.y, input, ox, oz);
  if (telescope.active !== scopeWas) {
    scopeWas = telescope.active;
    if (scopeWas) input.reset(); // held steering keys must not stick through the telescope
  }
  telescope.update(dt, world.worldSec, weather, sky.env.stars);
  telescope.apply();
  cairnNear = nearestCity(boat.x, boat.z, nearCairn, CAIRN_RANGE);
  refreshSharedSky(sky.env.stars > 0.2);
  if (fishWant) refreshFish();
  cairns.update(dt, boat, ox, oz, playing, cairnNear ? nearCairn : null, r.camera);
  cairns.apply(r.camera);
  refreshCairn();
  garden.tick(
    dt,
    playing &&
      Math.abs(boat.speed) > 0.5 &&
      !stampbook.isOpen &&
      !fishLog.isOpen &&
      !letter.isOpen &&
      !drawer.isOpen &&
      !map.isOpen &&
      !catchCard.isOpen,
  );
  garden.rain(weather.rain + weather.drizzle * 0.5 > 0.25);
  cabin.update(dt, shell.inCabin, T, boat.roll);
  cabin.blendCamera(r.camera, model.group, boat.roll);
  r.cabin = cabin.k > 0;
  if (live)
    requests.update(
      boat.x,
      boat.z,
      boat.speed,
      nearestCity(boat.x, boat.z, nearDock, DOCK_LEAVE) ? nearDock : null,
      playing,
    );
  if (live)
    lanterns.update(
      T,
      boat,
      ox,
      oz,
      world.worldSec,
      world.night,
      sky.env.lampFade,
      playing,
      nearestCity(boat.x, boat.z, nearLantern, DOCK_LEAVE) ? nearLantern : null,
      r.camera,
    );
  cargo.update(dt);
  prompt.update();
  if (live) wildlife?.update(dt, T, boat, clock.hour, origin, params.quality ?? settings.quality);
  if (live) {
    if (params.bottle !== null && started && playing && !bottleDebug) {
      bottleDebug = true;
      if (params.bottleOpen) finds.receive(bottles.fresh(boat), true);
      else bottles.spawnNear(boat, params.bottleDist ?? 150);
      void loadBottleSounds();
    }
    if (params.bottleThrow && started && playing && !bottleThrown) {
      bottleThrown = true;
      throwBottle(['hello', 'sunset', 'wave'], boat.x + Math.sin(boat.yaw) * 14, boat.z + Math.cos(boat.yaw) * 14);
    }
    bottles.update(dt, T, boat, ox, oz, sky.env.lampFade, playing);
  }
  fishing.update(dt, T, boat, input, ox, oz);
  if (live && started && playing && fishDebug === false && (params.fish || params.catchId !== null)) {
    fishDebug = true;
    void loadFishSounds();
    if (params.catchId !== null) showCatch(fishing.debugLand(params.catchId));
    else if (params.fish) fishing.debug(params.fish, boat);
  }
  zoo?.update(T, dt, r.camera, boat.x - ox, boat.z - oz, ox, oz);
  fishZoo?.update(T, r.camera, boat.x - ox, boat.z - oz);
  sky.dome.position.copy(r.camera.position);
  rain.update(r.camera, weather, wind, world.worldSec, seed);

  // audio: LOCAL coordinates for both listener and sources
  const a = audioState;
  a.speed = boat.speed;
  a.maxSpeed = MAX_SPEED;
  a.heaveVel = boat.heaveV;
  a.waveHeight = boat.heave;
  a.rollVel = boat.rollV;
  a.calm = calmAt(boat.x, boat.z);
  a.quiet = ambience.quiet;
  a.windStrength = wind.strength; // true wind: only a small share of the apparent wind (see audio/state.ts)
  a.night = sky.env.lampFade;
  a.x = boat.x - ox;
  a.y = model.group.position.y;
  a.z = boat.z - oz;
  a.fx = -Math.sin(boat.yaw);
  a.fz = -Math.cos(boat.yaw);
  audio.update(a, dt);
  ambience.update(dt, boat, sky.env.lampFade, ox, oz, dropLvl);
  cityAudio.update(dt, boat.x, boat.z, ox, oz, sky.env.lampFade, festive.near);
  const cp = r.camera.position;
  weatherAudio.update(
    dt,
    world.worldSec,
    seed,
    weather,
    sky.env.lampFade,
    ambience.quiet,
    cp.x,
    cp.z,
    boat.x - ox,
    boat.z - oz,
    beacons.horn,
    cabin.roof,
  );
  r.camera.getWorldDirection(fwd);
  audio.setListener(cp.x, cp.y, cp.z, fwd.x, fwd.y, fwd.z, r.camera.up.x, r.camera.up.y, r.camera.up.z);

  r.setShadowFocus(boat.x - ox, boat.z - oz, ox, oz);
  r.render(ocean.mesh);
  ui.update(dt, boat.speed, seed, boat.x, boat.z, weather);
  map.update(playing, boat.x, boat.z, boat.yaw, boat.speed);
}

frame(performance.now()); // first frame before the loading screen goes away
r.gl.setAnimationLoop(frame);
// Only the selected boat's GLB is awaited before the title; setBoat never rejects.
void boatLoad.then(() => {
  if (
    params.autostart ||
    params.cabin ||
    params.plantPanel ||
    (params.debug && params.stampbook !== null) ||
    params.fishlogOpen !== null
  )
    shell.begin();
  else shell.ready();
  if (params.cabin) shell.pause();
  if (params.telescope) telescope.open();
  if (params.plantPanel) plantPanel.open();
  if (params.debug && params.stampbook !== null)
    stampbook.open(params.stampbook, params.almanac ? 'almanac' : params.sky !== null ? 'sky' : 'stamps');
  if (params.fishlogOpen !== null) fishLog.open(params.fishlogOpen || undefined);
});
