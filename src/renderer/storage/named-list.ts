/**
 * Named, user-saved items (mapping profiles, kit looks): pure list logic, storage format and JSON
 * import/export. Names are unique ignoring case; stored data is parsed tolerantly, with a backup
 * when part of it is unreadable.
 */
import { isObj } from '../../shared/parse';
import type { StoredRead } from './settings-store';

export const MAX_NAME_LENGTH = 60;

/** An item keeps its value under `K`, so stored lists and exported files read naturally. */
export type NamedItem<K extends string, V> = { id: string; name: string; savedAt: number } & Record<K, V>;

interface Failure {
  ok: false;
  error: string;
}
export type ListResult<Item> = { ok: true; list: Item[]; item: Item } | Failure;
export type ImportResult<K extends string, V> = ({ ok: true; name: string } & Record<K, V>) | Failure;
export type StoredStatus = 'ok' | 'partial' | 'load-failed';

export interface NamedListSpec<Input, V, K extends string, L extends string> {
  /** Property holding the value, in items and exported files. */
  valueKey: K;
  /** Property holding the items in storage. */
  listKey: L;
  idPrefix: string;
  format: string;
  /** Input as it is stored. */
  store: (input: Input) => V;
  /** A stored or imported value, or null if it is unusable. */
  parse: (raw: unknown) => V | null;
  /** Refuse names over MAX_NAME_LENGTH (and shorten stored ones). */
  limitNames: boolean;
  /** What messages call an item, the value in a file, and the file itself. */
  words: { item: string; value: string; file: string };
}

const fail = (error: string): Failure => ({ ok: false, error });
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const shorten = (name: string): string => name.trim().slice(0, MAX_NAME_LENGTH).trim();
const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

let idCounter = 0;
function newId(prefix: string): string {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * `name` if free, else `name (2)`, `name (3)`, … (ignoring case). The result never exceeds
 * MAX_NAME_LENGTH: a long base is shortened so the counter always fits.
 */
export function uniqueName(list: { name: string }[], name: string): string {
  const base = shorten(name);
  const taken = (candidate: string): boolean => list.some((p) => sameName(p.name, candidate));
  if (!taken(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
}

export function createNamedList<Input, V, K extends string, L extends string>(spec: NamedListSpec<Input, V, K, L>) {
  type Item = NamedItem<K, V>;
  const { valueKey, listKey, words } = spec;
  const withValue = (value: V): Record<K, V> => ({ [valueKey]: value }) as Record<K, V>;

  function checkName(list: Item[], raw: string, exceptId?: string): { ok: true; name: string } | Failure {
    const name = raw.trim();
    if (!name) return fail('Enter a name.');
    if (spec.limitNames && name.length > MAX_NAME_LENGTH) return fail(`Names can be up to ${MAX_NAME_LENGTH} characters.`);
    if (list.some((p) => p.id !== exceptId && sameName(p.name, name))) return fail(`A ${words.item} named "${name}" already exists.`);
    return { ok: true, name };
  }

  function replace(list: Item[], id: string, change: (p: Item) => Item): ListResult<Item> {
    const old = list.find((p) => p.id === id);
    if (!old) return fail(`${capital(words.item)} not found.`);
    const item = change(old);
    return { ok: true, list: list.map((p) => (p === old ? item : p)), item };
  }

  /** Tolerant: keeps only the valid, unique entries; anything unreadable yields []. */
  function parse(stored: unknown): Item[] {
    const entries = isObj(stored) ? stored[listKey] : undefined;
    if (!Array.isArray(entries)) return [];
    const out: Item[] = [];
    for (const e of entries) {
      if (!isObj(e) || typeof e.id !== 'string' || !e.id || typeof e.name !== 'string' || !e.name.trim()) continue;
      const value = spec.parse(e[valueKey]);
      if (value === null) continue;
      const name = spec.limitNames ? shorten(e.name) : e.name.trim();
      if (out.some((p) => p.id === e.id || sameName(p.name, name))) continue;
      const savedAt = typeof e.savedAt === 'number' && Number.isFinite(e.savedAt) ? e.savedAt : 0;
      out.push({ id: e.id, name, savedAt, ...withValue(value) });
    }
    return out;
  }

  return {
    add(list: Item[], name: string, input: Input, now: number): ListResult<Item> {
      const checked = checkName(list, name);
      if ('error' in checked) return checked;
      const item: Item = { id: newId(spec.idPrefix), name: checked.name, savedAt: now, ...withValue(spec.store(input)) };
      return { ok: true, list: [...list, item], item };
    },
    rename(list: Item[], id: string, name: string): ListResult<Item> {
      const checked = checkName(list, name, id);
      if ('error' in checked) return checked;
      return replace(list, id, (p) => ({ ...p, name: checked.name }));
    },
    update(list: Item[], id: string, input: Input, now: number): ListResult<Item> {
      return replace(list, id, (p) => ({ ...p, ...withValue(spec.store(input)), savedAt: now }));
    },
    remove(list: Item[], id: string): Item[] {
      return list.filter((p) => p.id !== id);
    },
    serialize(list: Item[]): { version: 1 } & Record<L, Item[]> {
      return { version: 1, [listKey]: list } as { version: 1 } & Record<L, Item[]>;
    },
    parse,
    toFile(item: { name: string } & Record<K, V>): { format: string; version: 1; name: string } & Record<K, V> {
      return { format: spec.format, version: 1, name: item.name, ...withValue(item[valueKey]) };
    },
    parseFile(text: string): ImportResult<K, V> {
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        return fail('That file is not valid JSON.');
      }
      if (!isObj(data) || data.format !== spec.format || data.version !== 1) return fail(`That file is not a DrumCompanion ${words.file}.`);
      const name = typeof data.name === 'string' ? shorten(data.name) : '';
      if (!name) return fail(`The ${words.value} file has no name.`);
      const value = spec.parse(data[valueKey]);
      if (value === null) return fail(`The ${words.value} in that file is invalid.`);
      return { ok: true, name, ...withValue(value) };
    },
    /**
     * Decides what to do with the stored list. `partial`: something was dropped or unreadable, so
     * `backup` holds the raw value to keep before the first overwrite. `load-failed`: the read
     * itself failed, so nothing must be saved this session.
     */
    assess({ failed, value }: StoredRead): { list: Item[]; status: StoredStatus; backup: unknown } {
      if (failed) return { list: [], status: 'load-failed', backup: undefined };
      if (value === null || value === undefined) return { list: [], status: 'ok', backup: undefined };
      const list = parse(value);
      const raw = isObj(value) ? value[listKey] : undefined;
      const complete = Array.isArray(raw) && raw.length === list.length;
      return complete ? { list, status: 'ok', backup: undefined } : { list, status: 'partial', backup: value };
    },
  };
}
