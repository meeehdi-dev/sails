import { catalog } from './assets/catalog.ts';
import { BOATS, boatEntry } from './boat/catalog.ts';
import { ColorManagement, Vector3 } from 'three';
import { createAmbience } from './audio/ambience.ts';
import { createCityAudio } from './audio/city.ts';
import { createWeatherAudio } from './audio/weather.ts';
import { createAudio } from './audio/engine.ts';
import { createMusicDirector, type MusicCommand, type MusicTrack } from './audio/music.ts';
import { makeAudioState } from './audio/state.ts';
import { knockGain, thudGain } from './audio/mix.ts';
import { createBoat as createBoatModel } from './boat/model.ts';
import { createDropDetector } from './boat/drop.ts';
import { MAX_SPEED, createBoat, settleSails, stepBoat } from './boat/physics.ts';
import { bumpBoats } from './boat/bump.ts';
import { berthSide, createMoor, moorAt, stepMoor } from './boat/moor.ts';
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
  depthBelow,
  waveHeight,
  wavePhase,
} from './ocean/waves.ts';
import { auroraAt, auroraShown } from './sky/aurora.ts';
import { makeWeather, timeOfDay, weatherAt, weatherFor } from './sky/weather.ts';
import { parseParams } from './params.ts';
import { createBeacons, lightFogFor } from './render/beacons.ts';
import { createRenderer } from './render/renderer.ts';
import { createZoo } from './render/zoo.ts';
import { createAutosave, loadSave, writeSave } from './save.ts';
import { removeLegacyKeys } from './store.ts';
import type { Settings } from './settings.ts';
import type { ThemeId } from './world/themes.ts';
import { createRain } from './sky/rain.ts';
import { createSky } from './sky/sky.ts';
import { createWindTrails } from './sky/trails.ts';
import { setWindSeed, windAt, windCalm, windWeather, windBase, type Wind } from './world/wind.ts';
import { createDebugUI } from './ui/debug.ts';
import { createDiscovery, REARM_DIST } from './world/discovery.ts';
import { createMap, type MapMark } from './ui/map.ts';
import { createCharting, islandById } from './world/charting.ts';
import { GROUND, SHORE } from './world/shore.ts';
import { decodeProfileCode, encodeProfileCode, loadProfile, saveProfile } from './profile.ts';
import { createOnline } from './net/online.ts';
import {
  EPOCH_KEY,
  clearStoneKeys,
  clearWipedState,
  epochAction,
  hasOldState,
  readEpoch,
  writeEpoch,
} from './net/epoch.ts';
import { createGestureHud } from './players/hud.ts';
import { HUD_R, createRemotes } from './players/remote.ts';
import { createClient, serverConfig } from './net/client.ts';
import { createClockFeed, loadOffset } from './net/clocksync.ts';
import { outbox } from './net/outbox.ts';
import { createPending } from './net/pendingvisits.ts';
import { cellsAround, fetchCharts, fetchRecentCharts, fetchVisits, postVisit, visitRetryMs } from './net/shared.ts';
import {
  applyVisit,
  chartsOf,
  demoCharts,
  emptyCharts,
  emptyShared,
  mergeCharted,
  type Charts,
  type SharedCharts,
} from './net/sharedmap.ts';
import type { VisitKind, VisitRes, VisitRow } from './shared/discoveries.ts';
import { createShell } from './ui/shell.ts';
import { createCabin } from './cabin/cabin.ts';
import { createGarden } from './plant/garden.ts';
import { defaultGarden } from './plant/store.ts';
import { speciesById, speciesForTheme } from './plant/species.ts';
import { plant as plantSeed, emptyPot } from './plant/growth.ts';
import { createPlantFocus } from './ui/plantfocus.ts';
import { createCabinItems } from './cabin/items.ts';
import { createPrompt } from './ui/prompt.ts';
import { loadOwn } from './cairns/store.ts';
import { fetchCairn, handleStones, postStone, requeueStones } from './net/sharedcairns.ts';
import { createCairns, CAIRN_PROMPT, CAIRN_RANGE } from './cairns/cairns.ts';
import { createStampbook } from './ui/stampbook.ts';
import { createPoems } from './poems/poems.ts';
import { createFinaleLantern } from './poems/finale.ts';
import { dockOf } from './world/dock.ts';
import { collectStamps } from './stamps/stamps.ts';
import { demoStamps } from './stamps/demo.ts';
import { cityById, type AtlasCity } from './world/atlas.ts';
import { G, NOISE_PERIOD, TIME_PERIOD } from './uniforms.ts';
import { createIslands } from './world/islands.ts';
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
import { islandsNear } from './world/gen.ts';
import { randomStart, startBeside } from './world/start.ts';

// Colors are authored in display space and passed straight through (no sRGB conversion).
ColorManagement.enabled = false;

const container = document.getElementById('app');
if (!container) throw new Error('#app missing');

const params = parseParams(location.search);
const STEP = 1 / 60,
  MAX_STEPS = 5;

// Boot: save -> settings -> start world (URL params win when given, else the saved world, else a random point on the shared sea).
removeLegacyKeys(); // the discovery, chart and stamp stores moved to the server
const save = loadSave();
let settings: Settings = save.settings;
const urlWorld = [params.seed, params.x, params.z, params.yaw].some((v) => v !== null);
// A ?seed other than the shared one is a dev session: its world is never saved.
const devSeed = params.seed !== null && params.seed !== WORLD_SEED;
// A forced festival (?debug&festival) is a no-save session too: nothing it does may reach storage.
const noSave = devSeed || params.festival !== null || params.form !== null || params.poems !== null;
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
  : save.world && islandsNear(save.world.x, save.world.z, 0, save.world.seed, []).length === 0
    ? save.world
    : freshStart(); // a save on an island (the world generator changed) starts fresh

