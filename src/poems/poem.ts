// PURE poems (no three, erasable TS: the server imports it). A poem is a 3-5 step sea route, deterministic from (seed, cityId).
import { HULL_R } from '../boat/physics.ts';
import { cityName } from '../world/city.ts';
import { cityById } from '../world/atlas.ts';
import { ENTER_DIST } from '../world/discovery.ts';
import { islandsInCell, islandsNear, type Form, type IslandData } from '../world/gen.ts';
import { hash3, mulberry32 } from '../world/rng.ts';
import { GROUND, SHORE } from '../world/shore.ts';
import { themeOf, type ThemeId } from '../world/themes.ts';

export const STEP_TYPES = ['reach', 'thread', 'circle', 'lagoon', 'bearing', 'carry'] as const;
export type StepType = (typeof STEP_TYPES)[number];
export type Dir = 'W' | 'E' | 'N';

/** Worst-case shoreline wobble (gen.ts keeps its own copy). */
const WOBBLE = 1.12;
const POEM_SALT = 0xfab1e;
/** Islands are scanned this many cells around the city's cell. */
const SCAN = 3;
/** Bearing targets and the finale stay this far (m) from every shoreline. */
export const OPEN_PAD = 60;
export const REACH_PAD = 40;
export const CIRCLE_PAD = 120;
export const BEARING_RAD = 60;
export const FINALE_RAD = 25;
const MAX_FROM_HOME = 1536;
/** One nautical mile in m (ui/mapview.ts MILE; poem.ts stays UI-free). */
const NEAR_MAX = 1852;
/** A second city closer than NEAR_RATIO x the nearest one makes the clue ambiguous. */
const NEAR_RATIO = 1.5;
const REACH_FORMS: readonly Form[] = ['twin', 'cove', 'chain', 'atoll', 'crescent', 'ring', 'cluster'];

export interface PoemLobe {
  x: number;
  z: number;
  r: number;
}
export interface IslandRef extends PoemLobe {
  id: string;
  form: Form;
}
export interface CityRef {
  id: string;
  name: string;
  theme: ThemeId;
  x: number;
  z: number;
}
export interface Step {
  type: StepType;
  /** Fixed target point (map leg end). reach: lobe nearest the formation centre; thread: gap midpoint; circle: island centre; lagoon: bay centre; bearing: the open-water point; carry: destination city. */
  x: number;
  z: number;
  /** Every solving position lies within this many metres of (x, z). */
  rad: number;
  /** Formation form (reach/thread/lagoon) or 'single' (circle); null for bearing/carry. */
  form: Form | null;
  /** Representative island for verse slots (null for bearing/carry). */
  island: IslandRef | null;
  /** Geometry: all lobes (reach/lagoon-circle), the two gap lobes (thread), the island (circle); empty otherwise. */
  parts: readonly PoemLobe[];
  /** bearing only: compass direction (W setting sun, E rising sun, N pole star) and distance in hundreds of metres. */
  dir: Dir | null;
  n: number;
  /** carry only: the city to enter. */
  dest: CityRef | null;
  /** Clue A: the city nearest this target (guarded); null for carry/bearing, when the island's own group has a city, or when ambiguous. */
  near: CityRef | null;
  /** Clue B: the city nearest the previous mark (guarded); null on step 0, carry/bearing, or when it is this island's own city. */
  port: CityRef | null;
}
export interface Poem {
  cityId: string;
  city: CityRef;
  steps: readonly Step[];
  /** Finale lantern position; open water, near the last step. */
  finale: { x: number; z: number; rad: number; near: CityRef | null; port: CityRef | null };
}

type Rnd = () => number;
const ID_RE = /^(-?\d+),(-?\d+),(\d+)$/;
const lobeOf = (i: IslandData): PoemLobe => ({ x: i.x, z: i.z, r: i.r });
const refOf = (i: IslandData): IslandRef => ({ id: i.id, form: i.form, x: i.x, z: i.z, r: i.r });
const cellOf = (id: string): string => id.slice(0, id.lastIndexOf(','));
const grounded = (r: number): number => WOBBLE * GROUND * r;
const shuffle = <T>(a: T[], rnd: Rnd): T[] => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

