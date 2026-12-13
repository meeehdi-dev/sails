// PURE plant data: twelve cosy species, one per city theme. Colours only; cabin/plant.ts draws them from these parameters.
import type { ThemeId } from '../world/themes.ts';

export type PlantKind =
  | 'bonsai'
  | 'conifer'
  | 'cactus'
  | 'mushroom'
  | 'monstera'
  | 'lily'
  | 'shrub'
  | 'fern'
  | 'orchid';
export type BloomShape = 'petals' | 'gear' | 'lotus' | 'spathe';

export interface Species {
  id: string;
  name: string;
  theme: ThemeId;
  kind: PlantKind;
  bloom: BloomShape;
  /** Hex colours. `bud` closed bloom, `center` flower middle, `seed` pods and fruit, `stem` trunk / stalks. */
  leaf: number;
  leaf2: number;
  flower: number;
  bud: number;
  center: number;
  seed: number;
  stem: number;
  /** Emissive hex (0 = none) for leaves and blooms: the night-glowing ones. */
  glowLeaf?: number;
  glowFlower?: number;
  /** Shrub shape: stem count, drooping blooms, a swollen base; and the bloom size factor. */
  stems?: number;
  drape?: boolean;
  bulb?: boolean;
  size?: number;
  /** One line for the panel. */
  line: string;
}

