/**
 * Cabin item registry: every object in the cabin that works as a menu entry. The 3D cabin (cabin.ts) and the DOM list
 * menu (ui/shell.ts) both read it, so mouse and keyboard reach the same things. Later slices only append.
 */
import type { Object3D } from 'three';
import type { MenuIcon } from '../ui/shell-icons.ts';

export interface CabinItem {
  id: string;
  label: string;
  icon: MenuIcon;
  /** The 3D object (raycast target, highlighted on hover). */
  mesh: Object3D;
  /** Placeholder spot: listed and highlighted, but opening does nothing yet. */
  soon?: boolean;
  /** Toggle items (the lamp): current state, mirrored as aria-pressed by the DOM menu. */
  pressed?: () => boolean;
  open(): void;
}

export interface CabinItems {
  /** Adds an item (or replaces the one with the same id, keeping its place). */
  add(item: CabinItem): void;
  list(): readonly CabinItem[];
  /** Changes an item's label (a no-op when unchanged); fires onChange. */
  relabel(id: string, label: string): void;
  get(id: string): CabinItem | undefined;
  /** Runs the item's open(); placeholders and unknown ids do nothing. */
  open(id: string): void;
  /** Hover / keyboard-focus highlight (null = none). Unknown ids count as none. */
  hover(id: string | null): void;
  readonly hovered: string | null;
  /** Fires when an item is added or replaced. Returns the unsubscribe. */
  onChange(cb: () => void): () => void;
  /** Fires when the hovered item changes. Returns the unsubscribe. */
  onHover(cb: (id: string | null) => void): () => void;
}

export function createCabinItems(): CabinItems {
  const items: CabinItem[] = [],
    subs: (() => void)[] = [],
    hoverSubs: ((id: string | null) => void)[] = [];
  let hovered: string | null = null;
  const fire = (): void => {
    for (const cb of subs) cb();
  };
  const get = (id: string): CabinItem | undefined => items.find((i) => i.id === id);
  return {
    add(item) {
      const i = items.findIndex((x) => x.id === item.id);
      if (i >= 0) items[i] = item;
      else items.push(item);
      fire();
    },
    list: () => items,
    relabel(id, label) {
      const it = get(id);
      if (!it || it.label === label) return;
      it.label = label;
      fire();
    },
    get,
    open(id) {
      const it = get(id);
      if (it && !it.soon) it.open();
    },
    hover(id) {
      const next = id !== null && get(id) ? id : null;
      if (next === hovered) return;
      hovered = next;
      for (const cb of hoverSubs) cb(next);
    },
    get hovered() {
      return hovered;
    },
    onChange(cb) {
      subs.push(cb);
      return () => void subs.splice(subs.indexOf(cb) >>> 0, 1);
    },
    onHover(cb) {
      hoverSubs.push(cb);
      return () => void hoverSubs.splice(hoverSubs.indexOf(cb) >>> 0, 1);
    },
  };
}
