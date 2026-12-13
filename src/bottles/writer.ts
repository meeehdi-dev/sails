/**
 * "Write a bottle": pick 1-3 preset phrases (three native selects, so keyboard and screen readers just work), see the letter as the finder will,
 * throw it. Only phrase ids ever leave the device. Opened from the letters drawer; while open it owns Esc and Tab (capture phase).
 */
import { MAX_PHRASES, PHRASES, phraseText } from '../shared/phrases.ts';
import { el } from '../ui/shell.ts';
import { createModal } from './modal.ts';

export interface WriterOptions {
  /** The sender's name for the signature, or null before one is chosen. */
  getName(): string | null;
  /** Throws left today by the local count (0 disables the throw button). */
  left(): number;
  /** The server's count of throws left and a "your bottles were found N times" line, or null. Never throws. */
  mine(): Promise<{ left: number; note: string | null } | null>;
  /** True while a letter is open over the writer (it owns the keys then). */
  letterOpen?(this: void): boolean;
  /** The player chose to throw. Returns a message to show instead of closing (refused: land, cap), or null once thrown. */
  throwIt(phrases: readonly string[]): string | null;
  onChange?(this: void, open: boolean): void;
}
export interface Writer {
  readonly isOpen: boolean;
  open(): void;
  close(this: void): boolean;
  destroy(this: void): void;
}

export function createWriter(o: WriterOptions): Writer {
  let serverLeft = Infinity;
  const left = (): number => Math.min(o.left(), serverLeft);
  const sheet = el('div', 'lt-sheet lt-writer');
  sheet.setAttribute('aria-labelledby', 'lt-writer-title');
  const title = el('h2', 'lt-title', 'Write a bottle');
  title.id = 'lt-writer-title';
  // one select per line: the first is required, the others optional; a phrase chosen in one is disabled in the others
  const selects: HTMLSelectElement[] = [];
  const pick = el('div', 'lt-pick');
  for (let i = 0; i < MAX_PHRASES; i++) {
    const id = `lt-line-${i}`;
    const label = el('label', 'lt-sub', i === 0 ? 'First line' : `Line ${i + 1} (optional)`);
    label.htmlFor = id;
    const sel = el('select', 'lt-select');
    sel.id = id;
    sel.add(new Option(i === 0 ? 'Choose a line' : '\u2014 none \u2014', ''));
    for (const p of PHRASES) sel.add(new Option(p.text, p.id));
    sel.addEventListener('change', paint);
    selects.push(sel);
    pick.append(label, sel);
  }
  const preview = el('div', 'lt-preview');
  preview.setAttribute('aria-live', 'polite');
  const note = el('p', 'lt-note');
  note.setAttribute('role', 'status');
  const actions = el('div', 'lt-actions');
  const cancel = el('button', 'lt-btn', 'Cancel');
  const send = el('button', 'lt-btn main', 'Throw it into the sea');
  cancel.type = send.type = 'button';
  cancel.addEventListener('click', () => modal.close());
  send.addEventListener('click', () => {
    const refused = o.throwIt(chosen());
    if (refused === null) modal.close();
    else note.textContent = refused;
  });
  actions.append(cancel, send);
  sheet.append(title, pick, preview, note, actions);
  const modal = createModal(sheet, {
    focusable: 'select:not(:disabled), button:not(:disabled)',
    ...(o.letterOpen && { skip: o.letterOpen }),
    ...(o.onChange && { onChange: o.onChange }),
  });

  /** Chosen phrase ids in line order, gaps skipped (a later line fills in if an earlier one is left empty). */
  const chosen = (): string[] => selects.map((s) => s.value).filter((v) => v !== '');

  function paint(): void {
    const taken = new Set(chosen());
    for (const s of selects)
      for (const opt of s.options) opt.disabled = opt.value !== '' && opt.value !== s.value && taken.has(opt.value);
    const ids = chosen();
    preview.replaceChildren();
    if (ids.length === 0) preview.appendChild(el('p', 'lt-empty', 'Your letter will appear here.'));
    for (const id of ids) preview.appendChild(el('p', undefined, phraseText(id) ?? ''));
    const name = o.getName();
    if (ids.length > 0 && name) preview.appendChild(el('p', 'lt-sign', `from ${name}`));
    send.disabled = ids.length === 0 || left() <= 0;
  }
  const capNote = 'You have thrown three bottles today. Try again tomorrow.';

  return {
    get isOpen() {
      return modal.isOpen;
    },
    open() {
      if (modal.isOpen) return;
      serverLeft = Infinity;
      for (const s of selects) s.value = '';
      note.textContent = left() > 0 ? '' : capNote;
      paint();
      modal.open(() => selects[0]!);
      void o.mine().then((m) => {
        if (!modal.isOpen || !m) return;
        serverLeft = m.left;
        if (left() <= 0) note.textContent = capNote;
        else if (m.note && !note.textContent) note.textContent = m.note;
        paint();
      });
    },
    close: modal.close,
    destroy: modal.destroy,
  };
}
