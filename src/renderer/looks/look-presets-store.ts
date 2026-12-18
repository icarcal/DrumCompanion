import { parseKitLook, type KitLook } from '../scene/kit-look';

/**
 * User-saved kit looks: pure list logic, storage format and JSON import/export.
 * Same patterns as pads/mapping-profiles.ts (unique case-insensitive names, tolerant parse,
 * backup when stored data is partly unreadable).
 */
export interface UserLookPreset {
  id: string;
  name: string;
  look: KitLook;
  savedAt: number;
}

export const MAX_PRESET_NAME_LENGTH = 60;
export const LOOK_EXPORT_FORMAT = 'drumcompanion-look';

export type PresetResult = { ok: true; presets: UserLookPreset[]; preset: UserLookPreset } | { ok: false; error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `l${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function checkName(presets: UserLookPreset[], raw: string, exceptId?: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) return fail('Enter a name.');
  if (name.length > MAX_PRESET_NAME_LENGTH) return fail(`Names can be up to ${MAX_PRESET_NAME_LENGTH} characters.`);
  if (presets.some((p) => p.id !== exceptId && sameName(p.name, name))) return fail(`A look named "${name}" already exists.`);
  return { ok: true, name };
}

export function addPreset(presets: UserLookPreset[], name: string, look: KitLook, now: number): PresetResult {
  const checked = checkName(presets, name);
  if ('error' in checked) return checked;
  const preset: UserLookPreset = { id: newId(), name: checked.name, look: parseKitLook(look), savedAt: now };
  return { ok: true, presets: [...presets, preset], preset };
}

function replace(presets: UserLookPreset[], id: string, change: (p: UserLookPreset) => UserLookPreset): PresetResult {
  const index = presets.findIndex((p) => p.id === id);
  if (index < 0) return fail('Look not found.');
  const preset = change(presets[index]);
  const next = presets.slice();
  next[index] = preset;
  return { ok: true, presets: next, preset };
}

export function renamePreset(presets: UserLookPreset[], id: string, name: string): PresetResult {
  const checked = checkName(presets, name, id);
  if ('error' in checked) return checked;
  return replace(presets, id, (p) => ({ ...p, name: checked.name }));
}

export function updatePreset(presets: UserLookPreset[], id: string, look: KitLook, now: number): PresetResult {
  return replace(presets, id, (p) => ({ ...p, look: parseKitLook(look), savedAt: now }));
}

export function deletePreset(presets: UserLookPreset[], id: string): UserLookPreset[] {
  return presets.filter((p) => p.id !== id);
}

/**
 * `name` if free, else `name (2)`, `name (3)`, … (case-insensitive). The result never exceeds
 * MAX_PRESET_NAME_LENGTH: a long base is shortened so the counter always fits.
 */
export function uniquePresetName(presets: UserLookPreset[], name: string): string {
  const base = name.trim().slice(0, MAX_PRESET_NAME_LENGTH).trim();
  if (!presets.some((p) => sameName(p.name, base))) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, MAX_PRESET_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    if (!presets.some((p) => sameName(p.name, candidate))) return candidate;
  }
}

export function serializePresets(presets: UserLookPreset[]): { version: 1; presets: UserLookPreset[] } {
  return { version: 1, presets };
}

/** Tolerant: keeps only valid, unique entries (looks are clamped by parseKitLook); anything unreadable yields []. */
export function parsePresets(stored: unknown): UserLookPreset[] {
  if (!isObj(stored) || !Array.isArray(stored.presets)) return [];
  const out: UserLookPreset[] = [];
  for (const entry of stored.presets) {
    if (!isObj(entry)) continue;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    if (typeof entry.name !== 'string' || !entry.name.trim()) continue;
    if (!isObj(entry.look)) continue;
    const name = entry.name.trim().slice(0, MAX_PRESET_NAME_LENGTH).trim();
    if (out.some((p) => p.id === entry.id || sameName(p.name, name))) continue;
    const savedAt = typeof entry.savedAt === 'number' && Number.isFinite(entry.savedAt) ? entry.savedAt : 0;
    out.push({ id: entry.id, name, look: parseKitLook(entry.look), savedAt });
  }
  return out;
}

export function exportPreset(preset: { name: string; look: KitLook }): { format: string; version: 1; name: string; look: KitLook } {
  return { format: LOOK_EXPORT_FORMAT, version: 1, name: preset.name, look: preset.look };
}

export type LookImportResult = { ok: true; name: string; look: KitLook } | { ok: false; error: string };

export function parseImportedLook(text: string): LookImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('That file is not valid JSON.');
  }
  if (!isObj(data) || data.format !== LOOK_EXPORT_FORMAT || data.version !== 1) return fail('That file is not a DrumCompanion kit look.');
  const name = typeof data.name === 'string' ? data.name.trim().slice(0, MAX_PRESET_NAME_LENGTH).trim() : '';
  if (!name) return fail('The look file has no name.');
  if (!isObj(data.look)) return fail('The look in that file is invalid.');
  return { ok: true, name, look: parseKitLook(data.look) };
}

export type StoredStatus = 'ok' | 'partial' | 'load-failed';

/**
 * Decides what to do with the stored preset list. `partial`: something was dropped or unreadable,
 * so `backup` holds the raw value to keep before the first overwrite. `load-failed`: the read itself
 * failed, so nothing must be saved this session.
 */
export function assessStoredPresets(read: { failed: boolean; value?: unknown }): {
  presets: UserLookPreset[];
  status: StoredStatus;
  backup: unknown;
} {
  if (read.failed) return { presets: [], status: 'load-failed', backup: undefined };
  const value = read.value;
  if (value === null || value === undefined) return { presets: [], status: 'ok', backup: undefined };
  const presets = parsePresets(value);
  const raw = isObj(value) ? value.presets : undefined;
  const complete = Array.isArray(raw) && raw.length === presets.length;
  return complete ? { presets, status: 'ok', backup: undefined } : { presets, status: 'partial', backup: value };
}
