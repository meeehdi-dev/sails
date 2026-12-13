// PURE bottle content: the Bottle model, the cozy letter / song / light templates, and the sanitizer that
// drops anything unknown. Written so bottles thrown by other players (source 'remote', preset phrases only) fit later.
import { MAX_PHRASES, isPhraseId, phraseText } from '../shared/phrases.ts';
import { validateName } from '../shared/names.ts';
import { cityById } from '../world/atlas.ts';
import { islandsNear } from '../world/gen.ts';
import { DIRS, DISTS, isSecretId, makeHint, type RefKind, type SecretKind } from '../world/secrets.ts';
import { THEMES, THEME_IDS, type ThemeId } from '../world/themes.ts';

export const BOTTLE_KINDS = ['letter', 'hint', 'song', 'light'] as const;
export type BottleKind = (typeof BOTTLE_KINDS)[number];

export type BottleBody = { templateId: string; params: Record<string, string> } | { phrases: string[] };

export interface Bottle {
  id: string;
  kind: BottleKind;
  source: 'local' | 'remote';
  /** Sender's display name (remote bottles). */
  from?: string;
  body: BottleBody;
}

interface Template {
  id: string;
  kind: BottleKind;
  title: string;
  /** `{name}` placeholders are filled from the bottle's params. */
  lines: readonly string[];
  sign?: string;
  /** Hint templates: the kind of spot and of reference they describe. */
  spot?: SecretKind;
  ref?: RefKind;
  /** A rare find: earns a bonus stamp. */
  special?: boolean;
  weight: number;
}

const L = (id: string, title: string, lines: string[], sign: string, special = false): Template => ({
  id,
  kind: 'letter',
  title,
  lines,
  sign,
  weight: special ? 1 : 4,
  ...(special ? { special } : {}),
});

const TEMPLATES: readonly Template[] = [
  L(
    'gentle-water',
    'To whoever finds this',
    [
      'The water was so gentle today that I forgot I was going anywhere.',
      "If you're reading this, you're somewhere too. I hope the wind is kind.",
    ],
    'a sailor',
  ),
  L(
    'tea',
    'A small report',
    ['Tea is better on a boat.', 'I have no proof, but I have tested it many, many times.'],
    'someone with a thermos',
  ),
  L(
    'gull',
    'About the gull',
    ['A gull has followed me since morning and I believe we are friends.', 'I have named her Pemberton.'],
    "Pemberton's friend",
  ),
  L(
    'slow-down',
    'Slow down',
    ["You don't have to get anywhere.", "The sea doesn't count the days, and neither should you."],
    'a friend',
  ),
  L(
    'stars',
    'Last night',
    ['I counted the stars until I lost count, then I started over.', 'It was the best part of my week.'],
    'under the same sky',
  ),
  L('rain', 'Rain', ['Rain on the sea sounds like applause.', 'I took a bow. Nobody saw.'], 'a damp sailor'),
  L(
    'poem-wind',
    'A small poem',
    [
      'The wind forgot to hurry,',
      'the waves forgot to climb,',
      'and I forgot the hour',
      'in the soft, blue-handed time.',
    ],
    'unsigned',
  ),
  L(
    'haiku',
    'Haiku for the helmsman',
    ['Gold light, one white sail,', 'the horizon keeps its place.', 'I keep drifting home.'],
    'a quiet poet',
  ),
  L(
    'poem-harbour',
    'Evening',
    [
      'Lamps come on in the harbour,',
      'one by one, like quiet thoughts.',
      'Whoever you are, I hope someone has lit one for you.',
    ],
    'a stranger',
  ),
  L(
    'lamp-keepers',
    'To the lamp-keepers',
    ['If you see a lighthouse blinking at night, wave.', "They can't see you. They like it anyway."],
    "a lamp-keeper's neighbour",
  ),
  L(
    'moon-path',
    'Moonlight',
    ["The moon laid a path across the water tonight, and I'm following it on purpose."],
    'night owl',
  ),
  L(
    'provisions',
    'Provisions',
    ['I packed bread, cheese and one very good apple.', 'I ate the apple first. No regrets.'],
    'a hungry sailor',
  ),
  L(
    'no-chart',
    'A confession',
    ['I never look at my chart.', 'I steer toward whatever looks nice. It has not failed me yet.'],
    'lost, happily',
  ),
  L(
    'whale',
    'The big one',
    [
      'Today something enormous passed under my boat, slowly, like a hill deciding to move.',
      'I held my breath. I think it nodded.',
    ],
    'still amazed',
    true,
  ),
  L(
    'belonging',
    'For the finder',
    [
      'I planted nothing and built nothing, and still this is the most I have ever felt like I belonged somewhere.',
      'Keep this letter. It is lucky.',
    ],
    'a fellow wanderer',
    true,
  ),
  L(
    'old-captain',
    'From an old captain',
    [
      "I sailed for sixty years and I'll tell you the secret: the sea is mostly waiting, and the waiting is the good part.",
      'Fair winds, small sailor.',
    ],
    'Captain Odile',
    true,
  ),
  {
    id: 'song-folded',
    kind: 'song',
    title: 'A folded song',
    lines: ['There was music in this bottle, written out in small, careful notes.', 'It sounds like {place}.'],
    sign: 'someone who hums',
    weight: 4,
  },
  {
    id: 'song-sheet',
    kind: 'song',
    title: 'Sheet music',
    lines: ['A tune, copied by candlelight and sealed with wax.', 'The corner is marked: {place}.'],
    sign: 'a tired musician',
    weight: 4,
  },
  {
    id: 'light-chart',
    kind: 'light',
    title: 'A little chart',
    lines: ['A small chart, inked in a steady hand.', 'An X marks {name}. Someone left a lamp burning there.'],
    sign: 'a friend of the harbour',
    weight: 4,
  },
  {
    id: 'light-scrap',
    kind: 'light',
    title: 'A map scrap',
    lines: ['Torn from a bigger map, and folded very small.', 'It points to {name}. Go on, take a look.'],
    sign: 'a wanderer',
    weight: 4,
  },
];

