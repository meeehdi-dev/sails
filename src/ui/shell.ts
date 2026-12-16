/**
 * Game shell: loading, the cabin (title and pause menu in one), the boat picker, settings and credits overlays plus fading control hints. DOM built from TS.
 *
 * Integration contract (main.ts):
 *
 *   const save = loadSave();
 *   let settings = save.settings;
 *   const shell = createShell({
 *     initialSettings: settings,
 *     hasSave: save.world !== null,
 *     onStart: () => audio.unlock(),                 // user gesture: title -> playing
 *     onEscape: () => map.close(),                   // optional: return true to consume Esc (e.g. close an overlay) instead of pausing
 *     onPause: () => { paused = true; autosave.flush(); },
 *     onResume: () => { paused = false; },
 *     onSettingsChange: (s) => { settings = s; applyQuality(s); writeSave({ ...save, settings: s, savedAt: Date.now() }); },
 *   });
 *   // after the first frame renders:  shell.ready();
 *   // the sim should run only while shell.state === 'playing'.
 *
 * The shell never calls writeSave itself; persistence is the integrator's job. It handles Esc, Enter/Space (the title only, and only when
 * nothing has focus), the boat picker's arrows and Enter, plus M (mute toggle), and never preventDefaults other keys.
 */
import { BOATS } from '../boat/catalog.ts';
import { credits, type Credit } from '../assets/catalog.ts';
import { NAME_MAX, validateName } from '../shared/names.ts';
import { DPR_CAPS, QUALITIES, sanitizeSettings, type Settings } from '../settings.ts';
import type { CabinItems } from '../cabin/items.ts';
import { MENU_ICONS, type MenuIcon } from './shell-icons.ts';
import './shell.css';

export type ShellState = 'loading' | 'name' | 'title' | 'playing' | 'paused' | 'settings' | 'credits' | 'boats';

export interface ShellOptions {
  onStart(): void;
  onPause(): void;
  onResume(): void;
  onSettingsChange(settings: Settings): void;
  /** Checked first when playing; return true to consume Esc (no pause). */
  onEscape?(): boolean;
  /** True while an overlay (the map) is open over the cabin: Enter/Space must not start the game. */
  isOverlayOpen?(): boolean;
  /** The cabin's item registry: the title and pause menus are one plain list mirroring it (the 3D cabin is the pointer view of the same list). */
  items: CabinItems;
  initialSettings: Settings;
  /** Saved display name, or null to show the first-launch name dialog. */
  initialName: string | null;
  /** A validated, normalized name (first launch or settings). */
  onNameChange(name: string): void;
  /** The copyable sailor code (holds the secret token), or null until registered. Read each time settings open. */
  getProfileCode(): string | null;
  /** Switch this browser to the sailor in a pasted code: resolves to an error message, or null (the page then reloads). */
  onProfileCode(code: string): Promise<string | null>;
  hasSave: boolean;
  /** The boat picker moved to boat `i` of the catalog, or closed (null): the cabin shows the toys. */
  onBoatView(i: number | null): void;
}
export interface Shell {
  /** Hide the loading screen and show the title. */
  ready(): void;
  /** Dev: skip the name dialog and the title and start sailing (`?autostart`). */
  begin(): void;
  readonly state: ShellState;
  /** True on the title and on screens opened from it (settings, credits, boats): the boat keeps floating, ambience keeps playing. */
  readonly atTitle: boolean;
  /** The cabin shows: the title (and the name dialog over it), the pause menu, and the screens opened from them. */
  readonly inCabin: boolean;
  /** Dev (`?debug&cabin`): open the pause menu. */
  pause(): void;
  /** Back to sailing (from the pause menu). */
  resume(): void;
  /** Out of the cabin to the boat: `start()` from the title, `resume()` from the pause menu. */
  leaveCabin(): void;
  /** Settings / credits / the boat picker from the cabin (the radio, the frame, the toy boat). */
  openSettings(): void;
  openCredits(): void;
  openBoats(): void;
  /** A toy was clicked in the picker: the one in the middle is chosen, any other comes to the middle. */
  pickBoat(i: number): void;
  /** Top-centre banner, only while playing (dropped otherwise); stacks below the ones already showing, identical repeats are dropped. Kicker null = name only. */
  announce(kicker: string | null, name: string, sub?: string): void;
  /** Which device was used last: the control hints (and the E key cap) switch between keyboard and controller glyphs. */
  setDevice(d: 'keyboard' | 'pad'): void;
  /** The HUD's online dot. */
  setNetStatus(s: 'offline' | 'connecting' | 'online'): void;
  destroy(): void;
}

