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
 *     onStart: () => audio.unlock(),                 // user gesture: title -> playing
 *     onEscape: () => map.close(),                   // optional: return true to consume Esc (e.g. close an overlay) instead of pausing
 *     onPause: () => { paused = true; autosave.flush(); },
 *     onResume: () => { paused = false; },
 *     onSettingsChange: (s) => { settings = s; applyQuality(s); writeSave({ ...save, settings: s, savedAt: Date.now() }); },
 *   });
 *   // after the first frame renders:  shell.ready();
 *   // the sim should run only while shell.state === 'playing'.
 *
 * The shell never calls writeSave itself; persistence is the integrator's job. It only handles Esc/Enter/Space
 * (Enter/Space only on the title screen, never on a focused control) plus M (mute toggle) and never preventDefaults other keys.
 */
import { BOATS, boatEntry } from '../boat/catalog.ts';
import { credits, type Credit } from '../assets/catalog.ts';
import { NAME_MAX, validateName } from '../shared/names.ts';
import { BITE_ASSISTS } from '../fishing/bite.ts';
import { DPR_CAPS, QUALITIES, sanitizeSettings, type Settings } from '../settings.ts';
import type { CabinItems } from '../cabin/items.ts';
import { MENU_ICONS, type MenuIcon } from './shell-icons.ts';
import './shell.css';

export type ShellState = 'loading' | 'name' | 'title' | 'playing' | 'paused' | 'settings' | 'credits';

export interface ShellOptions {
  onStart(): void;
  onPause(): void;
  onResume(): void;
  onSettingsChange(settings: Settings): void;
  /** Checked first when playing; return true to consume Esc (no pause). */
  onEscape?(): boolean;
  /** The cabin's item registry: the pause menu is a plain list mirroring it (the 3D cabin is the pointer view of the same list). */
  items: CabinItems;
  initialSettings: Settings;
  /** Saved display name, or null to show the first-launch name dialog. */
  initialName: string | null;
  /** A validated, normalized name (first launch or settings). */
  onNameChange(name: string): void;
  /** The secret recovery code once registered, else null. Read each time settings open. */
  getRecovery(): string | null;
  /** Restore an identity from a typed recovery code (resolves with the server's name, or the reason it failed). */
  onRestore(code: string): Promise<{ ok: true; name: string } | { ok: false; error: string }>;
  hasSave: boolean;
}
export interface Shell {
  /** Hide the loading screen and show the title. */
  ready(): void;
  /** Dev: skip the name dialog and the title and start sailing (`?autostart`). */
  begin(): void;
  /** A plain click on the scene (not a camera drag): starts sailing from the title. */
  sceneClick(): void;
  readonly state: ShellState;
  /** True on the title and on screens opened from it (options, credits): the boat keeps floating, ambience keeps playing. */
  readonly atTitle: boolean;
  /** The pause menu is up (the cabin shows): paused, or settings / credits opened from it. */
  readonly inCabin: boolean;
  /** Dev (`?debug&cabin`): open the pause menu. */
  pause(): void;
  /** Back to sailing (from the pause menu). */
  resume(): void;
  /** Settings / credits from the pause menu (the cabin's radio and frame). */
  openSettings(): void;
  openCredits(): void;
  /** Top-centre banner, only while playing (dropped otherwise); replaces the current one. Kicker null = name only. */
  announce(kicker: string | null, name: string, sub?: string): void;
  /** The HUD's online dot. */
  setNetStatus(s: 'offline' | 'connecting' | 'online'): void;
  destroy(): void;
}

const HINT_TEXT =
  'W/S throttle · A/D steer · drag to look · scroll to zoom · F fish · L lamp · M mute · Tab map · Esc pause';
