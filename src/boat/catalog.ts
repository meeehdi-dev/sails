// Pure boat list (no three): ids are saved in settings, so keep them stable.
export interface BoatEntry {
  id: string;
  name: string;
  /** Key in the asset catalog. */
  model: string;
  /** Vertical tweak of the GLB root (m), to sit it at the waterline. */
  y?: number;
  /** Outline width in model units. */
  outline?: number;
  /** The GLB has a 'Sail' node to flutter. */
  sail?: boolean;
  /** Height of the gunwale (boat space, before `y`): the water mask cap sits there and covers the hull vertices below it. Default 0.4. */
  gunwale?: number;
  /** Lantern post foot (x, z in boat space); the deck height under it is found by a downward raycast at load. Default: stern, port. */
  lamp?: readonly [number, number];
  /** Up to 3 request-cargo spots (x, z in boat space); the deck height under each is found by a downward raycast at load. */
  cargo?: readonly (readonly [number, number])[];
}

/** Fallback spots; every boat in BOATS sets its own (clear of mast and sail, on the deck). */
export const DEFAULT_CARGO: readonly (readonly [number, number])[] = [
  [0, -0.5],
  [0.3, 0.6],
  [-0.3, 0.6],
];

export const BOATS: readonly BoatEntry[] = [
  {
    id: 'quaternius',
    name: 'Driftwood',
    model: 'boat-quaternius',
    y: 0,
    gunwale: 0.4,
    outline: 0.05,
    sail: true,
    lamp: [-0.4, 1.8],
    cargo: [
      [0.3, 0.9],
      [-0.3, 0.3],
      [0.3, -0.3],
    ],
  },
  {
    id: 'poly-1',
    name: 'Gull',
    model: 'boat-poly-1',
    y: 0,
    gunwale: 0.6,
    outline: 0.05,
    lamp: [-0.45, 2.15],
    cargo: [
      [0, -1.0],
      [0, -0.2],
      [0, 0.6],
    ],
  },
  {
    id: 'poly-2',
    name: 'Coral',
    model: 'boat-poly-2',
    y: 0,
    gunwale: 0.4,
    outline: 0.05,
    sail: true,
    lamp: [-0.35, 1.95],
    cargo: [
      [0, 0.15],
      [0.2, 0.75],
      [-0.2, 1.1],
    ],
  },
  {
    id: 'jeremy',
    name: 'Ember',
    model: 'boat-jeremy',
    y: 0,
    gunwale: 0.4,
    outline: 0.05,
    sail: true,
    lamp: [-0.5, 1.5],
    cargo: [
      [0.4, -1.0],
      [0.4, -0.3],
      [0.2, 1.3],
    ],
  },
  {
    id: 'poly-3',
    name: 'Bluefin',
    model: 'boat-poly-3',
    y: 0,
    gunwale: 0.8,
    outline: 0.05,
    lamp: [-0.3, 1.95],
    cargo: [
      [0.25, -0.9],
      [-0.25, 0.1],
      [0.25, 0.9],
    ],
  },
];
export const DEFAULT_BOAT = 'quaternius';
export const boatEntry = (id: string): BoatEntry => BOATS.find((b) => b.id === id) ?? BOATS[0]!;
export const isBoatId = (id: unknown): id is string => BOATS.some((b) => b.id === id);