type Hint = readonly [glyph: string, label: string];
const HINTS: Record<'keyboard' | 'pad', readonly Hint[]> = {
  keyboard: [
    ['W S', 'throttle'],
    ['A D', 'steer'],
    ['drag', 'look'],
    ['scroll', 'zoom'],
    ['Space', 'anchor'],
    ['L', 'lamp'],
    ['M', 'mute'],
    ['Tab', 'map'],
    ['Esc', 'pause'],
  ],
  pad: [
    ['L stick', 'sail'],
    ['R stick', 'look'],
    ['A', 'use'],
    ['X', 'lamp'],
    ['LB', 'anchor'],
    ['Y', 'map'],
    ['Start', 'pause'],
  ],
};
const PICK_HINT = {
  keyboard: '← → to look · Enter to choose · Esc to go back',
  pad: 'LB RB to look · A to choose · B to go back',
};

const KIND_TITLES: readonly [Credit['kind'], string][] = [
  ['music', 'Music'],
  ['model', 'Models'],
  ['sound', 'Sounds'],
  ['font', 'Fonts'],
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

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const SVG_NS = 'http://www.w3.org/2000/svg';
function button(label: string, cls: string, onClick: () => void, icon?: MenuIcon): HTMLButtonElement {
  const b = el('button', `sh-btn ${cls}`);
  b.type = 'button';
  if (icon) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'sh-ico');
    svg.setAttribute('aria-hidden', 'true');
    svg.appendChild(document.createElementNS(SVG_NS, 'path'));
    b.appendChild(svg);
    setIcon(b, icon);
  }
  b.appendChild(el('span', undefined, label));
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}
function nameBox(id: string): HTMLInputElement {
  const i = el('input', 'sh-text');
  i.type = 'text';
  i.id = id;
  i.maxLength = NAME_MAX * 2; // lets a too-long name be reported instead of silently cut
  i.autocomplete = 'off';
  i.spellcheck = false;
  return i;
}
function setIcon(b: HTMLButtonElement, icon: MenuIcon): void {
  b.querySelector('path')?.setAttribute('d', MENU_ICONS[icon]);
}
/** Button text lives in a span so the icon survives relabeling. */
function setLabel(b: HTMLButtonElement, text: string): void {
  b.querySelector('span')!.textContent = text;
}