const HINT_MS = 8000;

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
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  let bannerTimer: ReturnType<typeof setTimeout> | undefined;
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
  const startBtn = button('Set sail', 'main', () => start(), 'sail');
  const optionsBtn = button('Options', 'quiet', () => openSettings('title'), 'settings');
  const creditsBtn = button('Credits', 'quiet', () => openCredits('title'), 'credits');
  titleRow.append(startBtn, optionsBtn, creditsBtn);
  title.appendChild(titleRow);

  // pause
  const pause = mkLayer('sh-pause', 'Paused');
  const pcol = el('div', 'sh-col');
  const toggleMute = (): void => {
    settings.muted = !settings.muted;
    renderMute();
    emit();
  };
  // Icon-only toggle in the bottom-left corner (title, playing, paused).
  const muteHud = button('', 'sh-mute', toggleMute, 'sound');
  // Online dot (quiet, top-right): the label is for screen readers and the tooltip.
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
  opts.items.onHover((id) => {
    for (const [k, b] of menuBtns) b.classList.toggle('hot', k === id);
  });
  pcol.append(el('h2', undefined, 'cabin'), menu);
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
  const nameField = el('div', 'sh-field');
  const settingsName = nameBox('sh-name');
  settingsName.value = playerName ?? '';
  const settingsNameErr = el('p', 'sh-err');
  settingsNameErr.id = 'sh-name-serr';
  settingsNameErr.setAttribute('role', 'alert');
  settingsName.setAttribute('aria-describedby', 'sh-name-serr');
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
  nameField.append(settingsNameLabel, settingsName);

  // Recovery code (secret, copyable) and restore-from-code.
  const acct = el('div', 'sh-acct');
  const recField = el('div', 'sh-field');
  const recLabel = el('span', 't', 'Recovery code');
  recLabel.id = 'sh-rec-label';
  const recCode = el('code', 'sh-code');
  recCode.id = 'sh-rec';
  recCode.setAttribute('aria-labelledby', 'sh-rec-label');
  let recShown = false;
  const recReveal = button('Reveal', 'quiet', () => {
    recShown = !recShown;
    renderAccount();
  });
  const recCopy = button('Copy', 'quiet', () => {
    const v = opts.getRecovery();
    if (!v) return;
    navigator.clipboard?.writeText(v).then(
      () => (recStatus.textContent = 'Copied.'),
      () => (recStatus.textContent = 'Could not copy; select the code and copy it by hand.'),
    );
  });
  recCopy.setAttribute('aria-label', 'Copy recovery code');
  recField.append(recLabel, recCode, recReveal, recCopy);
  const recStatus = el('p', 'sh-help');
  recStatus.setAttribute('role', 'status');
  const recWarn = el(
    'p',
    'sh-help',
    'Keep this code secret: anyone with it can take over your sailor. It restores your name on another browser.',
  );
  const restoreField = el('div', 'sh-field');
  const restoreIn = nameBox('sh-restore');
  restoreIn.maxLength = 40;
  restoreIn.placeholder = 'XXXXX-XXXXX-XXXXX-XXXXX';
  restoreIn.setAttribute('aria-describedby', 'sh-restore-msg');
  const restoreLabel = el('label', 't', 'Restore from code');
  restoreLabel.htmlFor = 'sh-restore';
  const restoreMsg = el('p', 'sh-help');
  restoreMsg.id = 'sh-restore-msg';
  restoreMsg.setAttribute('role', 'status');
  const doRestore = (): void => {
    if (!restoreIn.value.trim()) return;
    restoreBtn.disabled = true;
    restoreMsg.textContent = 'Restoring…';
    void opts.onRestore(restoreIn.value).then((r) => {
      restoreBtn.disabled = false;
      restoreMsg.textContent = r.ok ? `Welcome back, ${r.name}.` : r.error;
      if (!r.ok) return;
      restoreIn.value = '';
      settingsName.value = playerName = r.name;
      renderAccount();
    });
  };
  const restoreBtn = button('Restore', 'quiet', doRestore);
  restoreIn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    doRestore();
  });
  restoreField.append(restoreLabel, restoreIn, restoreBtn);
  acct.append(recField, recStatus, recWarn, restoreField, restoreMsg);
  function renderAccount(): void {
    const v = opts.getRecovery();
    if (!v) recShown = false;
    recCode.textContent = !v ? 'appears once you are online' : recShown ? v : '•••••-•••••-•••••-•••••';
    setLabel(recReveal, recShown ? 'Hide' : 'Reveal');
    recReveal.disabled = recCopy.disabled = !v;
    recReveal.setAttribute('aria-pressed', String(recShown));
    recStatus.textContent = '';
    recWarn.hidden = !v;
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
    festField,
    seg('bite', 'Fishing bites', BITE_ASSISTS, ['Quick', 'Relaxed', 'Caught for me'], settings.biteAssist, (v) => {
      settings.biteAssist = sanitizeSettings({ biteAssist: v }).biteAssist;
    }),
    nameField,
    settingsNameErr,
    acct,
  );
  const backBtn = button('Back', 'quiet', () => closeSettings(), 'back');
  scol.appendChild(backBtn);
  panel.appendChild(scol);

  // settings is opened from the title ('Options') or pause ('Settings'); Esc / Back returns there
  let settingsFrom: 'title' | 'paused' = 'paused';
  function openSettings(from: 'title' | 'paused'): void {
    if (state !== from) return;
    settingsFrom = from;
    renderAccount();
    go('settings');
  }
  function closeSettings(): void {
    if (state !== 'settings') return;
    recShown = false;
    settingsName.value = playerName ?? '';
    settingsNameErr.textContent = '';
    settingsName.removeAttribute('aria-invalid');
    go(settingsFrom, settingsFrom === 'title' ? optionsBtn : menuBtns.get('settings'));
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
    go(creditsFrom, creditsFrom === 'title' ? creditsBtn : menuBtns.get('credits'));
  }

  // hints + banner
  const hints = el('p', 'sh-hints', HINT_TEXT);
  hints.setAttribute('aria-hidden', 'true');
  const banner = el('div', 'sh-banner');
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  const bKicker = el('p', 'sh-banner-kicker'),
    bName = el('p', 'sh-banner-name'),
    bSub = el('p', 'sh-banner-sub');
  banner.append(bKicker, bName, bSub);
  root.append(hints, banner, muteHud, netDot);
  document.body.appendChild(root);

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
  function renderTitle(): void {
    note.textContent = hasSave ? 'Pick up where you left off.' : 'An endless sea. No destination.';
    setLabel(startBtn, hasSave ? 'Keep sailing' : 'Set sail');
  }
  function renderBoat(): void {
    boatName.textContent = boatEntry(settings.boat).name;
    boatField.querySelectorAll('input').forEach((i) => {
      i.checked = i.value === settings.boat;
    });
  }
  function renderMute(): void {
    setIcon(muteHud, settings.muted ? 'muted' : 'sound');
    muteHud.setAttribute('aria-label', settings.muted ? 'Unmute' : 'Mute');
    muteHud.setAttribute('aria-pressed', String(settings.muted));
  }

  const inCabin = (): boolean =>
    state === 'paused' ||
    (state === 'settings' && settingsFrom === 'paused') ||
    (state === 'credits' && creditsFrom === 'paused');
  function go(next: ShellState, focusOverride?: HTMLElement): void {
    state = next;
    root.classList.toggle('sh-indoors', inCabin());
    if (next !== 'playing') hideBanner();
    muteHud.classList.toggle('on', next === 'playing' || next === 'title' || next === 'paused');
    loading.classList.toggle('on', next === 'loading');
    nameLayer.classList.toggle('on', next === 'name');
    title.classList.toggle('on', next === 'title');
    pause.classList.toggle('on', next === 'paused');
    panel.classList.toggle('on', next === 'settings');
    creditsLayer.classList.toggle('on', next === 'credits');
    const focus =
      next === 'name'
        ? nameInput
        : next === 'title'
          ? startBtn
          : next === 'paused'
            ? (menuBtns.get('porthole') ?? null)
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
  function start(): void {
    if (state !== 'title') return;
    opts.onStart();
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
      start();
    }
  };
  const onVis = (): void => {
    if (document.visibilityState === 'hidden') doPause();
  };
  addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVis);
  renderTitle();
  renderBoat();
  renderMute();

  return {
    ready() {
      if (state !== 'loading') return;
      renderTitle();
      go(playerName === null && !new URLSearchParams(location.search).has('autostart') ? 'name' : 'title');
      if (new URLSearchParams(location.search).has('credits')) openCredits('title'); // dev: open on load
    },
    begin() {
      this.ready();
      start();
    },
    sceneClick() {
      start();
    },
    get state() {
      return state;
    },
    get inCabin() {
      return (
        state === 'paused' ||
        (state === 'settings' && settingsFrom === 'paused') ||
        (state === 'credits' && creditsFrom === 'paused')
      );
    },
    pause: doPause,
    resume,
    openSettings: () => openSettings('paused'),
    openCredits: () => openCredits('paused'),
    get atTitle() {
      return (
        state === 'name' ||
        state === 'title' ||
        (state === 'settings' && settingsFrom === 'title') ||
        (state === 'credits' && creditsFrom === 'title')
      );
    },
    announce,
    setNetStatus,
    destroy() {
      removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVis);
      clearTimeout(hintTimer);
      clearTimeout(bannerTimer);
      root.remove();
    },
  };
}
