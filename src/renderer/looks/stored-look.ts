import { parseKitLook, type KitLook } from '../scene/kit-look';

/** Deep equality for JSON values; object key order does not matter. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Decides how to treat the stored `kitLook`.
 * - The read failed: show the default but never save this session, so a good stored look is not overwritten.
 * - Something was stored but parseKitLook had to fall back on some fields: keep the raw value as `backup`
 *   (written once, before the first save).
 */
export function assessStoredLook(read: { failed: boolean; value?: unknown }): { look: KitLook; canSave: boolean; backup: unknown } {
  if (read.failed) return { look: parseKitLook(undefined), canSave: false, backup: undefined };
  const value = read.value;
  const look = parseKitLook(value);
  if (value === null || value === undefined) return { look, canSave: true, backup: undefined };
  return { look, canSave: true, backup: sameJson(look, value) ? undefined : value };
}
