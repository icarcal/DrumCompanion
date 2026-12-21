import { sameJson } from '../../shared/parse';
import { parseKitLook, type KitLook } from '../scene/kit-look';
import type { StoredRead } from '../storage/settings-store';

/**
 * Decides how to treat the stored `kitLook`.
 * - The read failed: show the default but never save this session, so a good stored look is not overwritten.
 * - Something was stored but parseKitLook had to fall back on some fields: keep the raw value as `backup`
 *   (written once, before the first save).
 */
export function assessStoredLook(read: StoredRead): { look: KitLook; canSave: boolean; backup: unknown } {
  if (read.failed) return { look: parseKitLook(undefined), canSave: false, backup: undefined };
  const value = read.value;
  const look = parseKitLook(value);
  if (value === null || value === undefined) return { look, canSave: true, backup: undefined };
  return { look, canSave: true, backup: sameJson(look, value) ? undefined : value };
}