export const SPECIES: readonly Species[] = [
  {
    id: 'sakura-bonsai',
    name: 'Sakura bonsai',
    theme: 'sakura',
    kind: 'bonsai',
    bloom: 'petals',
    leaf: 0x5f9a4f,
    leaf2: 0x477d3f,
    flower: 0xf6b5c8,
    bud: 0xe0709a,
    center: 0xf7e07a,
    seed: 0x7a2a3a,
    stem: 0x5a3a2a,
    line: 'A small tree that thinks it is a whole hillside.',
  },
  {
    id: 'hibiscus',
    name: 'Harbour hibiscus',
    theme: 'puerto',
    kind: 'shrub',
    bloom: 'petals',
    leaf: 0x3f9a4a,
    leaf2: 0x2f7d3c,
    flower: 0xe8433a,
    bud: 0xb0302e,
    center: 0xffd04a,
    seed: 0x6b3a22,
    stem: 0x6a4a2c,
    stems: 4,
    size: 1.3,
    line: 'Big red flowers that open for one sunny afternoon.',
  },
  {
    id: 'heather',
    name: 'Cliff heather',
    theme: 'celtic',
    kind: 'shrub',
    bloom: 'petals',
    leaf: 0x5a7a4a,
    leaf2: 0x486a3c,
    flower: 0xb06cc8,
    bud: 0x7a4a9a,
    center: 0xe8d0f0,
    seed: 0x4a3a2a,
    stem: 0x5a4430,
    stems: 6,
    size: 0.5,
    line: 'Purple bells, grown wherever the wind says no.',
  },
  {
    id: 'fjord-pine',
    name: 'Fjord pine',
    theme: 'fjord',
    kind: 'conifer',
    bloom: 'petals',
    leaf: 0x2f6a4e,
    leaf2: 0x3b7d5a,
    flower: 0xd9543a,
    bud: 0x9bbf6a,
    center: 0xf0c060,
    seed: 0x7a4f2b,
    stem: 0x4f3622,
    line: 'Small, steady and a little proud of its snow.',
  },
  {
    id: 'desert-rose',
    name: 'Desert rose',
    theme: 'qasr',
    kind: 'shrub',
    bloom: 'petals',
    leaf: 0x4a9a5a,
    leaf2: 0x3a7d48,
    flower: 0xf27a9a,
    bud: 0xc2476b,
    center: 0xfff0d0,
    seed: 0x6b4a2a,
    stem: 0xb08a60,
    stems: 3,
    bulb: true,
    size: 1.1,
    line: 'Drinks once a week and blooms like it is a feast.',
  },
  {
    id: 'neon-orchid',
    name: 'Neon orchid',
    theme: 'neon',
    kind: 'orchid',
    bloom: 'petals',
    leaf: 0x2fb08a,
    leaf2: 0x24907a,
    flower: 0xff4fd8,
    bud: 0x8f3bff,
    center: 0x4ff3ff,
    seed: 0x9fe8ff,
    stem: 0x2a8a70,
    glowLeaf: 0x082a24,
    glowFlower: 0x701a60,
    line: 'Hums faintly. Better after dark.',
  },
  {
    id: 'bougainvillea',
    name: 'Bougainvillea',
    theme: 'kyklades',
    kind: 'shrub',
    bloom: 'petals',
    leaf: 0x4a9a4a,
    leaf2: 0x387a3a,
    flower: 0xd8238f,
    bud: 0xf28ac0,
    center: 0xfff3d0,
    seed: 0x7a5a3a,
    stem: 0x6a4a2c,
    stems: 4,
    drape: true,
    line: 'Spills over whitewashed walls, and now your sill.',
  },
  {
    id: 'monstera',
    name: 'Monstera',
    theme: 'motu',
    kind: 'monstera',
    bloom: 'spathe',
    leaf: 0x2f8a4a,
    leaf2: 0x1f6a38,
    flower: 0xf4ecd4,
    bud: 0x9acb6a,
    center: 0xf0c85a,
    seed: 0xe0703a,
    stem: 0x3f7a40,
    line: 'Leaves with windows in them. Rare to flower.',
  },
  {
    id: 'copper-fern',
    name: 'Copper fern',
    theme: 'cogworth',
    kind: 'fern',
    bloom: 'gear',
    leaf: 0x3f8a7a,
    leaf2: 0xb87a3a,
    flower: 0xd9a441,
    bud: 0x8a6a2a,
    center: 0xf0d890,
    seed: 0x5a3a22,
    stem: 0x7a5a30,
    glowFlower: 0x2a1c05,
    line: 'Ticks quietly when it grows. Flowers like little cogs.',
  },
  {
    id: 'lagoon-lotus',
    name: 'Lagoon lotus',
    theme: 'lagoon',
    kind: 'lily',
    bloom: 'lotus',
    leaf: 0x3a9a7a,
    leaf2: 0x2a7a60,
    flower: 0xf8c0d8,
    bud: 0xe890b0,
    center: 0xf5d44a,
    seed: 0x6a7a3a,
    stem: 0x3a8a60,
    line: 'Floats on its own pad of calm.',
  },
  {
    id: 'sahel-cactus',
    name: 'Sahel cactus',
    theme: 'sahel',
    kind: 'cactus',
    bloom: 'petals',
    leaf: 0x6a9a4a,
    leaf2: 0x587f3c,
    flower: 0xff7a4a,
    bud: 0xd25a3a,
    center: 0xffe27a,
    seed: 0xc4402e,
    stem: 0xf0e8c8,
    line: 'Asks for nothing. Rewards you anyway.',
  },
  {
    id: 'glowcap',
    name: 'Mossbottom glowcap',
    theme: 'mossbottom',
    kind: 'mushroom',
    bloom: 'petals',
    leaf: 0x3fb59a,
    leaf2: 0x2f9a80,
    flower: 0xa8ffd8,
    bud: 0x6fd8b0,
    center: 0xe8ffe0,
    seed: 0x2a5a50,
    stem: 0xe8e0c8,
    glowLeaf: 0x0f4a40,
    glowFlower: 0x3fd0a0,
    line: 'A lantern for a damp shelf.',
  },
];

const byId = new Map(SPECIES.map((s) => [s.id, s]));
export const speciesById = (id: string | null): Species | null => (id === null ? null : (byId.get(id) ?? null));
export const speciesForTheme = (t: ThemeId): Species => SPECIES.find((s) => s.theme === t)!;
/** The seed the starter pot is planted with. */
export const STARTER = 'bougainvillea';
