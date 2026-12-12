/** Pure music director: decides when to play which track. No DOM/WebAudio; time and rng are injected. */
export type Mood = 'day' | 'sunset' | 'night' | 'ambient' | 'stinger';
export interface MusicTrack {
  url: string;
  mood: Mood;
  title: string;
  author: string;
  durationSec: number;
}
export type MusicCommand = { type: 'play'; track: MusicTrack; fadeIn: number } | { type: 'fadeOut'; duration: number };

export const FIRST_DELAY: readonly [number, number] = [45, 120];
export const SILENCE: readonly [number, number] = [60, 240];
export const FADE_IN = 3;
export const START_FADE_IN = 6;
export const FADE_OUT = 5;
export const AMBIENT_WEIGHT = 0.3;
export const STINGER_COOLDOWN = 20 * 60;
const RECENT = 3;

/** sunset/dawn 5.5-8 and 17-20, day 8-17, night otherwise. */
export function moodForHour(hour: number): 'day' | 'sunset' | 'night' {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 8 && h < 17) return 'day';
  if ((h >= 5.5 && h < 8) || (h >= 17 && h < 20)) return 'sunset';
  return 'night';
}

export interface MusicDirector {
  /** The player starts sailing: immediately picks a track for the hour (6 s fade-in) unless one is playing; no first delay. */
  start(now: number, hour: number): MusicCommand | null;
  /** `hush` (near a city): fades out a playing track, never starts one; leaving it brings a fresh random silence. */
  update(now: number, hour: number, quiet: boolean, hush?: boolean): MusicCommand | null;
  /** The element finished (or failed): start the silence before the next track. */
  onEnded(): void;
  /** Returns a play command only when nothing is playing and the cooldown passed. */
  stinger(event: string, now: number): MusicCommand | null;
}

export function createMusicDirector(tracks: readonly MusicTrack[], rng: () => number): MusicDirector {
  const between = (r: readonly [number, number]): number => r[0] + rng() * (r[1] - r[0]);
  const stingers = tracks.filter((t) => t.mood === 'stinger');
  const regular = tracks.filter((t) => t.mood !== 'stinger');
  const recent: MusicTrack[] = []; // most recent last
  let nextAt = -1; // -1: not scheduled yet (first update sets it)
  let playing: MusicTrack | null = null;
  let endAt = 0,
    fading = false,
    hushed = false,
    lastNow = 0,
    lastStinger = -Infinity;

  function begin(track: MusicTrack, now: number): MusicCommand {
    playing = track;
    endAt = now + track.durationSec;
    fading = false;
    recent.push(track);
    if (recent.length > RECENT) recent.shift();
    return { type: 'play', track, fadeIn: FADE_IN };
  }

  function pick(mood: 'day' | 'sunset' | 'night'): MusicTrack | null {
    const last = recent[recent.length - 1];
    const w = (t: MusicTrack): number => (t.mood === mood ? 1 : t.mood === 'ambient' ? AMBIENT_WEIGHT : 0);
    const fit = regular.filter((t) => w(t) > 0);
    // Prefer not in the last 3, then at least not the last one, then (nothing fits the mood) anything but the last.
    const pool = [
      fit.filter((t) => !recent.includes(t)),
      fit.filter((t) => t !== last),
      regular.filter((t) => t !== last),
    ].find((p) => p.length > 0);
    if (!pool) return null;
    const wt = (t: MusicTrack): number => w(t) || 1;
    let x = rng() * pool.reduce((n, t) => n + wt(t), 0);
    for (const t of pool) {
      x -= wt(t);
      if (x < 0) return t;
    }
    return pool[pool.length - 1]!;
  }

  return {
    start(now, hour) {
      lastNow = now;
      if (playing) return null;
      const t = pick(moodForHour(hour));
      if (!t) {
        nextAt = now + between(SILENCE);
        return null;
      }
      const c = begin(t, now);
      return { ...c, fadeIn: START_FADE_IN } as MusicCommand;
    },
    update(now, hour, quiet, hush = false) {
      lastNow = now;
      if (nextAt < 0) nextAt = now + between(FIRST_DELAY);
      if (hushed && !hush) nextAt = Math.max(nextAt, now + between(SILENCE));
      hushed = hush;
      if (playing) {
        if (!fading && (hush || now >= endAt - FADE_OUT)) {
          fading = true;
          return { type: 'fadeOut', duration: FADE_OUT };
        }
        return null;
      }
      if (quiet || hush || now < nextAt) return null;
      const t = pick(moodForHour(hour));
      if (!t) {
        nextAt = now + between(SILENCE);
        return null;
      }
      return begin(t, now);
    },
    onEnded() {
      playing = null;
      fading = false;
      nextAt = lastNow + between(SILENCE);
    },
    stinger(_event, now) {
      if (playing || hushed || now - lastStinger < STINGER_COOLDOWN || stingers.length === 0) return null;
      lastStinger = now;
      return begin(stingers[Math.floor(rng() * stingers.length)]!, now);
    },
  };
}
