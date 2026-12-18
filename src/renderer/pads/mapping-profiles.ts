import { deserializePadMap, serializePadMap } from './pad-map-store';
import type { PadMap } from './pad-types';

/** A named, saved pad mapping. `padMap` is the output of `serializePadMap`. */
export interface MappingProfile {
  id: string;
  name: string;
  padMap: unknown;
  savedAt: number;
}

export const MAX_NAME_LENGTH = 60;
export const EXPORT_FORMAT = 'drumcompanion-mapping';

export type ProfileResult = { ok: true; profiles: MappingProfile[]; profile: MappingProfile } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `p${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function checkName(profiles: MappingProfile[], raw: string, exceptId?: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) return fail('Enter a name.');
  if (profiles.some((p) => p.id !== exceptId && sameName(p.name, name))) return fail(`A profile named "${name}" already exists.`);
  return { ok: true, name };
}

export function addProfile(profiles: MappingProfile[], name: string, map: PadMap, now: number): ProfileResult {
  const checked = checkName(profiles, name);
  if ('error' in checked) return checked;
  const profile: MappingProfile = { id: newId(), name: checked.name, padMap: serializePadMap(map), savedAt: now };
  return { ok: true, profiles: [...profiles, profile], profile };
}

function replace(profiles: MappingProfile[], id: string, change: (p: MappingProfile) => MappingProfile): ProfileResult {
  const index = profiles.findIndex((p) => p.id === id);
  if (index < 0) return fail('Profile not found.');
  const profile = change(profiles[index]);
  const next = profiles.slice();
  next[index] = profile;
  return { ok: true, profiles: next, profile };
}

export function renameProfile(profiles: MappingProfile[], id: string, name: string): ProfileResult {
  const checked = checkName(profiles, name, id);
  if ('error' in checked) return checked;
  return replace(profiles, id, (p) => ({ ...p, name: checked.name }));
}

export function updateProfile(profiles: MappingProfile[], id: string, map: PadMap, now: number): ProfileResult {
  return replace(profiles, id, (p) => ({ ...p, padMap: serializePadMap(map), savedAt: now }));
}

export function deleteProfile(profiles: MappingProfile[], id: string): MappingProfile[] {
  return profiles.filter((p) => p.id !== id);
}

/**
 * `name` if free, else `name (2)`, `name (3)`, … (case-insensitive). The result never exceeds
 * MAX_NAME_LENGTH: a long base is shortened so the counter always fits.
 */
export function uniqueName(profiles: MappingProfile[], name: string): string {
  const base = name.trim().slice(0, MAX_NAME_LENGTH).trim();
  if (!profiles.some((p) => sameName(p.name, base))) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    if (!profiles.some((p) => sameName(p.name, candidate))) return candidate;
  }
}

export function serializeProfiles(profiles: MappingProfile[]): { version: 1; profiles: MappingProfile[] } {
  return { version: 1, profiles };
}

/** Tolerant: returns only the valid, unique entries; anything unreadable yields []. */
export function parseProfiles(stored: unknown): MappingProfile[] {
  if (typeof stored !== 'object' || stored === null) return [];
  const list = (stored as Record<string, unknown>).profiles;
  if (!Array.isArray(list)) return [];
  const out: MappingProfile[] = [];
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null) continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== 'string' || !e.id) continue;
    if (typeof e.name !== 'string' || !e.name.trim()) continue;
    if (!deserializePadMap(e.padMap)) continue;
    const name = e.name.trim();
    if (out.some((p) => p.id === e.id || sameName(p.name, name))) continue;
    const savedAt = typeof e.savedAt === 'number' && Number.isFinite(e.savedAt) ? e.savedAt : 0;
    out.push({ id: e.id, name, padMap: e.padMap, savedAt });
  }
  return out;
}

export function exportProfile(profile: MappingProfile): { format: string; version: 1; name: string; padMap: unknown } {
  return { format: EXPORT_FORMAT, version: 1, name: profile.name, padMap: profile.padMap };
}

export type ImportResult = { ok: true; name: string; padMap: unknown } | { ok: false; error: string };

export function parseImportedProfile(text: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('That file is not valid JSON.');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail('That file is not a DrumCompanion mapping.');
  const d = data as Record<string, unknown>;
  if (d.format !== EXPORT_FORMAT || d.version !== 1) return fail('That file is not a DrumCompanion mapping.');
  const name = typeof d.name === 'string' ? d.name.trim().slice(0, MAX_NAME_LENGTH).trim() : '';
  if (!name) return fail('The mapping file has no name.');
  if (!deserializePadMap(d.padMap)) return fail('The mapping in that file is invalid.');
  return { ok: true, name, padMap: d.padMap };
}

export type StoredStatus = 'ok' | 'partial' | 'load-failed';

/**
 * Decides what to do with the stored profile list. `partial` means something was dropped or
 * unreadable: `backup` holds the raw value to keep before the first overwrite. `load-failed`
 * means the read itself failed: nothing must be saved until a later load succeeds.
 */
export function assessStoredProfiles(read: { failed: boolean; value?: unknown }): {
  profiles: MappingProfile[];
  status: StoredStatus;
  backup: unknown;
} {
  if (read.failed) return { profiles: [], status: 'load-failed', backup: undefined };
  const value = read.value;
  if (value === null || value === undefined) return { profiles: [], status: 'ok', backup: undefined };
  const profiles = parseProfiles(value);
  const raw = (value as Record<string, unknown> | null)?.profiles;
  const complete = typeof value === 'object' && Array.isArray(raw) && raw.length === profiles.length;
  return complete ? { profiles, status: 'ok', backup: undefined } : { profiles, status: 'partial', backup: value };
}