const tmp: IslandData[] = [];
/** True when no shoreline is within `pad` m of (x, z). */
function open(x: number, z: number, pad: number, seed: number): boolean {
  return islandsNear(x, z, pad, seed, tmp).length === 0;
}

interface Group {
  key: string;
  lobes: IslandData[];
}
interface Cand {
  ids: string[];
  step: Step;
}
const blank = (type: StepType, x: number, z: number, rad: number): Step => ({
  type,
  x,
  z,
  rad,
  form: null,
  island: null,
  parts: [],
  dir: null,
  n: 0,
  dest: null,
  near: null,
  port: null,
});

const cityRefOf = (i: IslandData, seed: number, force: ThemeId | null): CityRef => {
  const theme = themeOf(i, seed, force);
  return { id: i.id, name: cityName(i, seed, theme), theme: theme.id, x: i.x, z: i.z };
};

/** The city that unambiguously marks (x, z): nearest within NEAR_MAX, null if a runner-up is closer than NEAR_RATIO x it. */
export function nearOf(x: number, z: number, cities: readonly CityRef[]): CityRef | null {
  let best: CityRef | null = null,
    d1 = Infinity,
    d2 = Infinity;
  for (const c of cities) {
    const d = Math.hypot(c.x - x, c.z - z);
    if (d < d1) {
      d2 = d1;
      d1 = d;
      best = c;
    } else if (d < d2) d2 = d;
  }
  return best && d1 <= NEAR_MAX && d2 >= NEAR_RATIO * d1 ? best : null;
}

function reachOf(g: Group): Step {
  const ls = g.lobes;
  const cx = ls.reduce((s, l) => s + l.x, 0) / ls.length,
    cz = ls.reduce((s, l) => s + l.z, 0) / ls.length;
  let best = ls[0]!;
  for (const l of ls) if (Math.hypot(l.x - cx, l.z - cz) < Math.hypot(best.x - cx, best.z - cz)) best = l;
  const rad = Math.max(...ls.map((l) => Math.hypot(l.x - best.x, l.z - best.z) + l.r * SHORE + REACH_PAD));
  return { ...blank('reach', best.x, best.z, rad), form: best.form, island: refOf(best), parts: ls.map(lobeOf) };
}

/** Centre of the circle through lobes 0, n/2 and n-1 (atoll and cove lobes sit on one circle). */
function circumcentre(ls: IslandData[]): { x: number; z: number; rho: number } | null {
  const a = ls[0]!,
    b = ls[Math.floor(ls.length / 2)]!,
    c = ls[ls.length - 1]!;
  const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a.x * a.x + a.z * a.z,
    b2 = b.x * b.x + b.z * b.z,
    c2 = c.x * c.x + c.z * c.z;
  const x = (a2 * (b.z - c.z) + b2 * (c.z - a.z) + c2 * (a.z - b.z)) / d,
    z = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { x, z, rho: Math.hypot(a.x - x, a.z - z) };
}

