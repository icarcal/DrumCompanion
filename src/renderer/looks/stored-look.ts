import { sameJson } from '../../shared/parse';
import { parseKitLook, type KitLook } from '../scene/kit-look';
import type { StoredRead } from '../storage/settings-store';

export function assessStoredLook(read: StoredRead): { look: KitLook; canSave: boolean; backup: unknown } {
  if (read.failed) return { look: parseKitLook(undefined), canSave: false, backup: undefined };
  const value = read.value;
  const look = parseKitLook(value);
  if (value === null || value === undefined) return { look, canSave: true, backup: undefined };
  return { look, canSave: true, backup: sameJson(look, value) ? undefined : value };
}
