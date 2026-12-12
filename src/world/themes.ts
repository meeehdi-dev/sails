// PURE city themes (no three): palette, building kit and naming data for the 12 city styles, plus the per-island pick.
import { hash3 } from './rng.ts';
import type { IslandData } from './gen.ts';

export type RoofKind = 'gable' | 'hip' | 'pagoda' | 'dome' | 'onion' | 'cone' | 'flat' | 'spire' | 'mushroom';
export type LandmarkKind =
  | 'pagoda-tower'
  | 'cathedral'
  | 'round-tower'
  | 'stave-hall'
  | 'minaret'
  | 'sky-spire'
  | 'windmill'
  | 'totem-house'
  | 'clock-tower'
  | 'campanile'
  | 'mud-mosque'
  | 'giant-mushroom';

export type StampFrame =
  | 'round'
  | 'square'
  | 'oval'
  | 'scallop'
  | 'shield'
  | 'arch'
  | 'octagon'
  | 'hex'
  | 'cog'
  | 'ticket';

export interface Theme {
  id: ThemeId;
  /** Subtitle, e.g. "a Celtic harbour". */
  label: string;
  /** Hex colours; buildings pick an index into each list. */
  palette: { wall: number[]; roof: number[]; accent: number[] };
  /** Night window glow. */
  windowColor: number;
  /** Stampbook: frame shape and ink colour. */
  stamp: { frame: StampFrame; ink: string };
  palms: boolean;
  kit: { roofs: RoofKind[]; storeys: [number, number]; stilts: boolean; landmark: LandmarkKind };
  /** Invented syllables: a name is pre+suf or pre+mid+suf. */
  names: { pre: string[]; mid: string[]; suf: string[] };
}

export const THEME_IDS = [
  'sakura',
  'puerto',
  'celtic',
  'fjord',
  'qasr',
  'neon',
  'kyklades',
  'motu',
  'cogworth',
  'lagoon',
  'sahel',
  'mossbottom',
] as const;
export type ThemeId = (typeof THEME_IDS)[number];

type Def = Omit<Theme, 'names'> & { names: [string[], string[], string[]] };
const def = (d: Def): Theme => ({
  ...d,
  names: { pre: d.names[0], mid: d.names[1], suf: d.names[2] },
});

