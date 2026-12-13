// Dock requests, wired up: arrival at a dock -> prompt -> invitation letter (accept / decline) -> cargo on deck, map marks
// -> arrival at the destination dock -> prompt -> thank-you letter + a 'request' stamp. Offers are never saved; accepted ones are.
import { addBonus } from '../stamps/stamps.ts';
import type { Letter } from '../ui/letter.ts';
import type { MapMark, SailsMap } from '../ui/map.ts';
import { cityById } from '../world/atlas.ts';
import type { NearestCity } from '../world/query.ts';
import type { ThemeId } from '../world/themes.ts';
import type { CargoView } from './cargo.ts';
import { DOCK_LEAVE, DOCK_RANGE, DOCK_SPEED, dockTip } from './dock.ts';
import {
  MAX_ACTIVE,
  accept,
  citiesAround,
  deliver,
  makeRequest,
  offerFor,
  type Cargo,
  type Request,
} from './requests.ts';
import { loadRequests, saveRequests, type RequestState } from './store.ts';
import { CARGO_LABEL, inviteLetter, thanksLetter } from './text.ts';

export const PROMPT_OFFER = 'request-offer',
  PROMPT_DELIVER = 'request-deliver';

export interface RequestsDeps {
  letter: Letter;
  map: SailsMap;
  cargo: CargoView;
  getSeed(): number;
  /** The `?city` theme override (names depend on it). */
  force: ThemeId | null;
  /** False: nothing is written (dev seed, debug-forced requests). */
  persist(): boolean;
  /** Has the player found this city (its exact marker is shown instead of a search circle)? */
  isKnown(cityId: string): boolean;
  showPrompt(id: string, label: string): void;
  hidePrompt(id: string): void;
  /** A new stamp was earned (stampbook thunk). */
  stamped(key: string): void;
  /** `?debug&request=<cargo>`: every dock arrival offers this cargo. `?debug&cargo=<a,b>`: these start aboard. */
  forceOffer?: Cargo | null;
  forceAboard?: readonly Cargo[];
  /** A delivery was handed over at `cityId` (a plant cutting there becomes that city's seed). */
  onDelivered?(cargo: Cargo, cityId: string): void;
  /** Open the invitation as soon as it is offered (screenshots). */
  forceOpen?: boolean;
}
export interface ActiveInfo {
  title: string;
  meta: string;
}
export interface Requests {
  /** Per frame: the boat, and the nearest city within range (null when none). */
  update(x: number, z: number, speed: number, city: NearestCity | null, playing: boolean): void;
  /** The prompt was used. */
  use(id: string): void;
  /** Rebuild marks and cargo (seed change, a city discovered). */
  refresh(): void;
  /** Show the prompt for the current dock again (another system borrowed the prompt slot). */
  repaint(): void;
  /** For the letters drawer. */
  list(): ActiveInfo[];
}