function pools(groups: Group[]): { reach: Cand[]; thread: Cand[]; circle: Cand[]; lagoon: Cand[] } {
  const out = { reach: [] as Cand[], thread: [] as Cand[], circle: [] as Cand[], lagoon: [] as Cand[] };
  for (const g of groups) {
    const ls = g.lobes,
      ids = ls.map((l) => l.id),
      form = ls[0]!.form;
    if (ls.length === 1) {
      if (form === 'single')
        out.circle.push({
          ids,
          step: {
            ...blank('circle', ls[0]!.x, ls[0]!.z, ls[0]!.r * SHORE + CIRCLE_PAD),
            form,
            island: refOf(ls[0]!),
            parts: ls.map(lobeOf),
          },
        });
      continue;
    }
    if (REACH_FORMS.includes(form)) out.reach.push({ ids, step: reachOf(g) });
    for (let i = 0; i < ls.length; i++)
      for (let j = i + 1; j < ls.length; j++) {
        const a = ls[i]!,
          b = ls[j]!,
          d = Math.hypot(a.x - b.x, a.z - b.z);
        // sailable gap: wide enough for the hull, and a real gap (not just two islands far apart)
        if (d < grounded(a.r + b.r) + 2 * HULL_R || d > grounded(a.r + b.r) + 40) continue;
        const mx = (a.x + b.x) / 2,
          mz = (a.z + b.z) / 2;
        if (ls.some((l) => Math.hypot(l.x - mx, l.z - mz) < grounded(l.r) + HULL_R)) continue;
        out.thread.push({
          ids,
          step: { ...blank('thread', mx, mz, d / 2), form, island: refOf(a), parts: [lobeOf(a), lobeOf(b)] },
        });
      }
    if (form === 'atoll' || form === 'cove') {
      const c = circumcentre(ls);
      const openR = c ? c.rho - grounded(Math.max(...ls.map((l) => l.r))) : 0;
      if (c && openR >= 6)
        out.lagoon.push({
          ids,
          step: { ...blank('lagoon', c.x, c.z, openR), form, island: refOf(ls[0]!), parts: ls.map(lobeOf) },
        });
    }
  }
  return out;
}

const DIRS: readonly Dir[] = ['W', 'E', 'N'];
const DIR_V: Record<Dir, readonly [number, number]> = { W: [-1, 0], E: [1, 0], N: [0, -1] };

