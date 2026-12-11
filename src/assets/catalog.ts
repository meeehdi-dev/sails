import catalogJson from './catalog.json';
import creditsJson from './credits.json';

export interface ModelEntry {
  url: string;
  category: string;
  bbox: { min: number[]; max: number[]; size: number[] };
  tris: number;
  animations: string[];
  skinned: boolean;
  morph: boolean;
  bones: number;
  nodes: string[];
}
export interface AudioEntry {
  url: string;
  category: string;
  loop: boolean;
  gain: number;
  durationSec: number;
  title: string;
  source: string;
}
export type MusicMood = 'day' | 'sunset' | 'night' | 'ambient' | 'stinger';
export interface MusicEntry {
  id: string;
  url: string;
  mood: MusicMood;
  title: string;
  author: string;
  durationSec: number;
}
export interface Catalog {
  models: Record<string, ModelEntry>;
  audio: Record<string, AudioEntry>;
  music: MusicEntry[];
}
export interface Credit {
  kind: 'model' | 'sound' | 'music';
  id: string;
  category: string;
  title: string;
  author: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  nc: boolean;
  modified: string;
  files: string[];
}

export const catalog = catalogJson as Catalog;
export const credits = creditsJson as Credit[];
