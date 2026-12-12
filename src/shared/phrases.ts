// Preset phrases for player-thrown bottles: only ids travel over the wire, so there is no free text to moderate.
// Shared with the server: pure, no DOM, erasable TypeScript only. Ids are permanent; never rename or reuse one.
export const PHRASES = [
  { id: 'hello', text: 'Hello, friend!' },
  { id: 'fair-winds', text: 'Fair winds to you.' },
  { id: 'well', text: 'I hope you are well.' },
  { id: 'calm-sea', text: 'The sea was calm today.' },
  { id: 'sunrise', text: 'I watched a golden sunrise.' },
  { id: 'sunset', text: 'The sunset set the whole sky alight.' },
  { id: 'stars', text: 'So many stars tonight.' },
  { id: 'moon', text: 'The moon made a path across the water.' },
  { id: 'whale', text: 'I saw a whale!' },
  { id: 'dolphins', text: 'Dolphins followed my boat.' },
  { id: 'gulls', text: 'A gull kept me company all day.' },
  { id: 'lost', text: 'I got a little lost, and loved it.' },
  { id: 'tea', text: 'Warm tea on a cool deck.' },
  { id: 'rain', text: 'Rain on the sea sounds like applause.' },
  { id: 'lighthouse', text: 'I waved at a lighthouse.' },
  { id: 'harbour', text: 'The harbour lamps were lovely tonight.' },
  { id: 'slow', text: 'Sail slowly. There is no hurry.' },
  { id: 'home', text: 'Wherever you are, I hope it feels like home.' },
  { id: 'thanks', text: 'Thank you for finding this.' },
  { id: 'wave', text: 'Wave back if you can see me!' },
  { id: 'song', text: 'I hummed a song to the waves.' },
  { id: 'smile', text: 'This one is for a smile.' },
  { id: 'cosy', text: 'It is cosy out here.' },
  { id: 'goodnight', text: 'Good night, wherever you are.' },
] as const;

export type PhraseId = (typeof PHRASES)[number]['id'];

/** A bottle carries 1 to 3 phrases. */
export const MAX_PHRASES = 3;

const TEXT = new Map<string, string>(PHRASES.map((p) => [p.id, p.text]));

export const isPhraseId = (v: unknown): v is PhraseId => typeof v === 'string' && TEXT.has(v);
export const phraseText = (id: string): string | null => TEXT.get(id) ?? null;