// ?debug&form=<form>: start beside the nearest formation of that form, facing it.
if (params.form) {
  const p = startBeside(params.form, start, start.seed);
  if (p) Object.assign(start, p);
}

// The sim runs in world coordinates (doubles); rendering uses local = world - origin (floating origin).
const origin = createOrigin(start.x, start.z);
const shift: Shift = { x: 0, z: 0 };
let seed = start.seed;

const r = createRenderer(container);
r.sunShadow = params.sunShadow;
r.lampShadow = params.lampShadow;
const sky = createSky(r.scene);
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
const beacons = createBeacons(r.scene, seed, params.city, params.beam);
const festive = createFestive(r.scene, seed, params.city);
const festivals: ThemeId[] = []; // themes celebrating now (reused)
const model = createBoatModel(r.scene);
const boat = createBoat(start.x, start.z, start.yaw);
const moor = createMoor(),
  moorIsland = { x: 0, z: 0, r: 0 };
const wake = createWake();
const drop = createDropDetector(),
  bowSpray = createBowSpray(r.scene);
let dropLvl = 0;
const input = createInput(r.gl.domElement, params.pitch ?? DEFAULT_PITCH);
if (params.debug && new URLSearchParams(location.search).get('lamp') === '0') input.lampOn = false; // ?debug&lamp=0: start with the lamp off (screenshots)
if (params.dist !== null) input.camDist = params.dist; // ?dist=<m>: orbit distance
input.orbitPitch = params.campitch ?? input.orbitPitch;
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
if (params.throttle !== null) {
  boat.throttle = params.throttle; // ?debug&throttle=<x>: held (no input in headless runs); the sail state starts settled
  boat.worldSec = world.worldSec;
  settleSails(boat);
}
const weather = makeWeather();
const CLEAR = makeWeather(); // ?debug&aurora ignores the weather
const clock = { hour: world.hour, moon: world.moon, auto: true };
if (!params.post) {
  r.godrays = 0;
  r.fx = { haze: 0, bloom: 0, grade: 0, vignette: 0, grain: 0, flare: 0, reflect: 0 };
}
const ui = createDebugUI(params.debug, clock, input, r, params);
const audio = createAudio();
const audioState = makeAudioState();
const cityAudio = createCityAudio(audio);
const ambience = createAmbience(audio, nearestIsland);
const weatherAudio = createWeatherAudio(audio);
islands.update(boat.x, boat.z, true);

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
  boat.sails = !!boatEntry(s.boat).rig; // until the load settles
  boatLoad = model.setBoat(s.boat).then(() => {
    boat.sails = !!boatEntry(model.boatId).rig; // the boat actually loaded (a failed load falls back)
  });
}
let boatLoad: Promise<void> = Promise.resolve();
if (params.boat) settings = { ...settings, boat: params.boat }; // ?boat=<id> wins at boot only
applySettings(settings);

// The next position fix may jump (first fix, load, teleport): the server accepts that once a minute.
let tpPending = true;
let anchoredPrev = false, // last seen boat.anchored: a change plays the anchor sounds
  anchorSfxAt = 0; // T at which the follow-up knock plays (0: none)
let resetting = false; // a world reset is reloading the page: nothing may write the old position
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
    boat.speed = boat.slip = 0;
    boat.yawRate = 0;
    boat.anchored = anchoredPrev = false;
    anchorSfxAt = 0;
    recenter(origin, s.x, s.z);
    wake.t.fill(-1e9);
    islands.setWorld(seed, WORLD_SPAWN);
    islands.update(boat.x, boat.z, true);
    cam.snap(s.yaw);
  },
});