/** Hints name the reference: `{name}` is the city; light hints add `{color}`. `{dist}` and `{dir}` are vague by design. */
const H = (spot: SecretKind, ref: RefKind, title: string, lines: string[], sign: string): Template => ({
  id: `hint-${spot}-${ref}`,
  kind: 'hint',
  title,
  lines,
  sign,
  spot,
  ref,
  weight: 1,
});
const HINTS: readonly Template[] = [
  H(
    'cove',
    'city',
    'A whispered place',
    [
      'There is a little cove with a beach of its own, {dist} {dir} of {name}.',
      'Nobody goes there. That is the point.',
    ],
    'a beachcomber',
  ),
  H(
    'cove',
    'light',
    'A whispered place',
    [
      'Past the {color} light of {name}, {dist} {dir}, a cove hides behind the rocks.',
      'The sand is warm even at dusk.',
    ],
    'a beachcomber',
  ),
  H(
    'wreck',
    'city',
    'Where the old ship sleeps',
    ['An old ship sleeps {dist} {dir} of {name}, half under the water.', 'She does not mind visitors.'],
    'a salvager, long retired',
  ),
  H(
    'wreck',
    'light',
    'Where the old ship sleeps',
    ['Where the old ship sleeps: {dist} {dir} of the {color} light of {name}.', 'Mind her ribs.'],
    'a salvager, long retired',
  ),
  H(
    'arch',
    'city',
    'The stone doorway',
    ['The sea cut a doorway in the rock, {dist} {dir} of {name}.', 'Sail through it at sunset if you can.'],
    'a quiet ferryman',
  ),
  H(
    'arch',
    'light',
    'The stone doorway',
    [
      'Look {dist} {dir} of the {color} light of {name} for a stone doorway standing in the sea.',
      'It has been there longer than the light.',
    ],
    'a quiet ferryman',
  ),
];

const BY_ID = new Map<string, Template>([...TEMPLATES, ...HINTS].map((t) => [t.id, t]));
export const TEMPLATE_IDS: readonly string[] = [...TEMPLATES, ...HINTS].map((t) => t.id);
export const templateKind = (id: string): BottleKind | null => BY_ID.get(id)?.kind ?? null;

/** True for rare finds (they earn a bonus stamp). */
export const isSpecial = (b: Bottle): boolean =>
  'templateId' in b.body && BY_ID.get(b.body.templateId)?.special === true;

const ID_RE = /^[\w:.-]{1,64}$/,
  KEY_RE = /^[a-z]{1,12}$/,
  ISLAND_RE = /^-?\d{1,9},-?\d{1,9},\d{1,3}$/,
  MAX_PARAM = 40,
  MAX_PARAMS = 6;

const placeholders = (t: Template): string[] =>
  t.lines.flatMap((l) => [...l.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]!)).filter((k) => k !== 'place'); // {place} comes from params.theme

function sanitizeParams(raw: unknown): Record<string, string> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!KEY_RE.test(k) || typeof v !== 'string' || v.length > MAX_PARAM) continue;
    out[k] = v;
    if (Object.keys(out).length >= MAX_PARAMS) break;
  }
  return out;
}

function sanitizeBody(raw: unknown, kind: BottleKind): BottleBody | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (Array.isArray(o.phrases)) {
    const phrases = [...new Set((o.phrases as unknown[]).filter(isPhraseId))].slice(0, MAX_PHRASES);
    return phrases.length > 0 && kind === 'letter' ? { phrases } : null;
  }
  const t = typeof o.templateId === 'string' ? BY_ID.get(o.templateId) : undefined;
  const params = sanitizeParams(o.params);
  if (!t || !params || t.kind !== kind || !placeholders(t).every((p) => p in params)) return null;
  if (kind === 'song' && !THEME_IDS.includes(params.theme as ThemeId)) return null;
  if (kind === 'light' && !ISLAND_RE.test(params.island ?? '')) return null;
  if (
    kind === 'hint' &&
    !(
      isSecretId(params.spot ?? '') &&
      ISLAND_RE.test(params.ref ?? '') &&
      DIRS.some((d) => d === params.dir) &&
      DISTS.some((d) => d === params.dist)
    )
  )
    return null;
  return { templateId: t.id, params };
}