/** The poem of a city (null when `cityId` isn't a city of this seed). `force` is the debug theme override. */
export function poemOf(cityId: string, seed: number, force: ThemeId | null): Poem | null {
  const home = cityById(cityId, seed, force);
  const m = ID_RE.exec(cityId);
  if (!home || !m) return null;
  const cx = Number(m[1]),
    cz = Number(m[2]);
  const rnd = mulberry32(hash3(hash3(cx, cz, POEM_SALT), seed | 0, Number(m[3]) ^ POEM_SALT));
  const homeKey = cellOf(cityId);

  const groups: Group[] = [];
  const dests: { id: string; ids: string[]; city: CityRef; r: number }[] = [];
  for (let dz = -SCAN; dz <= SCAN; dz++)
    for (let dx = -SCAN; dx <= SCAN; dx++) {
      const lobes = islandsInCell(cx + dx, cz + dz, seed);
      if (!lobes.length) continue;
      const key = cellOf(lobes[0]!.id);
      if (key === homeKey) continue;
      groups.push({ key, lobes });
      const c = lobes[0]!;
      if (c.city) {
        const city = cityRefOf(c, seed, force);
        if (city.theme !== home.theme) dests.push({ id: c.id, ids: lobes.map((l) => l.id), r: c.r, city });
      }
    }
  const pool = pools(groups);
  const used = new Set<string>();
  const take = (list: Cand[]): Step | null => {
    const free = list.filter((c) => c.ids.every((id) => !used.has(id)));
    if (!free.length) return null;
    const c = free[Math.floor(rnd() * free.length)]!;
    for (const id of c.ids) used.add(id);
    return c.step;
  };
  const homeRef: CityRef = { id: cityId, name: home.name, theme: home.theme, x: home.x, z: home.z };
  const steps: Step[] = [];
  let prev: { x: number; z: number } = home;
  const bearing = (): Step | null => {
    const tries: [Dir, number][] = [];
    for (const d of DIRS) for (let n = 2; n <= 5; n++) tries.push([d, n]);
    shuffle(tries, rnd);
    for (const [dir, n] of tries) {
      const x = prev.x + DIR_V[dir][0] * n * 100,
        z = prev.z + DIR_V[dir][1] * n * 100;
      if (Math.hypot(x - home.x, z - home.z) > MAX_FROM_HOME || !open(x, z, OPEN_PAD, seed)) continue;
      return { ...blank('bearing', x, z, BEARING_RAD), dir, n };
    }
    return null;
  };
  const carry = (): Step | null => {
    const free = dests.filter((d) => d.ids.every((id) => !used.has(id)));
    if (!free.length) return null;
    const d = free[Math.floor(rnd() * free.length)]!;
    for (const id of d.ids) used.add(id);
    return { ...blank('carry', d.city.x, d.city.z, ENTER_DIST + d.r * SHORE), dest: d.city };
  };
  const make: Record<StepType, () => Step | null> = {
    reach: () => take(pool.reach),
    thread: () => take(pool.thread),
    circle: () => take(pool.circle),
    lagoon: () => take(pool.lagoon),
    carry,
    bearing,
  };
  const want = 3 + Math.floor(rnd() * 3);
  while (steps.length < want) {
    const last = steps[steps.length - 1]?.type;
    // never the same type twice in a row unless nothing else fits; a bearing lands anywhere in the order, the fallback last
    const order = shuffle(
      STEP_TYPES.filter((t) => t !== last && t !== 'bearing'),
      rnd,
    );
    order.splice(Math.floor(rnd() * (order.length + 1)), 0, 'bearing');
    if (last) order.push(last);
    let s: Step | null = null;
    for (const t of order) {
      s = make[t]();
      if (s) break;
    }
    if (!s) break;
    steps.push(s);
    prev = s;
  }
  if (steps.length < 3) return null;

  // finale: open water near the last step
  const lastStep = steps[steps.length - 1]!;
  for (let t = 0; t < 300; t++) {
    const a = rnd() * Math.PI * 2,
      d = 120 + rnd() * 180 + (t >> 3) * 20;
    const x = lastStep.x + Math.cos(a) * d,
      z = lastStep.z + Math.sin(a) * d;
    if (open(x, z, OPEN_PAD, seed)) {
      // near-city clues: a post-pass, so no rnd() draws change routes or finale positions
      const nearest = (px: number, pz: number): CityRef | null =>
        nearOf(
          px,
          pz,
          islandsNear(px, pz, 1.5 * NEAR_MAX, seed, tmp)
            .filter((i) => i.city)
            .map((i) => cityRefOf(i, seed, force)),
        );
      const ownCity = (id: string): boolean => {
        const [ix, iz] = cellOf(id).split(',').map(Number) as [number, number];
        return islandsInCell(ix, iz, seed).some((i) => i.city);
      };
      // B: nearest city to the previous mark, unless that city is the mark itself (a carry destination)
      const harbour = (m: Step): CityRef | null => {
        const c = nearest(m.x, m.z);
        return c && c.id !== m.dest?.id ? c : null;
      };
      const out = steps.map((s, i) => {
        if (!s.island) return s;
        const port = i > 0 ? harbour(steps[i - 1]!) : null;
        return {
          ...s,
          near: ownCity(s.island.id) ? null : nearest(s.x, s.z),
          port: port && cellOf(port.id) !== cellOf(s.island.id) ? port : null,
        };
      });
      return {
        cityId,
        city: homeRef,
        steps: out,
        finale: { x, z, rad: FINALE_RAD, near: nearest(x, z), port: harbour(lastStep) },
      };
    }
  }
  return null;
}

export interface PoemEvent {
  kind: 'step' | 'found';
  cityId: string;
  /** step: the solved step; found: steps.length. */
  index: number;
}
export interface PoemState {
  poem: Poem;
  /** Solved prefix length (steps.length = the finale is revealed). */
  solved: number;
  found: boolean;
  /** circle: net winding (rad) and whether the last sample was inside the ring. */
  wind: number;
  inRing: boolean;
  /** Boat position at this poem's previous check (thread crossing / circle winding segments); `have` once set. */
  px: number;
  pz: number;
  have: boolean;
}
export interface PoemTracker {
  /** Listening: starts tracking this poem from step 0 (no-op if already tracked). */
  hear(f: Poem): void;
  /** Rebuild from stored progress (also starts tracking): `solved` steps done, `found` the finale reached. */
  setProgress(f: Poem, solved: number, found: boolean): void;
  /** Forget everything (seed change). */
  reset(): void;
  /** Live state of a heard poem, or null (do not mutate). */
  stateOf(cityId: string): PoemState | null;
  /** One frame: boat position and the discovery event (or null). Returns the shared event or null. */
  update(x: number, z: number, cityEvent: { kind: string; id: string } | null): PoemEvent | null;
}