export const THEMES: Record<ThemeId, Theme> = {
  sakura: def({
    id: 'sakura',
    label: 'an East Asian harbour',
    palette: {
      wall: [0xf2e6d0, 0xe8d8b8, 0xd9c7a0],
      roof: [0x2a303c, 0x3a2e34, 0x232a33],
      accent: [0xc8483c, 0xf2a7b8],
    },
    windowColor: 0xffc878,
    stamp: { frame: 'square', ink: '#b3261e' },
    palms: false,
    kit: { roofs: ['pagoda', 'pagoda', 'pagoda', 'hip'], storeys: [1, 3], stilts: false, landmark: 'pagoda-tower' },
    names: [
      ['Ha', 'Shi', 'Ume', 'Tsu', 'Ko', 'Yu'],
      ['ra', 'ma', 'no', 'ki'],
      ['sato', 'zaki', 'shima', 'hama', 'gawa'],
    ],
  }),
  puerto: def({
    id: 'puerto',
    label: 'a sunny Caribbean port',
    palette: {
      wall: [0xf4c85a, 0xf08a6a, 0x6cc3c9, 0xf2e3c4],
      roof: [0xc9553b, 0xa84330],
      accent: [0x2e9c9c, 0xe8e0d0],
    },
    windowColor: 0xffb04a,
    stamp: { frame: 'scallop', ink: '#1f7a8c' },
    palms: true,
    kit: { roofs: ['gable', 'hip', 'flat'], storeys: [1, 3], stilts: false, landmark: 'campanile' },
    names: [
      ['Santa', 'Puer', 'Bahi', 'Cayo', 'Playa', 'Isla'],
      ['de', 'ca', 'mo'],
      ['lena', 'verde', 'cobre', 'brisa', 'sol'],
    ],
  }),
  celtic: def({
    id: 'celtic',
    label: 'a Celtic harbour',
    palette: {
      wall: [0x9a9a8c, 0xb0ab98, 0x857f70],
      roof: [0x6b7a4a, 0x7a6b4a, 0x555f3a],
      accent: [0x3e6b55, 0xa88a4a],
    },
    windowColor: 0xffd08a,
    stamp: { frame: 'shield', ink: '#2f6b4a' },
    palms: false,
    kit: { roofs: ['cone', 'gable', 'hip'], storeys: [1, 2], stilts: false, landmark: 'round-tower' },
    names: [
      ['Dun', 'Kil', 'Bally', 'Inis', 'Aber', 'Glen'],
      ['ma', 'na', 'ro'],
      ['gorm', 'wick', 'mara', 'brae', 'doon'],
    ],
  }),
  fjord: def({
    id: 'fjord',
    label: 'a Nordic fjord town',
    palette: {
      wall: [0xb5442f, 0xd9a441, 0x3f5f7a, 0xe6e0d2],
      roof: [0x2f2f36, 0x4a3a30],
      accent: [0xf2efe6, 0x6a8fa8],
    },
    windowColor: 0xffbf70,
    stamp: { frame: 'arch', ink: '#2b4c7e' },
    palms: false,
    kit: { roofs: ['gable', 'gable', 'hip'], storeys: [1, 3], stilts: false, landmark: 'stave-hall' },
    names: [
      ['Vik', 'Sund', 'Fjar', 'Nord', 'Skar', 'Hel'],
      ['an', 'ra', 'la'],
      ['vik', 'heim', 'fjord', 'nes', 'havn'],
    ],
  }),
  qasr: def({
    id: 'qasr',
    label: 'a desert port of domes',
    palette: { wall: [0xe8d3a3, 0xd9bd86, 0xf0e2c0], roof: [0x2f7f8a, 0xd8c28a], accent: [0x2f7f8a, 0xc99a3a] },
    windowColor: 0xffa84a,
    stamp: { frame: 'octagon', ink: '#8c3b1f' },
    palms: true,
    kit: { roofs: ['dome', 'flat', 'onion'], storeys: [1, 3], stilts: false, landmark: 'minaret' },
    names: [
      ['Qa', 'Zah', 'Al', 'Sa', 'Nar', 'Dur'],
      ['ra', 'ma', 'ni'],
      ['bah', 'sira', 'dun', 'kesh', 'mir'],
    ],
  }),
  neon: def({
    id: 'neon',
    label: 'a neon city of tomorrow',
    palette: {
      wall: [0x2a2d4a, 0x383c5e, 0x1f2238],
      roof: [0x1a1c30, 0x2b2f4d],
      accent: [0xff4fa8, 0x3fe0ff, 0x9d6bff],
    },
    windowColor: 0x5ff2ff,
    stamp: { frame: 'hex', ink: '#7a2e8e' },
    palms: false,
    kit: { roofs: ['flat', 'spire', 'dome'], storeys: [2, 6], stilts: true, landmark: 'sky-spire' },
    names: [
      ['Neo', 'Xen', 'Syn', 'Vel', 'Kai', 'Lum'],
      ['ta', 'ri', 'no'],
      ['polis', 'grid', 'sector', 'ix', 'port'],
    ],
  }),
  kyklades: def({
    id: 'kyklades',
    label: 'a whitewashed island town',
    palette: { wall: [0xf6f3ec, 0xeae6dc], roof: [0x2f6fb0, 0xf6f3ec], accent: [0x2f6fb0, 0xd9a441] },
    windowColor: 0xffd27a,
    stamp: { frame: 'round', ink: '#1f4f9a' },
    palms: false,
    kit: { roofs: ['flat', 'dome', 'flat'], storeys: [1, 3], stilts: false, landmark: 'windmill' },
    names: [
      ['Ka', 'Thal', 'Myr', 'Ios', 'Pel', 'Ana'],
      ['li', 'ra', 'ko'],
      ['ros', 'ssa', 'nisi', 'dos', 'kia'],
    ],
  }),
  motu: def({
    id: 'motu',
    label: 'a Polynesian village',
    palette: { wall: [0xb88a5a, 0xc9a06a, 0x9a7048], roof: [0xd9bd6a, 0xc4a34e], accent: [0x2f8f7a, 0xc8483c] },
    windowColor: 0xffb860,
    stamp: { frame: 'oval', ink: '#0f6e5a' },
    palms: true,
    kit: { roofs: ['hip', 'cone', 'hip'], storeys: [1, 1], stilts: true, landmark: 'totem-house' },
    names: [
      ['Mo', 'Ta', 'Hi', 'Fa', 'Ko', 'Ra'],
      ['no', 'ka', 'lu', 'pa'],
      ['tu', 'mea', 'vai', 'nui', 'ia'],
    ],
  }),
  cogworth: def({
    id: 'cogworth',
    label: 'a steam-and-brass harbour',
    palette: { wall: [0x7a5a44, 0x8a6a50, 0x5f4a3c], roof: [0x3a3f45, 0x4c5660], accent: [0xc08a3a, 0x6fa39a] },
    windowColor: 0xffa23a,
    stamp: { frame: 'cog', ink: '#5a4630' },
    palms: false,
    kit: { roofs: ['cone', 'gable', 'spire'], storeys: [2, 4], stilts: false, landmark: 'clock-tower' },
    names: [
      ['Cog', 'Brass', 'Rivet', 'Gear', 'Soot', 'Pip'],
      ['en', 'ley', 'wor'],
      ['worth', 'ton', 'gate', 'bury', 'dock'],
    ],
  }),
  lagoon: def({
    id: 'lagoon',
    label: 'a lagoon city on stilts',
    palette: {
      wall: [0xe8b88a, 0xd98a6a, 0xf0d6a8, 0xc9705a],
      roof: [0xb5533c, 0x9a4632],
      accent: [0x2f6a7a, 0xd9a441],
    },
    windowColor: 0xffc070,
    stamp: { frame: 'ticket', ink: '#a63d55' },
    palms: false,
    kit: { roofs: ['hip', 'gable', 'dome'], storeys: [2, 3], stilts: true, landmark: 'cathedral' },
    names: [
      ['Ve', 'Lagu', 'Mura', 'Sere', 'Bura', 'Cana'],
      ['ne', 'di', 'lo'],
      ['zia', 'rina', 'dolo', 'etta', 'ssa'],
    ],
  }),
  sahel: def({
    id: 'sahel',
    label: 'a mud-brick market town',
    palette: {
      wall: [0xc98a5a, 0xb87648, 0xd9a070],
      roof: [0xa86a40, 0x8a5434],
      accent: [0xf2d6a0, 0x3f8f6a, 0xc8483c],
    },
    windowColor: 0xffa850,
    stamp: { frame: 'arch', ink: '#a8561c' },
    palms: true,
    kit: { roofs: ['flat', 'cone', 'flat'], storeys: [1, 3], stilts: false, landmark: 'mud-mosque' },
    names: [
      ['Dja', 'Ba', 'Tim', 'Sé', 'Mo', 'Ka'],
      ['ra', 'ma', 'ne'],
      ['bou', 'gou', 'kala', 'dougou', 'ni'],
    ],
  }),
  mossbottom: def({
    id: 'mossbottom',
    label: 'a mushroom hamlet',
    palette: {
      wall: [0xe8d8b8, 0xc9a77a, 0xb88a6a],
      roof: [0xd24a4a, 0x8a5fc8, 0xe8a23a, 0x4fa8a0],
      accent: [0xf6f0e0, 0x7fd16a],
    },
    windowColor: 0xb8ff8a,
    stamp: { frame: 'scallop', ink: '#4d6a1f' },
    palms: false,
    kit: { roofs: ['mushroom', 'mushroom', 'cone'], storeys: [1, 2], stilts: false, landmark: 'giant-mushroom' },
    names: [
      ['Moss', 'Fen', 'Bram', 'Pip', 'Wob', 'Thistle'],
      ['le', 'bo', 'ni'],
      ['bottom', 'hollow', 'cap', 'nook', 'dell'],
    ],
  }),
};

const SALT = 0x7e3a;
/** Theme of a city island (deterministic from its id and the seed; only meaningful when `island.city`). `force` = debug override. */
export function themeOf(island: Pick<IslandData, 'x' | 'z'>, seed: number, force: ThemeId | null = null): Theme {
  if (force) return THEMES[force];
  const h = hash3(hash3(Math.round(island.x * 4), Math.round(island.z * 4), SALT), seed | 0, SALT);
  return THEMES[THEME_IDS[h % THEME_IDS.length]!];
}
