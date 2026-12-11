// Pure boat list (no three): ids are saved in settings, so keep them stable.
export interface BoatEntry {
  id: string;
  name: string;
  /** Key in the asset catalog; absent = the primitive Classic boat. */
  model?: string;
  /** Vertical tweak of the GLB root (m), to sit it at the waterline. */
  y?: number;
  /** Outline width in model units. */
  outline?: number;
  /** The GLB has a 'Sail' node to flutter. */
  sail?: boolean;
  /** Height of the gunwale (boat space, before `y`): the water mask cap sits there and covers the hull vertices below it. Default 0.4. */
  gunwale?: number;
  /** Stern lantern position (boat space); overrides the GLB's 'LampAnchor' node. */
  lamp?: readonly [number, number, number];
}

export const BOATS: readonly BoatEntry[] = [
  { id: 'classic', name: 'Classic' },
  { id: 'quaternius', name: 'Driftwood', model: 'boat-quaternius', y: 0, gunwale: 0.4, outline: 0.05, sail: true, lamp: [-0.4, 1.6, 1.9] },
  { id: 'poly-1', name: 'Gull', model: 'boat-poly-1', y: 0, gunwale: 0.6, outline: 0.05, lamp: [-0.4, 1.6, 1.9] },
  { id: 'poly-2', name: 'Coral', model: 'boat-poly-2', y: 0, gunwale: 0.4, outline: 0.05, sail: true, lamp: [-0.4, 1.6, 1.9] },
  { id: 'jeremy', name: 'Ember', model: 'boat-jeremy', y: 0, gunwale: 0.6, outline: 0.05, sail: true, lamp: [-0.4, 1.6, 1.9] },
  { id: 'poly-3', name: 'Bluefin', model: 'boat-poly-3', y: 0, gunwale: 0.8, outline: 0.05, lamp: [-0.4, 1.6, 1.9] },
];
export const DEFAULT_BOAT = 'classic';
export const boatEntry = (id: string): BoatEntry => BOATS.find((b) => b.id === id) ?? BOATS[0]!;
export const isBoatId = (id: unknown): id is string => BOATS.some((b) => b.id === id);
