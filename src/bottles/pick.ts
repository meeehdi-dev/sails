// PURE helper for thrown bottles.
/** A client-made id for a thrown bottle (`p` + 20 base-36 chars). */
export function newBottleId(rng: () => number = Math.random): string {
  let s = 'p';
  for (let i = 0; i < 20; i++) s += Math.floor(rng() * 36).toString(36);
  return s;
}
