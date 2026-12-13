// PURE letter text for dock requests (no DOM): the invitation at the origin dock and the thank-you at the destination.
import type { LetterContent } from '../ui/letter.ts';
import type { Cargo } from './requests.ts';

export const CARGO_LABEL: Record<Cargo, string> = {
  parcel: 'A parcel',
  plant: 'A potted plant',
  cutting: 'A cutting in a jar',
  cat: 'A cat',
  fisherman: 'A fisherman',
};

const ASK: Record<Cargo, (to: string) => string> = {
  parcel: (to) => `A small parcel has to reach ${to}. It is not heavy, only important.`,
  plant: (to) =>
    `My cousin's potted plant wants a new window in ${to}. Keep it out of the spray and the sun will do the rest.`,
  cutting: (to) =>
    `A cutting from a windowsill plant, rooted in a jar of water. It would like to start again in ${to}.`,
  cat: (to) => `This cat has decided it lives in ${to} now. It has opinions about the route. Mind the rope.`,
  fisherman: (to) =>
    `An old fisherman would like to see his sister in ${to} before the season turns. He will sit quietly and tell you the weather.`,
};

const THANKS: Record<Cargo, string> = {
  parcel: 'The parcel is here, string and all. Somebody has been waiting a long time for it.',
  plant: 'The plant is already on the sill and, I swear, leaning toward the light.',
  cutting: 'The cutting went straight into a pot. You may take some seeds for your own sill.',
  cat: 'The cat walked off the gangway as if it owned the place. It does now.',
  fisherman: 'He has been telling his sister about your weather ever since. She sends her thanks.',
};

/** `toName` is null while the destination has not been discovered. */
export function inviteLetter(cargo: Cargo, fromName: string, toName: string | null): Omit<LetterContent, 'actions'> {
  const to = toName ?? 'a harbour you have not seen yet';
  return {
    title: `A favour from ${fromName}`,
    lines: [
      ASK[cargo](to),
      toName
        ? 'You know the way. It is marked on your chart.'
        : 'Nobody here is sure of the exact spot. It lies somewhere inside the dotted circle on your chart.',
    ],
    sign: `the harbourmaster of ${fromName}`,
  };
}

export function thanksLetter(cargo: Cargo, toName: string): LetterContent {
  return {
    title: `Welcome to ${toName}`,
    lines: [THANKS[cargo]],
    sign: `the harbourmaster of ${toName}`,
    note: 'A new stamp for your book.',
  };
}
