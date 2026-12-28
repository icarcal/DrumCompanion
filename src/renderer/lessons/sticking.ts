import type { Hand } from './rudiments';

// Grace notes are written small, in the other hand, before their note: "lR" is a flam, "llR" a drag.
export const graceLetters = (hand: Hand, grace: number): string => (hand === 'R' ? 'l' : 'r').repeat(grace);