/** Does the move (px,pz)->(x,z) cross the centre line a-b within the open water between the two grounding circles? */
const crosses = (px: number, pz: number, x: number, z: number, a: PoemLobe, b: PoemLobe): boolean => {
  const d1x = x - px,
    d1z = z - pz,
    d2x = b.x - a.x,
    d2z = b.z - a.z,
    den = d1x * d2z - d1z * d2x;
  if (den === 0) return false;
  const t = ((a.x - px) * d2z - (a.z - pz) * d2x) / den,
    u = ((a.x - px) * d1z - (a.z - pz) * d1x) / den;
  const len = Math.hypot(d2x, d2z);
  return t >= 0 && t <= 1 && u >= grounded(a.r) / len && u <= 1 - grounded(b.r) / len;
};

export function createPoemTracker(): PoemTracker {
  const byId = new Map<string, PoemState>();
  const list: PoemState[] = [];
  const ev: PoemEvent = { kind: 'step', cityId: '', index: 0 };
  let at = ''; // the city whose enter event fired and hasn't been left
  const fire = (kind: PoemEvent['kind'], s: PoemState, index: number): PoemEvent => {
    ev.kind = kind;
    ev.cityId = s.poem.cityId;
    ev.index = index;
    return ev;
  };
  const met = (s: PoemState, st: Step, x: number, z: number): boolean => {
    switch (st.type) {
      case 'reach':
        for (const l of st.parts) if (Math.hypot(x - l.x, z - l.z) <= l.r * SHORE + REACH_PAD) return true;
        return false;
      case 'thread':
        return s.have && crosses(s.px, s.pz, x, z, st.parts[0]!, st.parts[1]!);
      case 'circle': {
        const inside = Math.hypot(x - st.x, z - st.z) <= st.rad;
        if (inside && s.inRing && s.have) {
          const ax = s.px - st.x,
            az = s.pz - st.z,
            bx = x - st.x,
            bz = z - st.z;
          s.wind += Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
        } else s.wind = 0;
        s.inRing = inside;
        return Math.abs(s.wind) >= Math.PI * 2;
      }
      case 'carry':
        return at === st.dest!.id;
      default:
        return Math.hypot(x - st.x, z - st.z) <= st.rad;
    }
  };
  return {
    hear(f) {
      if (!byId.has(f.cityId)) this.setProgress(f, 0, false);
    },
    setProgress(f, solved, found) {
      let s = byId.get(f.cityId);
      if (!s) {
        s = {
          poem: f,
          solved: 0,
          found: false,
          wind: 0,
          inRing: false,
          px: 0,
          pz: 0,
          have: false,
        };
        byId.set(f.cityId, s);
        list.push(s);
      }
      s.poem = f;
      s.solved = Math.max(0, Math.min(f.steps.length, solved));
      s.found = found && s.solved === f.steps.length;
      s.wind = 0;
      s.inRing = false;
      s.have = false;
    },
    reset() {
      byId.clear();
      list.length = 0;
      at = '';
    },
    stateOf: (id) => byId.get(id) ?? null,
    update(x, z, cityEvent) {
      if (cityEvent) at = cityEvent.kind === 'left' ? '' : cityEvent.id;
      let out: PoemEvent | null = null;
      for (let i = 0; i < list.length && !out; i++) {
        const s = list[i]!,
          f = s.poem;
        if (s.found) continue;
        if (s.solved === f.steps.length) {
          s.px = x;
          s.pz = z;
          s.have = true;
          if (Math.hypot(x - f.finale.x, z - f.finale.z) <= f.finale.rad) {
            s.found = true;
            out = fire('found', s, f.steps.length);
          }
          continue;
        }
        const idx = s.solved;
        const hit = met(s, f.steps[idx]!, x, z);
        s.px = x;
        s.pz = z;
        s.have = true;
        if (hit) {
          s.solved++;
          s.wind = 0;
          s.inRing = false;
          out = fire('step', s, idx);
        }
      }
      return out;
    },
  };
}