const autosave = createAutosave(
  () => (started && !noSave && !resetting ? getSnapshot() : null),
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
// Music begins once audio is unlocked (at the title it plays through the cabin radio; else the director would wait for a track that never plays).
let musicStarted = false;
function startMusic(): void {
  if (musicStarted || audio.graph()?.ctx.state !== 'running') return;
  musicStarted = true;
  musicT = 0;
  musicNext = 1;
  runMusic(music.start(musicT, clock.hour));
}
let thudBuf: AudioBuffer | null = null,
  knockBuf: AudioBuffer | null = null,
  splashBuf: AudioBuffer | null = null,
  creakDropBuf: AudioBuffer | null = null;
const creakRaiseBufs: AudioBuffer[] = [];
let bumpLoading = false;
const loadBumpSounds = (): void => {
  if (bumpLoading || (thudBuf && knockBuf && splashBuf && creakDropBuf && creakRaiseBufs.filter(Boolean).length === 4))
    return;
  bumpLoading = true;
  const load = (name: string, set: (b: AudioBuffer) => void): Promise<void> =>
    audio
      .loadBuffer(catalog.audio[name]!.url)
      .then(set)
      .catch(() => {});
  void Promise.all([
    thudBuf ? null : load('thud', (b) => void (thudBuf = b)),
    knockBuf ? null : load('knock', (b) => void (knockBuf = b)),
    splashBuf ? null : load('splash-big', (b) => void (splashBuf = b)),
    creakDropBuf ? null : load('rope-creak-c', (b) => void (creakDropBuf = b)),
    ...[1, 2, 3, 4].map((n) =>
      creakRaiseBufs[n - 1] ? null : load(`rope-creak-b-${n}`, (b) => void (creakRaiseBufs[n - 1] = b)),
    ),
  ]).finally(() => void (bumpLoading = false));
};
// Collision sounds: only on contact onset, and not again within BUMP_GAP s.
const BUMP_GAP = 0.5;
let landHit = false,
  boatHit = false,
  landAt = -1,
  boatAt = -1;
const unlock = (): void => {
  void audio
    .unlock()
    .then(() => {
      ambience.start();
      weatherAudio.start();
      startMusic();
      loadBumpSounds();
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
const nearCity = { id: '', name: '', theme: 'celtic', dist: 0, x: 0, z: 0, radius: 0 } as NearestCity;
let discoverySeed = -1;
const map = createMap();
const charting = createCharting();
let charts: Charts = emptyCharts();
const CHARTING_DT = 0.25; // charting checks run at ~4 Hz
let chartingT = 0;
// Mark arrays live here and are handed to the map by reference; an event appends or removes one entry.
const chartMarks = {
  visited: [] as MapMark[],
  ghost: [] as MapMark[],
  first: [] as MapMark[],
  others: [] as MapMark[],
};
const markOf = (id: string): MapMark | null => {
  const i = islandById(id, seed);
  return i ? { id, x: i.x, z: i.z } : null;
};
const marksOf = (ids: readonly string[]): MapMark[] => ids.map(markOf).filter((m): m is MapMark => m !== null);
// Strictly online: the server is the only record. Everything below lives in memory and is rebuilt from the server's replies;
// offline nothing is recorded or shown. Debug teleports and dev seeds never record (they would give away firsts).
const claimsOn = !noSave && !params.chartsDemo && !(params.debug && (params.x !== null || params.z !== null));
const sharedOn = (): boolean => claimsOn && seed === WORLD_SEED;
const trackOn = (): boolean => sharedOn() && online.status === 'online';
let shared: SharedCharts = emptyShared();
let myVisits: VisitRow[] = []; // the player's own server-side record (stamps and chart marks derive from it)
let visitsLoaded = false;
let visitsLoading = false;
let visitsNextTry = 0;
const sent = new Set<string>(); // `${kind}:${key}` posted this session (or being posted)
interface PendingVisit {
  kind: VisitKind;
  key: string;
  apply: (res: VisitRes) => void;
  fanfare: ((res: VisitRes) => void) | undefined;
}
// Events the server has not confirmed. A reconnect clears the record (clearVisits) but not this list; only a seed change does.
const pendingVisits = createPending<PendingVisit>();
const dateText = (at: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const clearVisits = (): void => {
  myVisits = [];
  poems.sync([]);
  visitsLoaded = false;
  sent.clear();
  charts = emptyCharts();
  shared = emptyShared();
  chartsFetchCell = '';
  applyCharts();
  stampbook.refresh();
};
/** Rebuilds everything the map and the arrival detectors know from `charts`, `shared` and `myVisits`. */
function applyCharts(): void {
  discovery.reset(charts.visited);
  charting.reset([...charts.ghost, ...charts.visited]);
  resetChartMarks();
  map.setCities(charts.visited.map((id) => cityById(id, seed, params.city)).filter((c): c is AtlasCity => c !== null));
  addSharedCities();
}
function resetChartMarks(): void {
  chartMarks.visited = marksOf(charts.visited);
  chartMarks.ghost = marksOf(charts.ghost);
  for (const l of ['visited', 'ghost'] as const) map.setMarks(l, chartMarks[l]);
  refreshSharedMarks();
}
function addChartMark(layer: 'visited' | 'ghost', id: string): void {
  const m = markOf(id);
  if (m) chartMarks[layer].push(m);
  map.setMarks(layer, chartMarks[layer]); // same array: refreshes the legend
  if (layer !== 'ghost') refreshSharedMarks(); // a visit hides that island's ◌
}
function dropGhostMark(id: string): void {
  const i = chartMarks.ghost.findIndex((m) => m.id === id);
  if (i >= 0) chartMarks.ghost.splice(i, 1);
  map.setMarks('ghost', chartMarks.ghost);
}
/** Cities others found get their icon and generated name on our map too. */
function addSharedCities(): void {
  for (const id of [...Object.keys(shared.firsts), ...Object.keys(shared.others)]) {
    const c = cityById(id, seed, params.city);
    if (c) map.addCity(c);
  }
}
function refreshSharedMarks(): void {
  const mine = new Set(charts.visited);
  const others = Object.keys(shared.others).filter((id) => !mine.has(id));
  chartMarks.first = marksOf(Object.keys(shared.firsts));
  chartMarks.others = marksOf(others);
  map.setMarks('first', chartMarks.first);
  map.setMarks('others', chartMarks.others);
  addSharedCities();
}

/** Loads the player's own record and everyone's newest discoveries once the server is reachable. */
function loadVisits(): void {
  if (visitsLoaded || visitsLoading || !trackOn() || Date.now() < visitsNextTry) return;
  visitsLoading = true;
  visitsNextTry = Date.now() + 15_000;
  void Promise.all([fetchVisits(online), fetchRecentCharts(online)]).then(([rows, list]) => {
    visitsLoading = false;
    if (!rows || !trackOn()) return;
    myVisits = rows;
    charts = chartsOf(rows);
    if (list) mergeCharted(shared, list);
    visitsLoaded = true;
    applyCharts();
    // poems: the record plus whatever was posted before a drop and is still unconfirmed
    poems.sync([
      ...rows,
      ...pendingVisits
        .list()
        .flatMap((p) => (p.kind === 'poem' ? [{ kind: p.kind, key: p.key, at: 0, hour: 0, moon: 0 }] : [])),
    ]);
    stampbook.refresh();
    for (const p of pendingVisits.list()) record(p.kind, p.key, p.apply, p.fanfare); // posted before a drop: send again
  });
}
/** Posts one map event. `apply` (marks, icons, first finder) runs on every successful reply; `fanfare` (announcements, "new" stamp) only when the server had not recorded it before. A failed post is retried a few times. */
function record(
  kind: VisitKind,
  key: string,
  apply: (res: VisitRes) => void,
  fanfare?: (res: VisitRes) => void,
  tries = 0,
): void {
  const id = `${kind}:${key}`;
  if (!trackOn()) return;
  pendingVisits.add(id, { kind, key, apply, fanfare });
  if (!visitsLoaded || sent.has(id)) return; // not loaded yet: loadVisits posts it
  sent.add(id);
  void postVisit(online, kind, key).then((res) => {
    if (!res) {
      sent.delete(id);
      const wait = visitRetryMs(tries);
      if (wait !== null) window.setTimeout(() => record(kind, key, apply, fanfare, tries + 1), wait);
      return;
    }
    pendingVisits.done(id);
    if (res.first) {
      const entry = { id: key, you: res.you, ...res.first };
      if (mergeCharted(shared, [entry]).length) refreshSharedMarks();
    }
    if (!myVisits.some((v) => v.kind === res.stamp.kind && v.key === res.stamp.key)) myVisits.push(res.stamp);
    apply(res);
    if (res.isNew) fanfare?.(res);
  });
}
let chartsFetchAt = 0,
  chartsFetchCell = '',
  chartsFetching = false,
  chartsNextTry = 0;
/** Everyone's discoveries around the boat: when it enters a new cell or every 2 minutes; offline does nothing. */
function refreshSharedCharts(): void {
  if (chartsFetching || !trackOn() || !visitsLoaded) return;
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
    if (mergeCharted(shared, list).length) refreshSharedMarks();
  });
}
/** A WebSocket `found`: someone was first to an island. The map updates; a city also gets a pop-up when the server says so. */
function onFound(m: { id: string; by: string; at: number; notify: boolean }): void {
  if (!trackOn() || !visitsLoaded) return;
  if (mergeCharted(shared, [{ id: m.id, name: m.by, at: m.at, you: false }]).length) refreshSharedMarks();
  const c = cityById(m.id, seed, params.city);
  if (c && m.notify) shell.announce(`${m.by} discovered`, c.name);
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
    if (buf) audio.playOneShot(buf, { gain: 0.8, bus: 'ui' });
  },
  canOpen: () =>
    (shell.state === 'playing' || shell.state === 'paused' || shell.state === 'title') &&
    !stampbook.isOpen &&
    !plantFocus.isOpen,
  onChange(open: boolean): void {
    if (open) void loadStampSounds();
  },
};
const stampbook = createStampbook({
  ...bookOpts,
  getWorldSec: () => world.worldSec,
  getPoems: () => poems.entries(),
  getStamps: () =>
    params.debug && params.stampbook !== null ? demoStamps() : collectStamps(myVisits, seed, params.city),
});

const DOCK_PROMPT = 'dock';
let berth = 0; // side the dock prompt offers this frame (0: none)
const prompt = createPrompt({
  enabled: () => shell.state === 'playing' && !stampbook.isOpen && !map.isOpen,
  use: (id) => {
    if (id !== DOCK_PROMPT) cairns.use();
    else if (berth) {
      boat.anchored = false; // weigh anchor before mooring
      moorAt(moor, boat, berth);
    }
  },
  useAlt: () => {
    const page = poems.listen(nearCairn.id);
    if (page >= 0) stampbook.open(page, 'poems');
  },
});
const poems = createPoems({
  seed: () => seed,
  enabled: () => visitsLoaded && trackOn() && params.poems === null,
  record: (key) => record('poem', key, () => {}),
  announce: (k, n, sub) => shell.announce(k, n, sub),
});
map.setPoems(poems);
const finaleLantern = createFinaleLantern(r.scene, poems);
let finaleDemo = params.debug && params.poems !== null && params.stampbook === null;
let cityEv: { kind: string; id: string } | null = null; // this frame's discovery event, for poem carry steps
// Cairns: a stone pile beside each city dock; the dock prompt adds a stone, C (or a tap) focuses the pile, only while docked (moored).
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
  enabled: () => shell.state === 'playing' && !overlayOpen(),
  dragDist: () => input.dragDist,
  releaseKeys: () => input.reset(),
  onPlace: (cid, sid) => {
    if (cairnsOn()) postStone(outbox, cid, sid);
  },
  notice: (text) => shell.announce(null, text),
  demo: params.cairn,
  focusDemo: params.cairnFocus,
  docked: () => moor.held,
});
// Cairns online: dev seeds, no-save sessions, demo piles, forced themes and debug teleports stay local.
const cairnsOn = (): boolean =>
  seed === WORLD_SEED &&
  !noSave &&
  params.cairn === null &&
  params.city === null &&
  !(params.debug && (params.x !== null || params.z !== null));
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
const overlayOpen = (): boolean => plantFocus.isOpen || stampbook.isOpen || map.isOpen;
// The windowsill plant grows one stage per local date sailed 5+ min.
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
const plantFocus = createPlantFocus({
  garden,
  onToggle: (on) => cabin.focusPlant(on),
  canOpen: () => shell.state === 'paused' || shell.state === 'title',
  onWater() {
    if (dripBuf) audio.playOneShot(dripBuf, { gain: 0.9, rate: 1.1, bus: 'ui' });
  },
});

