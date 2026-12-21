/** Helpers for validating stored or imported data field by field. */

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** `v` clamped to the limits, or the fallback if it is not a finite number. */
export const num = (v: unknown, lim: { min: number; max: number }, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, lim.min, lim.max) : fallback;