/** Null for anything malformed: unknown phrase ids are dropped, unknown templates drop the whole bottle. */
export function sanitizeBottle(raw: unknown): Bottle | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const kind = BOTTLE_KINDS.find((k) => k === o.kind),
    source = o.source === 'local' || o.source === 'remote' ? o.source : null;
  if (!kind || !source || typeof o.id !== 'string' || !ID_RE.test(o.id)) return null;
  const body = sanitizeBody(o.body, kind);
  if (!body) return null;
  const remote = source === 'remote';
  if (remote !== 'phrases' in body) return null; // remote bottles carry phrases only, local ones templates only
  const name = remote ? validateName(o.from) : null;
  if (remote && !name?.ok) return null;
  return { id: o.id, kind, source, ...(name?.ok ? { from: name.name } : {}), body };
}

export interface BottleText {
  title: string;
  lines: string[];
  sign: string | null;
}

/** The words on the paper, or null if a template no longer resolves. */
export function bottleText(b: Bottle): BottleText | null {
  if ('phrases' in b.body) {
    const lines = b.body.phrases.map((id) => phraseText(id)).filter((s): s is string => s !== null);
    return lines.length === 0
      ? null
      : { title: 'A message in a bottle', lines, sign: b.from ? `from ${b.from}` : null };
  }
  const t = BY_ID.get(b.body.templateId);
  if (!t) return null;
  const { params } = b.body;
  const fill = (s: string): string =>
    s.replace(/\{([a-z]+)\}/g, (_, k: string) =>
      k === 'place' ? (THEMES[params.theme as ThemeId]?.label ?? 'somewhere far away') : (params[k] ?? ''),
    );
  return { title: t.title, lines: t.lines.map(fill), sign: t.sign ?? null };
}

export interface MakeCtx {
  seed: number;
  x: number;
  z: number;
  /** Debug: force a kind. */
  kind?: BottleKind | 'any' | null;
  /** City ids to skip for a light bottle (already visited). */
  known?: readonly string[];
  /** Secret ids already found (a hint points somewhere new). */
  secrets?: readonly string[];
  /** Debug ?city theme override (names the city the way the game shows it). */
  force?: ThemeId | null;
}

const KIND_ODDS: readonly (readonly [BottleKind, number])[] = [
  ['letter', 0.6],
  ['song', 0.78],
  ['light', 0.9],
  ['hint', 1],
];
const LIGHT_RANGE = 5000;

function pick<T>(list: readonly T[], rng: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))]!;
}

/** A fresh local bottle. A light bottle with no unvisited city in range quietly becomes a letter. */
export function makeBottle(rng: () => number, ctx: MakeCtx): Bottle {
  const r = rng();
  let kind: BottleKind =
    ctx.kind && ctx.kind !== 'any' ? ctx.kind : (KIND_ODDS.find(([, p]) => r < p)?.[0] ?? 'letter');
  const params: Record<string, string> = {};
  let hint: ReturnType<typeof makeHint> = null;
  if (kind === 'hint') {
    hint = makeHint(ctx.x, ctx.z, ctx.seed, rng, ctx.secrets, ctx.force ?? null);
    if (hint) Object.assign(params, hint.params);
    else kind = 'letter'; // no unfound spot in range
  }
  if (kind === 'light') {
    const known = new Set(ctx.known ?? []);
    const cities = islandsNear(ctx.x, ctx.z, LIGHT_RANGE, ctx.seed, []).filter(
      (i) => i.city && !known.has(i.id) && cityById(i.id, ctx.seed, ctx.force ?? null),
    );
    const c = cities.length > 0 ? pick(cities, rng) : null;
    if (c) params.island = c.id;
    else kind = 'letter';
  }
  if (kind === 'song') params.theme = pick(THEME_IDS, rng);
  const pool = hint
    ? HINTS.filter((t) => t.spot === hint.spotKind && t.ref === hint.refKind)
    : TEMPLATES.filter((t) => t.kind === kind);
  let w = rng() * pool.reduce((s, t) => s + t.weight, 0);
  let t = pool[0]!;
  for (const c of pool) {
    t = c;
    w -= c.weight;
    if (w < 0) break;
  }
  if (kind === 'light') params.name = cityById(params.island!, ctx.seed, ctx.force ?? null)?.name ?? '';
  return {
    id: `b${Math.floor(rng() * 2 ** 32).toString(16)}`,
    kind: t.kind,
    source: 'local',
    body: { templateId: t.id, params },
  };
}