const profile = loadProfile();
const online = createOnline({
  config: serverConfig(import.meta.env, location.search, location),
  profile,
  saveProfile,
  readProfile: loadProfile,
  clock: params.hour !== null || params.moon !== null || params.festival ? createClockFeed(0) : clockFeed,
  outbox,
  onStatus: (s) => shell.setNetStatus(s),
  onEpoch(epoch) {
    if (noSave) return; // dev sessions never touch the saved world
    if (resetting) return;
    const seen = readEpoch();
    const act = epochAction(seen, epoch, seen === null && hasOldState());
    if (act === 'store') writeEpoch(epoch);
    else if (act === 'reset') worldReset(epoch);
  },
});
const RESET_FLAG = 'sails:reset'; // sessionStorage: survives the reload that applies the reset
let resetNotice = false;
try {
  resetNotice = sessionStorage.getItem(RESET_FLAG) !== null;
  sessionStorage.removeItem(RESET_FLAG);
} catch {
  // blocked storage: no notice
}
/** The server's database was wiped: drop the saved position and stones and the identity (the name stays), then reload on a fresh start. */
function worldReset(epoch: string): void {
  if (resetNotice) {
    // this load was itself a reset: never twice in a row (a stuck epoch must not loop)
    console.warn('[net] world reset skipped: this load already followed a reset');
    writeEpoch(epoch);
    return;
  }
  resetting = true;
  autosave.stop();
  online.stop(); // no register, outbox or cairn writes before the reload
  clearWipedState();
  profile.playerId = null;
  profile.token = null;
  saveProfile(profile);
  writeEpoch(epoch);
  if (readEpoch() !== epoch) {
    // storage refuses the epoch: a reload would repeat the reset forever
    console.warn('[net] world reset not reloaded: epoch could not be stored');
    return;
  }
  try {
    sessionStorage.setItem(RESET_FLAG, '1');
  } catch {
    // blocked storage: the reset still applies, silently
  }
  location.reload();
}
// Another tab applied a reset: this one must not write its old position over it.
addEventListener('storage', (e) => {
  if (e.key !== EPOCH_KEY || e.oldValue === null || e.newValue === null || noSave) return;
  resetting = true;
  autosave.stop();
  location.reload();
});
// Live presence (S24): other players' boats, their gestures, and ours.
const remotes = createRemotes({
  scene: r.scene,
  camera: r.camera,
  height: waveHeight,
  anchored: (name) => shell.announce(null, `Anchored alongside ${name}`),
});
online.subscribe((m) => {
  if (m.t === 'found') onFound(m);
  else if (m.t === 'stone') {
    if (cairnsOn()) cairns.addRemote(m.cairn, { id: m.id, at: m.at, by: m.by, mine: false }); // live push; the periodic fetch is the fallback
  } else if (seed === WORLD_SEED) remotes.handle(m, performance.now());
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
const shell = createShell({
  items: cabinItems,
  initialSettings: settings,
  initialName: profile.name,
  onNameChange(name) {
    profile.name = name;
    saveProfile(profile);
    online.nameChanged();
  },
  getProfileCode: () => encodeProfileCode(profile),
  async onProfileCode(code) {
    const p = decodeProfileCode(code);
    const config = serverConfig(import.meta.env, location.search, location);
    if (!p) return 'Invalid code';
    if (!config) return 'Go online to use a code';
    if (p.token === profile.token) return 'This is already your sailor';
    const r = await createClient({ config }).request('GET', '/v1/visits', { token: p.token, retries: 0 });
    if (r.status === 401) return 'Unknown or expired code';
    if (r.status === 0) return 'Go online to use a code';
    if (!r.ok) return 'Could not check the code; try again';
    if (!saveProfile(p)) return 'Could not save the code in this browser';
    online.stop(); // no outbox or cairn writes for the old sailor before the reload
    try {
      clearStoneKeys(); // the old sailor's stones
    } catch {
      // blocked storage: nothing to clear
    }
    outbox.reload(); // empty now: a drain still in flight cannot write the old stones back
    location.reload();
    return null;
  },
  hasSave: save.world !== null,
  onEscape: () => map.close(),
  isOverlayOpen: () => map.isOpen,
  onStart() {
    unlock();
    begin();
    audio.setPaused(false);
  },
  onBoatView: (i) => cabin.viewBoat(i),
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
    cabin.setBoat(s.boat);
    writeSave({
      version: 1,
      settings: s,
      world: started && !noSave && !resetting ? getSnapshot() : resetting ? null : save.world,
      savedAt: Date.now(),
    });
  },
});
shell.setNetStatus(online.status);
input.onDevice = (d) => shell.setDevice(d); // controller glyphs in the hints after a gamepad was used

// The pause menu is the cabin: its objects are registry items, and the DOM list in the shell mirrors the same registry.
let cabinMap = false,
  cabinMapSeen = false; // the map overlay over the cabin (it needs `playing` to draw)
const cabin = createCabin(
  r,
  cabinItems,
  {
    porthole: () => shell.leaveCabin(),
    boat: () => shell.openBoats(),
    boatPick: (i) => shell.pickBoat(i),
    stampbook: () => stampbook.open(),
    chart: () => {
      cabinMap = true; // the map opens over the cabin; closing it returns to the cabin list
      map.open();
    },
    settings: () => shell.openSettings(),
    credits: () => shell.openCredits(),
    lamp: () => void (input.lampOn = !input.lampOn), // the same state as the L key and the boat lamp
    plant: () => {
      if (!dripBuf)
        void audio
          .loadBuffer(catalog.audio['drip']!.url)
          .then((b) => void (dripBuf = b))
          .catch(() => {});
      plantFocus.open();
    },
  },
  garden,
  params.cabin || params.boats !== null,
); // ?debug&cabin settles at once (headless screenshots run at ~2 fps)
cabin.setBoat(settings.boat);
let cabinPoemsAt = -1; // poems.version the cabin shelf was last fed at
// The title IS the cabin: it is there from the first frame (no ease in from the sea) and eases out to the boat at start. Dev params that skip the title never show it.
const skipsTitle = params.autostart || params.cabin || params.plantFocus || (params.debug && params.stampbook !== null);
if (!skipsTitle) {
  cabin.settle();
  audio.setPaused(true); // muffled like the pause menu until the first start
}
if (params.cabin || params.boats !== null) document.getElementById('ui')?.style.setProperty('display', 'none');

const zooParam = new URLSearchParams(location.search).get('zoo');
const zoo = zooParam === null ? null : createZoo(r.scene, zooParam); // ?zoo[=url#size=4,...]: model showcase
const fwd = new Vector3();
const mod = (v: number, m: number): number => ((v % m) + m) % m;
const IDLE = { throttle: 0, steer: 0 };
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
  if (!trackOn() || !visitsLoaded) return; // offline and debug sessions record nothing; try again next tick
  festStamped.add(n.id);
  const theme = n.theme;
  const stampId = festivalStampId(theme, n.id);
  const sp = speciesForTheme(theme);
  record(
    'festival',
    stampId,
    () => {}, // the stamp itself comes from the recorded row
    () => {
      stampbook.markNew(`festival:${stampId}`);
      shell.announce('Festival stamp', FESTIVALS[theme].name);
      if (garden.addSeed(sp.id)) shell.announce('A festival seed', sp.name);
    },
  );
}
let last = performance.now(),
  acc = 0,
  T = 0;
