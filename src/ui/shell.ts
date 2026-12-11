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
import { DPR_CAPS, QUALITIES, sanitizeSettings, type Settings } from '../settings.ts';
import './shell.css';

export type ShellState = 'loading' | 'title' | 'playing' | 'paused' | 'settings';

export interface ShellOptions {
  onStart(): void;
  onNewSea(): void;
  onPause(): void;
  onResume(): void;
  onSettingsChange(settings: Settings): void;
  getSeed(): number;
  initialSettings: Settings;
  hasSave: boolean;
}
export interface Shell {
  /** Hide the loading screen and show the title. */
  ready(): void;
  /** Dev: skip the title and start sailing (`?autostart`). */
  begin(): void;
  readonly state: ShellState;
  /** Refresh the displayed seed (call after reseeding). */
  setSeed(seed: number): void;
  destroy(): void;
}

const HINT_TEXT = 'W/S throttle · A/D steer · drag to look · scroll to zoom · L lamp · Esc pause';
const HINT_MS = 8000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `sh-btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

export function createShell(opts: ShellOptions): Shell {
  let settings = sanitizeSettings(opts.initialSettings);
  let state: ShellState = 'loading';
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let hasSave = opts.hasSave;

  const root = el('div', 'sh');
  const mkLayer = (cls: string, label?: string): HTMLElement => {
    const l = el('div', `sh-layer ${cls}`);
    if (label) { l.setAttribute('role', 'dialog'); l.setAttribute('aria-label', label); }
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
  titleRow.append(startBtn, newSeaBtn);
  title.appendChild(titleRow);
  title.addEventListener('click', () => start(false));

  // pause
  const pause = mkLayer('sh-pause', 'Paused');
  const pcol = el('div', 'sh-col');
  const resumeBtn = button('Resume', 'main', () => resume());
  const settingsBtn = button('Settings', '', () => go('settings'));
  const seedBtn = button('', 'quiet sh-seed', () => void copySeed());
  pcol.append(el('h2', undefined, 'paused'), resumeBtn, settingsBtn, seedBtn);
  pause.appendChild(pcol);

  // settings
  const panel = mkLayer('sh-pause', 'Settings');
  const scol = el('div', 'sh-col');
  scol.appendChild(el('h2', undefined, 'settings'));
  const emit = (): void => opts.onSettingsChange(sanitizeSettings(settings));
  const boatSeg = (): HTMLElement => seg('boat', 'Boat', BOATS.map((b) => b.id), BOATS.map((b) => b.name), settings.boat, (v) => { settings.boat = v; renderBoat(); });

  const seg = (name: string, label: string, values: readonly (string | number)[], names: string[], cur: string | number, set: (v: string) => void): HTMLElement => {
    const f = el('fieldset', 'sh-field');
    f.appendChild(el('legend', undefined, label));
    const g = el('div', 'sh-seg');
    values.forEach((v, i) => {
      const l = el('label');
      const r = el('input');
      r.type = 'radio'; r.name = name; r.value = String(v); r.checked = v === cur;
      r.addEventListener('change', () => { set(r.value); emit(); });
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
    r.type = 'range'; r.id = id; r.min = '0'; r.max = '1'; r.step = '0.05'; r.value = String(settings.volume[key]);
    r.addEventListener('input', () => { settings.volume[key] = Number(r.value); emit(); });
    f.append(l, r);
    return f;
  };
  const hintsField = el('div', 'sh-field');
  const hintsLabel = el('label', 't', 'Control hints');
  hintsLabel.htmlFor = 'sh-hints';
  const hintsBox = el('input');
  hintsBox.type = 'checkbox'; hintsBox.id = 'sh-hints'; hintsBox.checked = settings.showHints;
  hintsBox.addEventListener('change', () => { settings.showHints = hintsBox.checked; emit(); });
  hintsField.append(hintsLabel, hintsBox);

  const boatField = boatSeg();
  scol.append(
    boatField,
    seg('q', 'Quality', QUALITIES, ['Low', 'Medium', 'High'], settings.quality, (v) => { settings.quality = sanitizeSettings({ quality: v }).quality; }),
    seg('dpr', 'Sharpness cap', DPR_CAPS, ['1×', '1.5×', '2×'], settings.dprCap, (v) => { settings.dprCap = Number(v); }),
    slider('sh-vm', 'Master volume', 'master'),
    slider('sh-va', 'Ambience', 'ambience'),
    slider('sh-vs', 'Effects', 'sfx'),
    slider('sh-vu', 'Music', 'music'),
    hintsField,
  );
  const backBtn = button('Back', 'quiet', () => go('paused'));
  scol.appendChild(backBtn);
  panel.appendChild(scol);

  // hints + toast
  const hints = el('p', 'sh-hints', HINT_TEXT);
  hints.setAttribute('aria-hidden', 'true');
  const toast = el('div', 'sh-toast');
  toast.setAttribute('role', 'status');
  root.append(hints, toast);
  document.body.appendChild(root);

  function say(msg: string): void {
    toast.textContent = msg;
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('on'), 1800);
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
    boatField.querySelectorAll('input').forEach((i) => { i.checked = i.value === settings.boat; });
  }
  function renderSeed(): void {
    seedBtn.textContent = `Sea ${opts.getSeed()} · copy`;
    seedBtn.setAttribute('aria-label', `Copy seed ${opts.getSeed()}`);
  }

  function go(next: ShellState): void {
    state = next;
    loading.classList.toggle('on', next === 'loading');
    title.classList.toggle('on', next === 'title');
    pause.classList.toggle('on', next === 'paused');
    panel.classList.toggle('on', next === 'settings');
    if (next === 'paused') renderSeed();
    const focus = next === 'title' ? startBtn : next === 'paused' ? resumeBtn : next === 'settings' ? backBtn : null;
    // Wait a frame: hidden layers become focusable only once visible.
    if (focus) requestAnimationFrame(() => focus.focus({ preventScroll: true }));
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
    if (newSea) opts.onNewSea(); else opts.onStart();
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
    if (state !== 'paused' && state !== 'settings') return;
    go('playing');
    opts.onResume();
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (e.code === 'Escape') {
      if (state === 'playing') doPause();
      else if (state === 'paused') resume();
      else if (state === 'settings') go('paused');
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
    },
    begin() { this.ready(); start(false); },
    get state() { return state; },
    setSeed() { if (state === 'paused') renderSeed(); },
    destroy() {
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      clearTimeout(hintTimer);
      clearTimeout(toastTimer);
      root.remove();
    },
  };
}