export function createShell(opts: ShellOptions): Shell {
  let settings = sanitizeSettings(opts.initialSettings);
  let state: ShellState = 'loading';
  let ready = false; // false until the title shows: the porthole keeps the cabin's own label
  let hasSave = opts.hasSave;
  let playerName = opts.initialName;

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

  // first-launch name dialog (shown once, until a valid name is saved)
  const nameLayer = mkLayer('sh-pause sh-namedlg', 'Choose a name');
  nameLayer.setAttribute('aria-modal', 'true');
  const nameForm = el('form', 'sh-col');
  nameForm.noValidate = true;
  nameForm.appendChild(el('h2', undefined, 'ahoy'));
  nameForm.appendChild(el('p', 'sh-help', 'What should other sailors call you?'));
  const nameInput = nameBox('sh-name-in');
  const nameErr = el('p', 'sh-err');
  nameErr.id = 'sh-name-err';
  nameErr.setAttribute('role', 'alert');
  nameInput.setAttribute('aria-describedby', 'sh-name-err');
  const nameLabel = el('label', 'sh-name-label', 'Your name');
  nameLabel.htmlFor = 'sh-name-in';
  const nameOk = button('Continue', 'main', () => nameForm.requestSubmit(), 'sail');
  nameForm.append(nameLabel, nameInput, nameErr, nameOk);
  nameForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = validateName(nameInput.value);
    nameErr.textContent = v.ok ? '' : v.reason;
    nameInput.setAttribute('aria-invalid', String(!v.ok));
    if (!v.ok) return nameInput.focus();
    playerName = v.name;
    opts.onNameChange(v.name);
    settingsName.value = v.name;
    go('title');
  });
  nameLayer.appendChild(nameForm);

  // the cabin menu: the title and the pause menu are the same list, with a wordmark on top at the title
  const pause = mkLayer('sh-pause', 'Sails');
  const pcol = el('div', 'sh-col');
  const toggleMute = (): void => {
    settings.muted = !settings.muted;
    renderMute();
    emit();
  };
  // Icon-only toggle in the bottom-left corner (title, playing, paused).
  const muteHud = button('', 'sh-mute', toggleMute, 'sound');
  // Online dot (quiet, top-right): the label is for screen readers and the tooltip.
  // Touch-only pause button (CSS hides it for fine pointers): there is no Esc key on a phone.
  const pauseHud = button('', 'sh-pausebtn', () => doPause(), 'pause');
  pauseHud.setAttribute('aria-label', 'Pause');
  const netDot = el('span', 'sh-net');
  netDot.setAttribute('role', 'img'); // no tooltip: the dot ignores the pointer so it never blocks the scene
  const setNetStatus = (s: 'offline' | 'connecting' | 'online'): void => {
    netDot.dataset.s = s;
    netDot.setAttribute('aria-label', s);
  };
  setNetStatus('offline');
  // The cabin menu as a list: one button per registry item, in registry order (keyboard and screen readers use this).
  pause.classList.add('sh-cabin');
  const menu = el('ul', 'sh-menu');
  menu.setAttribute('aria-label', 'Cabin');
  const menuBtns = new Map<string, HTMLButtonElement>();
  const hover = (id: string | null) => (): void => opts.items.hover(id);
  function renderMenu(): void {
    menu.textContent = '';
    menuBtns.clear();
    for (const it of opts.items.list()) {
      const b = button(
        it.soon ? `${it.label} (soon)` : it.label,
        it.id === 'porthole' ? 'main' : '',
        () => opts.items.open(it.id),
        it.icon,
      );
      if (it.soon) b.setAttribute('aria-disabled', 'true');
      const sync = (): void => {
        if (it.pressed) b.setAttribute('aria-pressed', String(it.pressed()));
      };
      sync();
      for (const ev of ['click', 'focus', 'mouseenter']) b.addEventListener(ev, sync);
      b.addEventListener('mouseenter', hover(it.id));
      b.addEventListener('focus', hover(it.id));
      b.addEventListener('mouseleave', hover(null));
      b.addEventListener('blur', hover(null));
      menuBtns.set(it.id, b);
      const li = el('li');
      li.appendChild(b);
      menu.appendChild(li);
    }
  }
  renderMenu();
  opts.items.onChange(renderMenu);
  opts.items.onChange(() => renderTitle()); // the cabin registers its items after the shell: the porthole label is ours
  opts.items.onHover((id) => {
    for (const [k, b] of menuBtns) b.classList.toggle('hot', k === id);
  });
  const wordmark = el('h1', 'sh-name', 'sails');
  const horizon = el('div', 'sh-horizon');
  const note = el('p', 'sh-note');
  const cabinHead = el('h2', undefined, 'cabin');
  pcol.append(wordmark, horizon, note, cabinHead, menu);
  pause.appendChild(pcol);

  // settings
  const panel = mkLayer('sh-pause', 'Settings');
  const scol = el('div', 'sh-col');
  scol.appendChild(el('h2', undefined, 'settings'));
  const emit = (): void => opts.onSettingsChange(sanitizeSettings(settings));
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
  const nameField = el('div', 'sh-field');
  const settingsName = nameBox('sh-name');
  settingsName.value = playerName ?? '';
  const settingsNameErr = el('p', 'sh-err');
  settingsNameErr.id = 'sh-name-serr';
  settingsNameErr.setAttribute('role', 'alert');
  settingsName.setAttribute('aria-describedby', 'sh-name-help sh-name-serr');
  const settingsNameLabel = el('label', 't', 'Name');
  settingsNameLabel.htmlFor = 'sh-name';
  // Commits on change (Enter or blur); an invalid name stays in the box with the reason shown, and is reverted when settings close.
  settingsName.addEventListener('change', () => {
    const v = validateName(settingsName.value);
    settingsNameErr.textContent = v.ok ? '' : v.reason;
    settingsName.setAttribute('aria-invalid', String(!v.ok));
    if (!v.ok) return;
    settingsName.value = playerName = v.name;
    opts.onNameChange(v.name);
  });
  const nameHelp = el('p', 'sh-help', 'Just a label; other sailors may share it.');
  nameHelp.id = 'sh-name-help';
  nameField.append(settingsNameLabel, settingsName);

  // Sailor code: a secret (it holds the token), copyable, and a paste box to switch this browser to another sailor.
  const codeField = el('div', 'sh-field');
  const codeLabel = el('span', 't', 'Sailor code');
  codeLabel.id = 'sh-code-label';
  const codeEl = el('code', 'sh-code');
  codeEl.setAttribute('aria-labelledby', 'sh-code-label');
  let codeShown = false;
  const codeStatus = el('p', 'sh-help');
  codeStatus.setAttribute('role', 'status');
  const codeReveal = button('Reveal', 'quiet', () => {
    codeShown = !codeShown;
    renderCode();
  });
  const codeCopy = button('Copy', 'quiet', () => {
    const v = opts.getProfileCode();
    if (!v) return;
    navigator.clipboard?.writeText(v).then(
      () => (codeStatus.textContent = 'Copied.'),
      () => {
        codeShown = true;
        renderCode();
        codeStatus.textContent = 'Could not copy; select the code and copy it by hand.';
      },
    );
    if (!navigator.clipboard) {
      codeShown = true;
      renderCode();
      codeStatus.textContent = 'Select the code and copy it by hand.';
    }
  });
  codeCopy.setAttribute('aria-label', 'Copy sailor code');
  codeField.append(codeLabel, codeEl, codeReveal, codeCopy);
  const codeWarn = el(
    'p',
    'sh-help',
    'Treat this like a password: anyone with it can sail as you. Paste it in another browser to bring your sailor along.',
  );
  const useField = el('div', 'sh-field');
  const useIn = nameBox('sh-usecode');
  useIn.maxLength = 1000; // a code is ~150 chars
  useIn.placeholder = 'S1-…';
  useIn.setAttribute('aria-describedby', 'sh-usecode-msg');
  const useLabel = el('label', 't', 'Use a code');
  useLabel.htmlFor = 'sh-usecode';
  const useMsg = el('p', 'sh-help', 'Using a code replaces the sailor in this browser, and reloads the page.');
  useMsg.id = 'sh-usecode-msg';
  useMsg.setAttribute('role', 'status');
  const doUse = (): void => {
    if (useBtn.disabled || !useIn.value.trim()) return;
    useBtn.disabled = true;
    useMsg.textContent = 'Checking…';
    void opts.onProfileCode(useIn.value).then((err) => {
      useBtn.disabled = false;
      if (err) useMsg.textContent = err;
    });
  };
  const useBtn = button('Use this code', 'quiet', doUse);
  useIn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    doUse();
  });
  useField.append(useLabel, useIn, useBtn);
  function renderCode(): void {
    const v = opts.getProfileCode();
    if (!v) codeShown = false;
    codeEl.textContent = !v ? 'appears once you are online' : codeShown ? v : '••••••••••••••••';
    setLabel(codeReveal, codeShown ? 'Hide' : 'Reveal');
    codeReveal.disabled = codeCopy.disabled = !v;
    codeReveal.setAttribute('aria-pressed', String(codeShown));
    codeStatus.textContent = '';
    codeWarn.hidden = !v;
  }

  const hintsField = el('div', 'sh-field');
  const hintsLabel = el('label', 't', 'Control hints');
  hintsLabel.htmlFor = 'sh-hints';
  const hintsBox = el('input');
  hintsBox.type = 'checkbox';
  hintsBox.id = 'sh-hints';
  hintsBox.checked = settings.showHints;
  hintsBox.addEventListener('change', () => {
    settings.showHints = hintsBox.checked;
    hints.classList.toggle('on', state === 'playing' && settings.showHints);
    emit();
  });
  hintsField.append(hintsLabel, hintsBox);

  const festField = el('div', 'sh-field');
  const festLabel = el('label', 't', 'Festival reminder');
  festLabel.htmlFor = 'sh-fest';
  const festBox = el('input');
  festBox.type = 'checkbox';
  festBox.id = 'sh-fest';
  festBox.checked = settings.festivalReminder;
  festBox.addEventListener('change', () => {
    settings.festivalReminder = festBox.checked;
    emit();
  });
  festField.append(festLabel, festBox);

  scol.append(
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
    festField,
    nameField,
    nameHelp,
    settingsNameErr,
    codeField,
    codeStatus,
    codeWarn,
    useField,
    useMsg,
  );
  const backBtn = button('Back', 'quiet', () => closeSettings(), 'back');
  scol.appendChild(backBtn);
  panel.appendChild(scol);

  // The boat picker: ‹ name › under the cabin's toy line-up; the cabin camera does the showing, this is the keyboard / screen reader path.
  const picker = mkLayer('sh-boats', 'Choose your boat');
  const pbox = el('div', 'sh-pick');
  const pName = el('p', 'sh-pick-name');
  pName.setAttribute('aria-live', 'polite');
  const pPrev = button('‹', 'sh-arrow', () => step(-1));
  const pNext = button('›', 'sh-arrow', () => step(1));
  pPrev.setAttribute('aria-label', 'Previous boat');
  pNext.setAttribute('aria-label', 'Next boat');
  const pHint = el('p', 'sh-help', PICK_HINT.keyboard);
  const pChoose = button('Choose this boat', 'main', () => chooseBoat(), 'sail');
  const pBack = button('Back', 'quiet', () => closeBoats(), 'back');
  const pRow = el('div', 'sh-pick-row');
  pRow.append(pPrev, pName, pNext);
  const pActs = el('div', 'sh-row');
  pActs.append(pChoose, pBack);
  pbox.append(pRow, pActs, pHint);
  picker.setAttribute('aria-modal', 'true');
  picker.appendChild(pbox);
  let boatsFrom: 'title' | 'paused' = 'title',
    pickIdx = 0;
  function renderPick(): void {
    const b = BOATS[pickIdx]!;
    pName.textContent = `${b.name} · ${pickIdx + 1} of ${BOATS.length}${b.id === settings.boat ? ' · yours now' : ''}`;
  }
  function step(d: number): void {
    if (state !== 'boats') return;
    pickIdx = (pickIdx + d + BOATS.length) % BOATS.length;
    renderPick();
    opts.onBoatView(pickIdx);
  }
  function openBoats(from: 'title' | 'paused'): void {
    if (state !== from) return;
    boatsFrom = from;
    pickIdx = Math.max(
      0,
      BOATS.findIndex((b) => b.id === settings.boat),
    );
    renderPick();
    go('boats');
    opts.onBoatView(pickIdx);
  }
  function closeBoats(): void {
    if (state !== 'boats') return;
    opts.onBoatView(null);
    go(boatsFrom, menuBtns.get('boat'));
  }
  function chooseBoat(): void {
    if (state !== 'boats') return;
    settings.boat = BOATS[pickIdx]!.id;
    emit();
    closeBoats();
  }

  // settings is opened from the cabin list's radio at the title or in pause; Esc / Back returns there
  let settingsFrom: 'title' | 'paused' = 'paused';
  function openSettings(from: 'title' | 'paused'): void {
    if (state !== from) return;
    settingsFrom = from;
    renderCode();
    useMsg.textContent = 'Using a code replaces the sailor in this browser, and reloads the page.';
    go('settings');
  }
  function closeSettings(): void {
    if (state !== 'settings') return;
    codeShown = false;
    renderCode();
    useIn.value = '';
    settingsName.value = playerName ?? '';
    settingsNameErr.textContent = '';
    settingsName.removeAttribute('aria-invalid');
    go(settingsFrom, menuBtns.get('settings'));
  }

  // credits (opened from title or pause; Esc / Back returns there)
  let creditsFrom: 'title' | 'paused' = 'title';
  const creditsLayer = mkLayer('sh-credits', 'Credits');
  const creditsBack = button('Back', 'quiet', () => closeCredits(), 'back');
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
    go(creditsFrom, menuBtns.get('credits'));
  }

  // hints + banner
  const hints = el('p', 'sh-hints');
  hints.setAttribute('aria-hidden', 'true');
  function setDevice(d: 'keyboard' | 'pad'): void {
    document.body.dataset['device'] = d;
    hints.textContent = '';
    for (const [g, l] of HINTS[d]) hints.append(el('kbd', undefined, g), `${l} `);
    pHint.textContent = PICK_HINT[d];
  }
  setDevice('keyboard');
  const banner = el('div', 'sh-banner');
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite'); // each item added is read once
  banner.setAttribute('aria-atomic', 'false'); // only the new item, not the whole stack
  root.append(hints, banner, muteHud, pauseHud, netDot);
  document.body.appendChild(root);

  // Announcements stack top-centre: new ones join below, each leaves after its own time and the rest slide up.
  // Long enough to read at a sailing pace without speeding time up.
  const MAX_BANNERS = 3,
    KICKER_MS = 9000,
    PLAIN_MS = 6000,
    LEAVE_MS = 900;
  const items: { node: HTMLElement; inner: HTMLElement; key: string; timer: ReturnType<typeof setTimeout> }[] = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function leave(it: (typeof items)[number]): void {
    const i = items.indexOf(it);
    if (i < 0) return;
    items.splice(i, 1);
    clearTimeout(it.timer);
    it.node.classList.remove('on');
    setTimeout(() => it.node.remove(), reduced.matches ? 20 : LEAVE_MS);
  }
  function hideBanner(): void {
    while (items.length) leave(items[0]!);
  }
  function announce(kicker: string | null, name: string, sub?: string): void {
    if (state !== 'playing') return;
    const key = `${kicker ?? ''}|${name}|${sub ?? ''}`;
    const same = items.find((it) => it.key === key);
    if (same) {
      // already on screen: keep it up for a fresh full time instead of stacking a copy
      clearTimeout(same.timer);
      same.timer = setTimeout(() => leave(same), kicker ? KICKER_MS : PLAIN_MS);
      return;
    }
    const node = el('div', 'sh-ann');
    const inner = el('div', 'sh-ann-in');
    const card = el('div', 'sh-ann-card'); // the backdrop: keeps the light text readable over a bright day sky
    if (kicker) card.append(el('p', 'sh-banner-kicker', kicker));
    card.append(el('p', 'sh-banner-name', name));
    if (sub) card.append(el('p', 'sh-banner-sub', sub));
    inner.append(card);
    node.append(inner);
    banner.append(node);
    const it = { node, inner, key, timer: setTimeout(() => leave(it), kicker ? KICKER_MS : PLAIN_MS) };
    items.push(it);
    while (items.length > MAX_BANNERS) leave(items[0]!); // the oldest leaves first
    // Cards that would overflow the banner's max-height get clipped mid-card, so the oldest also leave until the rest fit.
    const room = parseFloat(getComputedStyle(banner).maxHeight);
    let used = items.reduce((h, x) => h + x.inner.scrollHeight, 0);
    while (items.length > 1 && used > room) {
      used -= items[0]!.inner.scrollHeight;
      leave(items[0]!);
    }
    node.getBoundingClientRect(); // commit the collapsed state so the entrance transitions
    node.classList.add('on');
  }
  /** The porthole row reads "Set sail" / "Keep sailing" at the title and "Resume" in the pause menu. */
  function renderTitle(): void {
    if (!ready) return;
    note.textContent = hasSave ? 'Pick up where you left off.' : 'An endless sea. No destination.';
    opts.items.relabel('porthole', !titled() ? 'Resume' : hasSave ? 'Keep sailing' : 'Set sail');
  }
  function renderMute(): void {
    setIcon(muteHud, settings.muted ? 'muted' : 'sound');
    muteHud.setAttribute('aria-label', settings.muted ? 'Unmute' : 'Mute');
    muteHud.setAttribute('aria-pressed', String(settings.muted));
  }

  // The cabin is on screen in every state but loading and playing.
  const indoors = (): boolean => state !== 'loading' && state !== 'playing';
  const titled = (): boolean =>
    state === 'name' ||
    state === 'title' ||
    (state === 'settings' && settingsFrom === 'title') ||
    (state === 'credits' && creditsFrom === 'title') ||
    (state === 'boats' && boatsFrom === 'title');
  function go(next: ShellState, focusOverride?: HTMLElement): void {
    state = next;
    root.classList.toggle('sh-indoors', indoors());
    // the wordmark header shows while the game has not started; `titled` follows the state just set
    const atT = titled();
    pause.classList.toggle('sh-titled', atT);
    pause.setAttribute('aria-label', atT ? 'Sails' : 'Paused');
    renderTitle();
    if (next !== 'playing') hideBanner();
    pauseHud.classList.toggle('on', next === 'playing');
    muteHud.classList.toggle('on', next === 'playing' || next === 'title' || next === 'paused');
    hints.classList.toggle('on', next === 'playing' && settings.showHints);
    loading.classList.toggle('on', next === 'loading');
    nameLayer.classList.toggle('on', next === 'name');
    pause.classList.toggle('on', next === 'paused' || next === 'title');
    picker.classList.toggle('on', next === 'boats');
    panel.classList.toggle('on', next === 'settings');
    creditsLayer.classList.toggle('on', next === 'credits');
    const focus =
      next === 'name'
        ? nameInput
        : next === 'title' || next === 'paused'
          ? (menuBtns.get('porthole') ?? null)
          : next === 'settings'
            ? backBtn
            : next === 'credits'
              ? creditsScroll
              : next === 'boats'
                ? pChoose
                : null;
    // Wait a frame: hidden layers become focusable only once visible.
    if (focusOverride ?? focus) requestAnimationFrame(() => (focusOverride ?? focus)!.focus({ preventScroll: true }));
    else (document.activeElement as HTMLElement | null)?.blur();
  }
  function start(): void {
    if (state !== 'title') return;
    opts.onStart();
    hasSave = true;
    go('playing');
  }
  function doPause(): void {
    if (state !== 'playing') return;
    opts.onPause();
    go('paused');
  }
  function resume(): void {
    if (state !== 'paused' && !(state === 'settings' && settingsFrom === 'paused')) return;
    go('playing');
    opts.onResume();
  }
  const leaveCabin = (): void => (state === 'title' ? start() : resume());

  const onKey = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
    if (
      !typing &&
      state !== 'name' &&
      e.key.toLowerCase() === 'm' &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      state !== 'loading'
    ) {
      toggleMute();
      return;
    }
    if (e.code === 'Escape') {
      if (state === 'playing') {
        if (!opts.onEscape?.()) doPause();
      } else if (state === 'paused' || state === 'title') {
        if (!opts.onEscape?.() && state === 'paused') resume(); // an overlay over the cabin (the map) takes Esc first
      } else if (state === 'settings') closeSettings();
      else if (state === 'credits') closeCredits();
      else if (state === 'boats') closeBoats();
      else return;
      e.preventDefault();
    } else if (state === 'boats' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      e.preventDefault();
      step(e.code === 'ArrowLeft' ? -1 : 1);
    } else if (state === 'boats' && e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault(); // a focused button (arrows, choose, back) handles its own Enter
      chooseBoat();
    } else if ((e.code === 'Enter' || e.code === 'Space') && state === 'title') {
      // Only when nothing has focus (a click on the scene): a focused control handles its own Enter/Space, and an open book keeps its keys.
      const t = e.target;
      if (opts.isOverlayOpen?.()) return;
      if (t !== document.body && !(t instanceof HTMLCanvasElement)) return;
      e.preventDefault();
      start();
    }
  };
  const onVis = (): void => {
    if (document.visibilityState === 'hidden') doPause();
  };
  addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVis);
  renderTitle();
  renderMute();

  return {
    ready() {
      if (state !== 'loading') return;
      ready = true;
      go(
        playerName === null &&
          !new URLSearchParams(location.search).has('autostart') &&
          !new URLSearchParams(location.search).has('boats')
          ? 'name'
          : 'title',
      );
      if (new URLSearchParams(location.search).has('credits')) openCredits('title'); // dev: open on load
    },
    begin() {
      this.ready();
      start();
    },
    get state() {
      return state;
    },
    get inCabin() {
      return indoors();
    },
    pause: doPause,
    resume,
    leaveCabin,
    openSettings: () => openSettings(state === 'title' ? 'title' : 'paused'),
    openCredits: () => openCredits(state === 'title' ? 'title' : 'paused'),
    openBoats: () => openBoats(state === 'title' ? 'title' : 'paused'),
    pickBoat(i) {
      if (state !== 'boats' || i < 0 || i >= BOATS.length) return;
      if (i === pickIdx) chooseBoat();
      else step(i - pickIdx);
    },
    get atTitle() {
      return state === 'loading' ? false : titled();
    },
    announce,
    setDevice,
    setNetStatus,
    destroy() {
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      hideBanner();
      root.remove();
    },
  };
}