function frame(now: number): void {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  T += dt;
  // The world stays alive in the pause menus (multiplayer later): only player input is gated. The title pins the boat; the world clock always runs.
  const playing = shell.state === 'playing';
  if (resetNotice && playing) {
    resetNotice = false;
    shell.announce(null, 'The sea has been reset. A fresh start.');
  }
  const title = shell.atTitle || shell.state === 'loading';
  const live = !title;
  input.enabled = playing && !cairns.focused && !stampbook.isOpen && !plantFocus.isOpen;
  input.cameraEnabled = playing && !cairns.focused; // the title is the cabin: no orbit
  if ((playing || shell.inCabin) && musicStarted) {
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
  if (params.weather) timeOfDay(world.worldSec, weatherFor(params.weather, weather));
  else weatherAt(world.worldSec, seed, weather);
  windWeather.cap = weather.windCap * (params.wind ?? 1);
  waveParams.cap = weather.waveCap * (0.6 + 0.4 * windCalm(world.worldSec)); // calms partly flatten the sea
  G.uWaveStr.value = waveStrength();
  festivalAt(world.worldSec, festivals);
  boat.worldSec = world.worldSec; // wind (physics and visuals) runs on world time: the same for every player

  // input → fixed-step sim (world coordinates)
  input.stickBlocked = map.isOpen;
  input.poll(boat.yaw, boat.throttle, cam.heading);
  if (input.anchorTap) {
    input.anchorTap = false;
    if (playing && !moor.held) boat.anchored = !boat.anchored;
  }
  // paused: the boat keeps sailing at its set throttle (controls idle, so it holds course). title: bobs in place
  acc += dt;
  const ctl = playing ? input : IDLE;
  const hx = boat.x,
    hz = boat.z,
    hy = boat.yaw;
  let landV = 0,
    boatV = 0,
    steps = 0;
  for (let i = 0; i < MAX_STEPS && acc >= STEP; i++, acc -= STEP) {
    steps++;
    landV = Math.max(landV, stepBoat(boat, ctl, STEP, waveHeight, islands.circles));
    // soft bump with other players' boats; also mid-glide, so docking never sails through one (a parked boat can't be touched: stepMoor releases first)
    boatV = Math.max(boatV, bumpBoats(boat, remotes.hulls, remotes.hullCount, STEP));
    stepMoor(
      moor,
      boat,
      cairnNear ? dockOf(nearCairn.id, seed, params.city) : null,
      ctl.throttle,
      STEP,
      ctl.steer,
      moorIsland,
      remotes.hulls,
      remotes.hullCount,
    ); // glide into / hold a docked berth
  }
  if (steps > 0) {
    if (playing && landV > 0 && !landHit && thudBuf && T - landAt >= BUMP_GAP) {
      const gain = thudGain(landV);
      if (gain > 0) {
        landAt = T;
        audio.playOneShot(thudBuf, { gain, rate: 0.95 + Math.random() * 0.1 });
      }
    }
    if (playing && boatV > 0 && !boatHit && knockBuf && T - boatAt >= BUMP_GAP) {
      const gain = knockGain(boatV);
      if (gain > 0) {
        boatAt = T;
        audio.playOneShot(knockBuf, { gain, rate: 0.95 + Math.random() * 0.1 });
      }
    }
    landHit = landV > 0;
    boatHit = boatV > 0;
  }
  if (boat.anchored !== anchoredPrev) {
    anchoredPrev = boat.anchored;
    anchorSfxAt = 0;
    if (playing) {
      const raise = creakRaiseBufs.filter(Boolean);
      const creak = anchoredPrev ? creakDropBuf : raise[(Math.random() * raise.length) | 0];
      // creak-c is ~-34 LUFS, creak-b ~-29, splash-big -20, knock -25: gains level them out
      if (creak) audio.playOneShot(creak, { gain: anchoredPrev ? 2 : 1.4 });
      if (!anchoredPrev && knockBuf) anchorSfxAt = T + 0.8;
    }
  }
  if (anchorSfxAt > 0 && T >= anchorSfxAt) {
    anchorSfxAt = 0;
    if (playing && knockBuf) audio.playOneShot(knockBuf, { gain: 0.6 });
  }
  if (title) {
    boat.x = hx;
    boat.z = hz;
    boat.yaw = hy;
    boat.speed = boat.slip = 0;
    boat.yawRate = 0;
  } // bob in place: heave/pitch/roll still run
  if (acc > STEP) acc = 0; // dropped frames: don't spiral
  // bow vertical speed (bow is 2.2 m ahead); at rest a wave only laps the hull, so the splash scales with speed
  dropLvl = drop.step(dt, boat.heaveV + boat.pitchV * 2.2) * (0.12 + 0.88 * Math.min(1, Math.abs(boat.speed) / 4)); // 4 m/s: a typical cruise
  islands.update(boat.x, boat.z); // no-op unless the boat changed cell
  if (discoverySeed !== seed) {
    discoverySeed = seed;
    pendingVisits.clear();
    clearVisits();
    if (params.chartsDemo) {
      charts = demoCharts(seed, boat.x, boat.z);
      applyCharts();
      map.setCities(
        charts.visited.map((id) => cityById(id, seed, params.city)).filter((c): c is AtlasCity => c !== null),
      );
    }
  }
  if (online.status !== 'online' && visitsLoaded) clearVisits(); // offline shows nothing, and says so
  map.setOffline(sharedOn() && !visitsLoaded);
  loadVisits();
  if (live) {
    const ev = discovery.update(nearestCity(boat.x, boat.z, nearCity, REARM_DIST) ? nearCity : null);
    cityEv = ev;
    if (ev?.kind === 'left') shell.announce(null, 'Open sea');
    else if (ev) {
      const first = ev.kind === 'discovered' && (visitsLoaded || params.chartsDemo);
      if (first) {
        const wasGhost = charts.ghost.includes(ev.id);
        const { id, x, z, radius: r } = { id: ev.id, x: nearCity.x, z: nearCity.z, radius: nearCity.radius };
        const name = ev.name,
          theme = ev.theme;
        const apply = (): void => {
          map.addCity({ id, name, theme, x, z, r });
          if (applyVisit(charts, { kind: 'visit', key: id })) {
            if (wasGhost) dropGhostMark(id);
            addChartMark('visited', id);
          }
        };
        const fanfare = (res?: VisitRes): void => {
          if (res?.first) {
            if (res.you) shell.announce('You are the first to find', name);
            else
              shell.announce(
                'Island discovered',
                name,
                `First discovered by ${res.first.name} · ${dateText(res.first.at)}`,
              );
          }
          stampbook.markNew(`city:${seed}:${id}`);
        };
        if (params.chartsDemo) {
          apply();
          fanfare();
        } else record('visit', id, apply, fanfare);
      }
      shell.announce(first ? 'Island discovered' : null, ev.name, THEMES[ev.theme].label);
      if (first && !params.chartsDemo) {
        const gift = garden.cityGift(ev.theme);
        if (gift) window.setTimeout(() => shell.announce('A seed from the harbour', gift.name), 4500);
      }
    }
  }

  poems.tick(boat.x, boat.z, cityEv);
  cityEv = null;
  chartingT += dt;
  // also while paused: the boat sails on and still charts what it passes
  if (live && chartingT >= CHARTING_DT) {
    chartingT = 0;
    for (const c of charting.update(
      boat.x,
      boat.z,
      world.worldSec,
      sky.env.lampFade,
      seed,
      params.city,
      G.uFogDens.value * lightFogFor(sky.env.lampFade, weather.mist),
    )) {
      const mark = (): void => {
        if (applyVisit(charts, { kind: 'sight', key: c.id })) addChartMark('ghost', c.id);
      };
      if (params.chartsDemo) mark();
      else record('sight', c.id, mark, undefined); // offline: nothing is recorded
    }
    refreshSharedCharts();
  }

  if (finaleDemo && live) {
    // ?debug&poems=8 (no stampbook): reveal the nearest city's finale and park the boat 26 m from it (screenshots)
    finaleDemo = false;
    const c = islandsNear(boat.x, boat.z, 2500, seed, []).find((i) => i.city);
    if (c) {
      poems.demo(c.id, params.poems!);
      const f = poems.finales()[0] ?? poems.found()[0];
      if (f) {
        boat.x = f.x + 26;
        boat.z = f.z;
        boat.yaw = Math.PI / 2;
        tpPending = true;
        recenter(origin, boat.x, boat.z);
        wake.t.fill(-1e9);
        islands.update(boat.x, boat.z, true);
        cam.snap(boat.yaw);
      }
    }
  }
  // floating origin: everything below is local = world - origin
  if (rebase(origin, boat.x, boat.z, shift)) {
    cam.shift(shift.x, shift.z);
    islands.reposition();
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
  if (model.apply(boat, ox, oz)) {
    const p = model.anchorSplashAt;
    bowSpray.plop(p.x, p.y, p.z);
    if (playing && splashBuf) audio.playOneShot(splashBuf, { gain: 0.35 });
  }
  bowSpray.update(dt, boat, dropLvl, ox, oz);
  const flash = remotes.selfFlash(now);
  remotes.update({
    nowMs: now,
    dt,
    t: boat.t,
    worldSec: world.worldSec,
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
      hoist: Math.round(boat.hoist * 100) / 100,
    });
  }

  // environment
  sky.update(clock.hour, clock.moon, weather);
  G.uAurora.value = auroraShown(
    params.aurora ? 1 : auroraAt(world.worldSec),
    sky.env.lampFade,
    params.aurora ? CLEAR : weather,
  );
  model.updateLamp(flash >= 0 ? flash === 1 : input.lampOn, T, sky.env.lampFade);
  islands.setNight(sky.env.lampFade);
  beacons.update(dt, boat.x, boat.z, world.worldSec, sky.env.lampFade, weather.mist, ox, oz, T);
  finaleLantern.update(dt, T, boat.x, boat.z, ox, oz, sky.env.lampFade);
  festive.update(
    dt,
    boat.x,
    boat.z,
    world.worldSec,
    sky.env.lampFade,
    festivals,
    ox,
    oz,
    lightFogFor(sky.env.lampFade, weather.mist),
  );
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
  if (params.camyaw !== null || params.campitch !== null) input.idle = 0;
  cam.update(dt, T, boat, model.group.position.y, input, ox, oz);
  cairnNear = nearestCity(boat.x, boat.z, nearCairn, CAIRN_RANGE);
  if (cairnNear) {
    moorIsland.x = nearCairn.x;
    moorIsland.z = nearCairn.z;
    moorIsland.r = (nearCairn.radius / SHORE) * GROUND; // the island's collision circle (see islands.ts)
  }
  // before cairns.update so its slotFree() sees the dock prompt this frame
  berth =
    playing && cairnNear && !cairns.focused
      ? berthSide(moor, boat, dockOf(nearCairn.id, seed, params.city), moorIsland, remotes.hulls, remotes.hullCount)
      : 0;
  if (berth) prompt.show(DOCK_PROMPT, 'Dock');
  else prompt.hide(DOCK_PROMPT);
  // the poem button: while moored, wherever the cairn prompt is (found or not)
  prompt.alt(playing && cairnNear && !cairns.focused && moor.held && poems.has(nearCairn.id) ? 'Hear the poem' : null);
  cairns.update(dt, boat, ox, oz, playing, cairnNear ? nearCairn : null, r.camera);
  cairns.apply(r.camera);
  refreshCairn();
  garden.tick(dt, playing && Math.abs(boat.speed) > 0.5 && !stampbook.isOpen && !plantFocus.isOpen && !map.isOpen);
  cabin.update(
    dt,
    shell.inCabin || (shell.state === 'loading' && !skipsTitle),
    T,
    boat.roll,
    (shell.state === 'title' || shell.state === 'paused') && !overlayOpen(),
    input.lampOn,
  ); // (it is already there behind the loading screen)
  if (cabinPoemsAt !== poems.version) {
    cabinPoemsAt = poems.version;
    cabin.setKeepsakes(poems.found());
  }
  cabin.blendCamera(r.camera, model.group, boat.roll);
  r.cabin = cabin.k > 0;
  // final camera position (after cairns/cabin moved it)
  const camPos = r.camera.position;
  const camDepth = depthBelow(camPos.x + ox, camPos.y, camPos.z + oz, T);
  G.uWaterY.value = camPos.y + camDepth;
  r.waterGrad.set(
    depthBelow(camPos.x + ox + 1, camPos.y, camPos.z + oz, T) - camDepth,
    depthBelow(camPos.x + ox, camPos.y, camPos.z + oz + 1, T) - camDepth,
  ); // surface slope: the waterline follows the waves
  const under = camDepth > 0;
  prompt.update();
  if (live) wildlife?.update(dt, T, boat, clock.hour, origin, params.quality ?? settings.quality);
  if (live) {
  }
  zoo?.update(T, dt, r.camera, boat.x - ox, boat.z - oz, ox, oz);
  sky.dome.position.copy(r.camera.position);
  rain.update(r.camera, weather, wind, world.worldSec, seed, dt);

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
  audio.setUnderwater(under);
  ambience.update(dt, boat, sky.env.lampFade, ox, oz, dropLvl);
  cityAudio.update(dt, boat.x, boat.z, ox, oz, sky.env.lampFade, festive.near, festive.bursts, world.worldSec);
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
    cabin.roof,
  );
  r.camera.getWorldDirection(fwd);
  audio.setListener(cp.x, cp.y, cp.z, fwd.x, fwd.y, fwd.z, r.camera.up.x, r.camera.up.y, r.camera.up.z);

  r.setShadowFocus(boat.x - ox, boat.z - oz, ox, oz);
  r.render(ocean.mesh);
  ui.update(dt, boat.speed, seed, boat.x, boat.z, weather, wind);
  if (cabinMap) {
    if (map.isOpen) cabinMapSeen = true;
    else if (cabinMapSeen) cabinMap = cabinMapSeen = false;
  }
  map.update(playing || cabinMap, boat.x, boat.z, boat.yaw, boat.speed);
}