export function createRequests(d: RequestsDeps): Requests {
  let state: RequestState = loadRequests();
  let dockId: string | null = null,
    offer: Request | null = null,
    boardSeed = NaN;
  const nameOf = (id: string, seed: number): string | null => cityById(id, seed, d.force)?.name ?? null;
  const mine = (): Request[] => state.active.filter((r) => r.seed === d.getSeed());
  const save = (): void => {
    if (d.persist()) saveRequests(state);
  };

  /** A debug request toward the first city 1-4 cells from `from` (cell ids need no city). */
  function debugRequest(cargo: Cargo, from: string, n: number): Request | null {
    const seed = d.getSeed(),
      all = citiesAround(seed, from),
      to = all[n % Math.max(1, all.length)];
    return to ? makeRequest(seed, from, to, cargo, 1000 + n, Math.random) : null;
  }

  function refresh(): void {
    const seed = d.getSeed(),
      list = mine(),
      search: MapMark[] = [],
      exact: MapMark[] = [];
    for (const r of list) {
      const c = cityById(r.to, seed, d.force);
      if (!c) continue;
      if (d.isKnown(r.to)) exact.push({ id: r.id, x: c.x, z: c.z });
      else search.push({ id: r.id, x: r.cx, z: r.cz, r: r.r });
    }
    d.map.setMarks('search', search);
    d.map.setMarks('delivery', exact);
    d.cargo.set(list); // cheap when nothing changed: slots are keyed by request id
  }

  function showPrompt(): void {
    if (dockId !== null && mine().some((r) => r.to === dockId)) {
      d.hidePrompt(PROMPT_OFFER);
      d.showPrompt(PROMPT_DELIVER, 'Hand over the cargo');
    } else {
      d.hidePrompt(PROMPT_DELIVER);
      if (offer) d.showPrompt(PROMPT_OFFER, 'Read the harbour letter');
      else d.hidePrompt(PROMPT_OFFER);
    }
  }

  function arrive(id: string): void {
    dockId = id;
    const seed = d.getSeed();
    state = { ...state, arrivals: state.arrivals + 1 };
    save();
    if (mine().some((r) => r.to === id)) offer = null;
    else {
      const forced = d.forceOffer ? debugRequest(d.forceOffer, id, state.arrivals) : null;
      offer =
        forced && mine().length < MAX_ACTIVE
          ? forced
          : offerFor({
              seed,
              from: id,
              completed: state.completed,
              arrivals: state.arrivals,
              active: mine().length,
              avoid: mine().map((r) => r.to),
              force: d.force,
            });
    }
    showPrompt();
    if (d.forceOpen && offer) useOffer();
  }

  function leave(): void {
    dockId = null;
    offer = null;
    d.hidePrompt(PROMPT_OFFER);
    d.hidePrompt(PROMPT_DELIVER);
  }

  function useOffer(): void {
    const o = offer;
    if (!o || dockId === null) return;
    const seed = d.getSeed(),
      from = nameOf(o.from, seed) ?? 'this harbour',
      c = inviteLetter(o.cargo, from, d.isKnown(o.to) ? nameOf(o.to, seed) : null);
    d.letter.show({
      ...c,
      note: `${CARGO_LABEL[o.cargo]} would ride on your deck. No hurry: it waits as long as you do.`,
      actions: [
        {
          label: 'Take it aboard',
          primary: true,
          run() {
            const a = accept(o);
            if (!a || offer !== o || mine().length >= MAX_ACTIVE) return;
            state = { ...state, active: [...state.active, a] };
            save();
            offer = null;
            refresh();
            showPrompt();
          },
        },
        {
          label: 'Not this time',
          run() {
            if (offer !== o) return;
            offer = null;
            showPrompt();
          },
        },
      ],
    });
  }

  function useDeliver(): void {
    const r = mine().find((q) => q.to === dockId);
    const done = r && dockId !== null ? deliver(r, dockId) : null;
    if (!r || !done) return;
    const seed = d.getSeed(),
      to = nameOf(r.to, seed) ?? 'the harbour';
    state = { active: state.active.filter((q) => q !== r), completed: state.completed + 1, arrivals: state.arrivals };
    save();
    const stamp = d.persist() && addBonus({ kind: 'request', id: done.id, at: Date.now() });
    if (stamp) d.stamped(`request:${done.id}`);
    const t = thanksLetter(r.cargo, to);
    d.letter.show(stamp ? t : { ...t, note: d.persist() ? null : 'Debug delivery: nothing is saved.' });
    d.onDelivered?.(r.cargo, r.to);
    refresh();
    showPrompt();
  }

  return {
    update(x, z, speed, city, playing) {
      if (boardSeed !== d.getSeed()) {
        boardSeed = d.getSeed();
        if (d.forceAboard?.length) {
          const from = '0,0,0';
          state = {
            ...state,
            active: d.forceAboard
              .map((k, i) => debugRequest(k, from, i))
              .filter((r): r is Request => r !== null)
              .map((r) => ({ ...r, phase: 'accepted' as const })),
          };
        }
        refresh();
      }
      const tip = city ? dockTip(city.id, d.getSeed(), d.force) : null,
        dist = tip ? Math.hypot(x - tip.x, z - tip.z) : Infinity;
      if (dockId !== null) {
        if (city?.id !== dockId || dist > DOCK_LEAVE) leave();
      } else if (playing && city && dist <= DOCK_RANGE && Math.abs(speed) <= DOCK_SPEED) arrive(city.id);
    },
    use(id) {
      if (id === PROMPT_OFFER) useOffer();
      else if (id === PROMPT_DELIVER) useDeliver();
    },
    refresh,
    repaint() {
      if (dockId !== null) showPrompt();
    },
    list() {
      const seed = d.getSeed();
      return mine().map((r) => {
        const to = nameOf(r.to, seed) ?? 'a far harbour',
          known = d.isKnown(r.to);
        return {
          title: `${CARGO_LABEL[r.cargo]} for ${known ? to : 'an unseen harbour'}`,
          meta: known ? 'marked on your chart' : 'somewhere in the dotted circle',
        };
      });
    },
  };
}
