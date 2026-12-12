/**
 * Game shell: loading, title, pause and settings overlays plus fading control hints. DOM built from TS.
 *
 * Integration contract (main.ts):
 *
 *   const save = loadSave();
 *   let settings = save.settings;
 *   const shell = createShell({
 *     initialSettings: settings,
 *     hasSave: save.world !== null,
 *     getSeed: () => world.seed,
 *     onStart: () => audio.unlock(),                 // user gesture: title -> playing
 *     onNewSea: () => { reseed(); audio.unlock(); }, // new seed, then playing (no onStart call)
 *     onEscape: () => map.close(),                   // optional: return true to consume Esc (e.g. close an overlay) instead of pausing
 *     onPause: () => { paused = true; autosave.flush(); },
 *     onResume: () => { paused = false; },
 *     onSettingsChange: (s) => { settings = s; applyQuality(s); writeSave({ ...save, settings: s, savedAt: Date.now() }); },
 *   });
 *   // after the first frame renders:  shell.ready();
 *   // after reseeding:                shell.setSeed(world.seed);
 *   // the sim should run only while shell.state === 'playing'.
 *
 * The shell never calls writeSave itself; persistence is the integrator's job. It only handles Esc/Enter/Space
 * (Enter/Space only on the title screen, never on a focused control) and never preventDefaults other keys.
 */
import { BOATS, boatEntry } from '../boat/catalog.ts';
import { credits, type Credit } from '../assets/catalog.ts';
import { DPR_CAPS, QUALITIES, sanitizeSettings, type Settings } from '../settings.ts';
import './shell.css';

export type ShellState = 'loading' | 'title' | 'playing' | 'paused' | 'settings' | 'credits';

export interface ShellOptions {
  onStart(): void;
  onNewSea(): void;
  onPause(): void;
  onResume(): void;
  onSettingsChange(settings: Settings): void;
  getSeed(): number;
  /** Checked first when playing; return true to consume Esc (no pause). */
  onEscape?(): boolean;
  initialSettings: Settings;
  hasSave: boolean;
}
export interface Shell {
  /** Hide the loading screen and show the title. */
  ready(): void;
  /** Dev: skip the title and start sailing (`?autostart`). */
  begin(): void;
  /** A plain click on the scene (not a camera drag): starts sailing from the title. */
  sceneClick(): void;
  readonly state: ShellState;
  /** True on the title and on screens opened from it (options, credits): the boat keeps floating, ambience keeps playing. */
  readonly atTitle: boolean;
  /** Refresh the displayed seed (call after reseeding). */
  setSeed(seed: number): void;
  /** Top-centre banner, only while playing (dropped otherwise); replaces the current one. Kicker null = name only. */
  announce(kicker: string | null, name: string, sub?: string): void;
  destroy(): void;
}

const HINT_TEXT = 'W/S throttle · A/D steer · drag to look · scroll to zoom · L lamp · Tab map · Esc pause';
const HINT_MS = 8000;

const KIND_TITLES: readonly [Credit['kind'], string][] = [
  ['music', 'Music'],
  ['model', 'Models'],
  ['sound', 'Sounds'],
];

/** The long pipeline notes in credits.json, boiled down to what a player would care about. */
function briefChanges(c: Credit): string[] {
  const m = c.modified.toLowerCase();
  const out: string[] = [];
  const add = (re: RegExp, word: string): void => {
    if (re.test(m)) out.push(word);
  };
  add(/trimmed/, 'trimmed');
  add(/slices/, 'cut into slices');
  add(/loop/, 'looped');
  add(/mono/, 'mono');
  add(/re-oriented|rescaled/, 're-oriented, rescaled');
  add(/vertex colors/, 'baked colors');
  add(/decimated/, 'simplified');
  add(/normalized/, 'normalized');
  return out;
}