frame(performance.now()); // first frame before the loading screen goes away
r.gl.setAnimationLoop(frame);
// Only the selected boat's GLB is awaited before the title; setBoat never rejects.
void boatLoad.then(() => {
  if (params.autostart || params.cabin || params.plantFocus || (params.debug && params.stampbook !== null))
    shell.begin();
  else shell.ready();
  if (params.cabin) shell.pause();
  if (params.boats !== null) {
    shell.openBoats();
    if (BOATS[params.boats]?.id !== settings.boat) shell.pickBoat(params.boats); // (the current boat's toy is already in the middle)
  }
  if (params.plantFocus) plantFocus.open();
  if (params.debug && params.stampbook !== null)
    if (params.poems !== null && nearestCity(boat.x, boat.z, nearCity, 4000)) {
      poems.demo(nearCity.id, params.poems);
      stampbook.open(0, 'poems');
    } else stampbook.open(params.stampbook, params.almanac ? 'almanac' : 'stamps');
  // ?debug&announce=<n>: n demo announcements at once (screenshots)
  const demoAnn = params.announce;
  if (demoAnn > 0)
    window.setTimeout(() => {
      const demo: [string | null, string, string?][] = [
        ['Island discovered', 'Puerdeverde', 'First discovered by Mira · 6 Jan 2026'],
        ['Festival stamp', 'Lantern festival'],
        ['A festival seed', 'Paper lily'],
        [null, 'Anchored alongside Kassa'],
      ];
      for (const d of demo.slice(0, demoAnn)) shell.announce(...d);
    }, 1500);
});

// A hidden tab stops the frame loop's inputs but not the boat: park it instead of letting it sail on unseen.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  boat.throttle = 0;
  boat.speed = boat.slip = boat.yawRate = 0;
});
