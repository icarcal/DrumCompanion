/** Helpers for validating stored or imported data field by field. */

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** `v` clamped to the limits, or the fallback if it is not a finite number. */
export const num = (v: unknown, lim: { min: number; max: number }, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, lim.min, lim.max) : fallback;

/** Deep equality for JSON values; object key order does not matter. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