/** Same source listed twice (e.g. one sound used for two cues) becomes one row. Sorted by author, then title. */
function creditGroups(): { title: string; items: { c: Credit; changes: string[] }[] }[] {
  return KIND_TITLES.map(([kind, title]) => {
    const bySource = new Map<string, { c: Credit; changes: string[] }>();
    for (const c of credits) {
      if (c.kind !== kind) continue;
      const prev = bySource.get(c.sourceUrl);
      const changes = briefChanges(c);
      if (prev) prev.changes = [...new Set([...prev.changes, ...changes])];
      else bySource.set(c.sourceUrl, { c, changes });
    }
    const items = [...bySource.values()].sort(
      (a, b) =>
        a.c.author.localeCompare(b.c.author, 'en', { sensitivity: 'base' }) ||
        a.c.title.localeCompare(b.c.title, 'en', { sensitivity: 'base' }),
    );
    return { title, items };
  }).filter((g) => g.items.length > 0);
}
function link(href: string, text: string): HTMLAnchorElement {
  const a = el('a', undefined, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `sh-btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function createShell(opts: ShellOptions): Shell {
  let settings = sanitizeSettings(opts.initialSettings);
  let state: ShellState = 'loading';
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let bannerTimer: ReturnType<typeof setTimeout> | undefined;
  let hasSave = opts.hasSave;

  const root = el('div', 'sh');
  const mkLayer = (cls: string, label?: string): HTMLElement => {
    const l = el('div', `sh-layer ${cls}`);
    if (label) {
      l.setAttribute('role', 'dialog');
      l.setAttribute('aria-label', label);
    }
    root.appendChild(l);
    return l;
  };

  // loading
  const loading = mkLayer('sh-loading');
  loading.setAttribute('role', 'status');
  loading.appendChild(el('p', undefined, 'sailing out…'));
  loading.classList.add('on');

  // title
  const title = mkLayer('sh-title', 'Sails');
  title.appendChild(el('h1', 'sh-name', 'sails'));
  title.appendChild(el('div', 'sh-horizon'));
  const note = el('p', 'sh-note');
  title.appendChild(note);
  // Boat cycler (title only; it never listens for keys, so A/D/arrows stay the game's).
  const cycler = el('div', 'sh-boat');
  cycler.setAttribute('role', 'group');
  cycler.setAttribute('aria-label', 'Boat');
  const boatName = el('span', 'sh-boat-name');
  boatName.setAttribute('aria-live', 'polite');
  const cycle = (d: number): void => {
    const i = BOATS.findIndex((b) => b.id === settings.boat);
    settings.boat = BOATS[(i + d + BOATS.length) % BOATS.length]!.id;
    renderBoat();
    emit();
  };
  const prevBoat = button('‹', 'sh-arrow', () => cycle(-1));
  const nextBoat = button('›', 'sh-arrow', () => cycle(1));
  prevBoat.setAttribute('aria-label', 'Previous boat');
  nextBoat.setAttribute('aria-label', 'Next boat');
  cycler.append(prevBoat, boatName, nextBoat);
  cycler.addEventListener('click', (e) => e.stopPropagation()); // clicking the label must not start the game
  title.appendChild(cycler);
  const titleRow = el('div', 'sh-row');
  const startBtn = button('Set sail', 'main', () => start(false));
  const newSeaBtn = button('New sea', 'quiet', () => start(true));
  const optionsBtn = button('Options', 'quiet', () => openSettings('title'));
  const creditsBtn = button('Credits', 'quiet', () => openCredits('title'));
  titleRow.append(startBtn, newSeaBtn, optionsBtn, creditsBtn);
  title.appendChild(titleRow);

  // pause
  const pause = mkLayer('sh-pause', 'Paused');
  const pcol = el('div', 'sh-col');
  const resumeBtn = button('Resume', 'main', () => resume());
  const settingsBtn = button('Settings', '', () => openSettings('paused'));
  const seedBtn = button('', 'quiet sh-seed', () => void copySeed());
  const pauseCreditsBtn = button('Credits', '', () => openCredits('paused'));
  pcol.append(el('h2', undefined, 'paused'), resumeBtn, settingsBtn, pauseCreditsBtn, seedBtn);
  pause.appendChild(pcol);

  // settings
  const panel = mkLayer('sh-pause', 'Settings');
  const scol = el('div', 'sh-col');
  scol.appendChild(el('h2', undefined, 'settings'));
  const emit = (): void => opts.onSettingsChange(sanitizeSettings(settings));
  const boatSeg = (): HTMLElement =>
    seg(
      'boat',
      'Boat',
      BOATS.map((b) => b.id),
      BOATS.map((b) => b.name),
      settings.boat,
      (v) => {
        settings.boat = v;
        renderBoat();
      },
    );

  const seg = (
    name: string,
    label: string,
    values: readonly (string | number)[],
    names: string[],
    cur: string | number,
    set: (v: string) => void,
  ): HTMLElement => {
    const f = el('fieldset', 'sh-field');
    f.appendChild(el('legend', undefined, label));
    const g = el('div', 'sh-seg');
    values.forEach((v, i) => {
      const l = el('label');
      const r = el('input');
      r.type = 'radio';
      r.name = name;
      r.value = String(v);
      r.checked = v === cur;
      r.addEventListener('change', () => {
        set(r.value);
        emit();
      });
      l.append(r, document.createTextNode(names[i] ?? String(v)));
      g.appendChild(l);
    });
    f.appendChild(g);
    return f;
  };
  const slider = (id: string, label: string, key: keyof Settings['volume']): HTMLElement => {
    const f = el('div', 'sh-field');
    const l = el('label', 't', label);
    l.htmlFor = id;
    const r = el('input');
    r.type = 'range';
    r.id = id;
    r.min = '0';
    r.max = '1';
    r.step = '0.05';
    r.value = String(settings.volume[key]);
    r.addEventListener('input', () => {
      settings.volume[key] = Number(r.value);
      emit();
    });
    f.append(l, r);
    return f;
  };
  const hintsField = el('div', 'sh-field');
  const hintsLabel = el('label', 't', 'Control hints');
  hintsLabel.htmlFor = 'sh-hints';
  const hintsBox = el('input');
  hintsBox.type = 'checkbox';
  hintsBox.id = 'sh-hints';
  hintsBox.checked = settings.showHints;
  hintsBox.addEventListener('change', () => {
    settings.showHints = hintsBox.checked;
    emit();
  });
  hintsField.append(hintsLabel, hintsBox);

  const boatField = boatSeg();
  scol.append(
    boatField,
    seg('q', 'Quality', QUALITIES, ['Low', 'Medium', 'High'], settings.quality, (v) => {
      settings.quality = sanitizeSettings({ quality: v }).quality;
    }),
    seg('dpr', 'Sharpness cap', DPR_CAPS, ['1×', '1.5×', '2×'], settings.dprCap, (v) => {
      settings.dprCap = Number(v);
    }),
    slider('sh-vm', 'Master volume', 'master'),
    slider('sh-va', 'Ambience', 'ambience'),
    slider('sh-vs', 'Effects', 'sfx'),
    slider('sh-vu', 'Music', 'music'),
    hintsField,
  );
  const backBtn = button('Back', 'quiet', () => closeSettings());
  scol.appendChild(backBtn);
  panel.appendChild(scol);

  // settings is opened from the title ('Options') or pause ('Settings'); Esc / Back returns there
  let settingsFrom: 'title' | 'paused' = 'paused';
  function openSettings(from: 'title' | 'paused'): void {
    if (state !== from) return;
    settingsFrom = from;
    go('settings');
  }
  function closeSettings(): void {
    if (state !== 'settings') return;
    go(settingsFrom, settingsFrom === 'title' ? optionsBtn : settingsBtn);
  }

  // credits (opened from title or pause; Esc / Back returns there)
  let creditsFrom: 'title' | 'paused' = 'title';
  const creditsLayer = mkLayer('sh-credits', 'Credits');
  const creditsBack = button('Back', 'quiet', () => closeCredits());
  const creditsScroll = el('div', 'sh-credits-scroll');
  creditsScroll.tabIndex = 0; // keyboard scrolling (arrows, PgUp/PgDn, Space)
  creditsScroll.setAttribute('aria-label', 'Credits');
  creditsScroll.setAttribute('role', 'region');
  const ccol = el('div', 'sh-credits-col');
  ccol.append(
    creditsBack,
    el('h2', undefined, 'credits'),
    el('p', 'sh-credits-lead', 'Sails is built on free works by generous people. Thank you to every author below.'),
    el('p', 'sh-credits-code', 'Code and generated sounds: Sails'),
  );
  for (const g of creditGroups()) {
    const sec = el('section', 'sh-credits-group');
    sec.appendChild(el('h3', undefined, g.title));
    const ul = el('ul');
    for (const { c, changes } of g.items) {
      const li = el('li');
      const main = el('div', 'sh-cr-main');
      main.appendChild(link(c.sourceUrl, c.title));
      const meta = el('div', 'sh-cr-meta');
      meta.append(el('span', undefined, `${c.author} · `), link(c.licenseUrl, c.license));
      if (c.nc) meta.appendChild(el('span', 'sh-cr-nc', ' · non-commercial'));
      li.append(main, meta);
      if (changes.length) li.appendChild(el('div', 'sh-cr-mod', `Modified: ${changes.join(', ')}`));
      ul.appendChild(li);
    }
    sec.appendChild(ul);
    ccol.appendChild(sec);
  }
  creditsScroll.appendChild(ccol);
  creditsLayer.appendChild(creditsScroll);
  function openCredits(from: 'title' | 'paused'): void {
    if (state !== from) return;
    creditsFrom = from;
    creditsScroll.scrollTop = 0;
    go('credits');
  }
  function closeCredits(): void {
    if (state !== 'credits') return;
    go(creditsFrom, creditsFrom === 'title' ? creditsBtn : pauseCreditsBtn);
  }

  // hints + toast
  const hints = el('p', 'sh-hints', HINT_TEXT);
  hints.setAttribute('aria-hidden', 'true');
  const toast = el('div', 'sh-toast');
  toast.setAttribute('role', 'status');
  const banner = el('div', 'sh-banner');
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  const bKicker = el('p', 'sh-banner-kicker'),
    bName = el('p', 'sh-banner-name'),
    bSub = el('p', 'sh-banner-sub');
  banner.append(bKicker, bName, bSub);
  root.append(hints, toast, banner);
  document.body.appendChild(root);

  function say(msg: string): void {
    toast.textContent = msg;
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('on'), 1800);
  }
  function hideBanner(): void {
    clearTimeout(bannerTimer);
    banner.classList.remove('on');
  }
  function announce(kicker: string | null, name: string, sub?: string): void {
    if (state !== 'playing') return;
    hideBanner();
    bKicker.textContent = kicker ?? '';
    bKicker.hidden = !kicker;
    bName.textContent = name;
    bSub.textContent = sub ?? '';
    bSub.hidden = !sub;
    banner.getBoundingClientRect(); // restart the transition when replacing a visible banner
    banner.classList.add('on');
    bannerTimer = setTimeout(() => banner.classList.remove('on'), kicker ? 5000 : 3000);
  }
  async function copySeed(): Promise<void> {
    try {
      await navigator.clipboard.writeText(String(opts.getSeed()));
      say('Seed copied');
    } catch {
      say('Could not copy the seed');
    }
  }
  function renderTitle(): void {
    note.textContent = hasSave ? 'Pick up where you left off.' : 'An endless sea. No destination.';
    startBtn.textContent = hasSave ? 'Keep sailing' : 'Set sail';
    newSeaBtn.hidden = !hasSave;
  }
  function renderBoat(): void {
    boatName.textContent = boatEntry(settings.boat).name;
    boatField.querySelectorAll('input').forEach((i) => {
      i.checked = i.value === settings.boat;
    });
  }
  function renderSeed(): void {
    seedBtn.textContent = `Sea ${opts.getSeed()} · copy`;
    seedBtn.setAttribute('aria-label', `Copy seed ${opts.getSeed()}`);
  }

  function go(next: ShellState, focusOverride?: HTMLElement): void {
    state = next;
    if (next !== 'playing') hideBanner();
    loading.classList.toggle('on', next === 'loading');
    title.classList.toggle('on', next === 'title');
    pause.classList.toggle('on', next === 'paused');
    panel.classList.toggle('on', next === 'settings');
    creditsLayer.classList.toggle('on', next === 'credits');
    if (next === 'paused') renderSeed();
    const focus =
      next === 'title'
        ? startBtn
        : next === 'paused'
          ? resumeBtn
          : next === 'settings'
            ? backBtn
            : next === 'credits'
              ? creditsScroll
              : null;
    // Wait a frame: hidden layers become focusable only once visible.
    if (focusOverride ?? focus) requestAnimationFrame(() => (focusOverride ?? focus)!.focus({ preventScroll: true }));
    else (document.activeElement as HTMLElement | null)?.blur();
  }
  function showHints(): void {
    clearTimeout(hintTimer);
    if (!settings.showHints) return;
    hints.classList.add('on');
    hintTimer = setTimeout(() => hints.classList.remove('on'), HINT_MS);
  }
  function start(newSea: boolean): void {
    if (state !== 'title') return;
    if (newSea) opts.onNewSea();
    else opts.onStart();
    hasSave = true;
    go('playing');
    showHints();
  }
  function doPause(): void {
    if (state !== 'playing') return;
    clearTimeout(hintTimer);
    hints.classList.remove('on');
    opts.onPause();
    go('paused');
  }
  function resume(): void {
    if (state !== 'paused' && !(state === 'settings' && settingsFrom === 'paused')) return;
    go('playing');
    opts.onResume();
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (e.code === 'Escape') {
      if (state === 'playing') {
        if (!opts.onEscape?.()) doPause();
      } else if (state === 'paused') resume();
      else if (state === 'settings') closeSettings();
      else if (state === 'credits') closeCredits();
      else return;
      e.preventDefault();
    } else if ((e.code === 'Enter' || e.code === 'Space') && state === 'title') {
      // A focused control handles its own Enter/Space.
      const t = e.target;
      if (t instanceof HTMLElement && t.closest('button, input')) return;
      e.preventDefault();
      start(false);
    }
  };
  const onVis = (): void => {
    if (document.visibilityState === 'hidden') doPause();
  };
  addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVis);
  renderTitle();
  renderBoat();

  return {
    ready() {
      if (state !== 'loading') return;
      renderTitle();
      go('title');
      if (new URLSearchParams(location.search).has('credits')) openCredits('title'); // dev: open on load
    },
    begin() {
      this.ready();
      start(false);
    },
    sceneClick() {
      start(false);
    },
    get state() {
      return state;
    },
    get atTitle() {
      return (
        state === 'title' ||
        (state === 'settings' && settingsFrom === 'title') ||
        (state === 'credits' && creditsFrom === 'title')
      );
    },
    setSeed() {
      if (state === 'paused') renderSeed();
    },
    announce,
    destroy() {
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      clearTimeout(hintTimer);
      clearTimeout(toastTimer);
      clearTimeout(bannerTimer);
      root.remove();
    },
  };
}
