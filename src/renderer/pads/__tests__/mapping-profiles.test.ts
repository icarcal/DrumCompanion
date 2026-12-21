import { mappingProfiles, MappingProfile } from '../mapping-profiles';
import { MAX_NAME_LENGTH, uniqueName } from '../../storage/named-list';
import { serializePadMap } from '../pad-map-store';
import type { PadMap } from '../pad-types';

const {
  add: addProfile,
  remove: deleteProfile,
  toFile: exportProfile,
  parseFile: parseImportedProfile,
  parse: parseProfiles,
  rename: renameProfile,
  serialize: serializeProfiles,
  assess: assessStoredProfiles,
  update: updateProfile,
} = mappingProfiles;

const MAP: PadMap = {
  notes: new Map([
    [36, { piece: 'kick', zone: 'head' }],
    [38, { piece: 'snare', zone: 'rim' }],
  ]),
  hihatController: 4,
  hihatInverted: true,
};
const OTHER: PadMap = { notes: new Map([[40, { piece: 'snare', zone: 'head' }]]), hihatController: null, hihatInverted: false };

function added(list: MappingProfile[], name: string, map = MAP, now = 1000) {
  const r = addProfile(list, name, map, now);
  if ('error' in r) throw new Error(r.error);
  return r;
}

describe('addProfile', () => {
  it('adds a trimmed named profile with id and savedAt', () => {
    const r = added([], '  My kit ');
    expect(r.list).toHaveLength(1);
    expect(r.item.name).toBe('My kit');
    expect(r.item.id).toEqual(expect.any(String));
    expect(r.item.savedAt).toBe(1000);
    expect(r.item.padMap).toEqual(serializePadMap(MAP));
  });
  it('rejects empty and whitespace names', () => {
    expect(addProfile([], '', MAP, 1).ok).toBe(false);
    expect(addProfile([], '   ', MAP, 1).ok).toBe(false);
  });
  it('rejects duplicate names case-insensitively', () => {
    const r = added([], 'Kit');
    const dup = addProfile(r.list, ' kIT ', MAP, 2);
    expect(dup.ok).toBe(false);
  });
  it('gives distinct ids and does not mutate input', () => {
    const a = added([], 'A');
    const b = added(a.list, 'B');
    expect(a.list).toHaveLength(1);
    expect(b.list.map((p) => p.id)).toHaveLength(2);
    expect(new Set(b.list.map((p) => p.id)).size).toBe(2);
  });
});

describe('renameProfile', () => {
  it('renames', () => {
    const a = added([], 'A');
    const r = renameProfile(a.list, a.item.id, 'B');
    expect('error' in r ? null : r.list[0].name).toBe('B');
  });
  it('allows changing only the case of its own name', () => {
    const a = added([], 'kit');
    const r = renameProfile(a.list, a.item.id, 'KIT');
    expect('error' in r ? null : r.list[0].name).toBe('KIT');
  });
  it('rejects collision with another profile and empty names', () => {
    const a = added([], 'A');
    const b = added(a.list, 'B');
    expect(renameProfile(b.list, b.item.id, 'a').ok).toBe(false);
    expect(renameProfile(b.list, b.item.id, ' ').ok).toBe(false);
  });
  it('rejects unknown id', () => {
    expect(renameProfile([], 'nope', 'X').ok).toBe(false);
  });
});

describe('updateProfile', () => {
  it('overwrites the map and savedAt, keeping id and name', () => {
    const a = added([], 'A');
    const r = updateProfile(a.list, a.item.id, OTHER, 5000);
    expect(r.ok).toBe(true);
    if ('error' in r) return;
    expect(r.list[0]).toMatchObject({ id: a.item.id, name: 'A', savedAt: 5000, padMap: serializePadMap(OTHER) });
  });
  it('rejects unknown id', () => {
    expect(updateProfile([], 'nope', MAP, 1).ok).toBe(false);
  });
});

describe('deleteProfile', () => {
  it('removes by id; unknown id is a no-op', () => {
    const a = added([], 'A');
    expect(deleteProfile(a.list, a.item.id)).toEqual([]);
    expect(deleteProfile(a.list, 'x')).toEqual(a.list);
  });
});

describe('uniqueName', () => {
  it('returns name when free, else appends a counter', () => {
    const a = added([], 'Kit');
    expect(uniqueName(a.list, 'Other')).toBe('Other');
    expect(uniqueName(a.list, 'kit')).toBe('kit (2)');
    const b = added(a.list, 'Kit (2)');
    expect(uniqueName(b.list, 'Kit')).toBe('Kit (3)');
  });
  it('trims a long base name so the counter always fits the length limit', () => {
    const long = 'L'.repeat(MAX_NAME_LENGTH - 2);
    const a = added([], long);
    const name = uniqueName(a.list, long);
    expect(name.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(name.endsWith(' (2)')).toBe(true);
    expect(addProfile(a.list, name, MAP, 2).ok).toBe(true);
    expect(uniqueName([], 'x'.repeat(MAX_NAME_LENGTH + 10))).toHaveLength(MAX_NAME_LENGTH);
  });
});

describe('serializeProfiles / parseProfiles', () => {
  it('round-trips', () => {
    const a = added(added([], 'A').list, 'B');
    expect(parseProfiles(serializeProfiles(a.list))).toEqual(a.list);
    expect(serializeProfiles(a.list)).toMatchObject({ version: 1 });
  });
  it('returns [] for garbage', () => {
    for (const bad of [null, undefined, 5, 'x', [], {}, { version: 1 }, { version: 1, profiles: 'x' }]) {
      expect(parseProfiles(bad)).toEqual([]);
    }
  });
  it('drops invalid entries and keeps valid ones', () => {
    const good = added([], 'Good').item;
    const stored = {
      version: 1,
      profiles: [
        good,
        null,
        { id: 'x', name: '', padMap: good.padMap, savedAt: 1 },
        { id: 'y', name: 'NoMap', padMap: { notes: 'bad' }, savedAt: 1 },
        { id: 'z', name: 5, padMap: good.padMap, savedAt: 1 },
        { name: 'NoId', padMap: good.padMap, savedAt: 1 },
      ],
    };
    expect(parseProfiles(stored)).toEqual([good]);
  });
  it('drops duplicate ids and duplicate names (case-insensitive)', () => {
    const g = added([], 'Good').item;
    const stored = { version: 1, profiles: [g, { ...g }, { ...g, id: 'other', name: 'GOOD' }] };
    expect(parseProfiles(stored)).toEqual([g]);
  });
  it('defaults a bad savedAt to 0', () => {
    const g = added([], 'Good').item;
    const out = parseProfiles({ version: 1, profiles: [{ ...g, savedAt: 'x' }] });
    expect(out[0].savedAt).toBe(0);
  });
});

describe('exportProfile / parseImportedProfile', () => {
  it('exports the documented format', () => {
    const p = added([], 'Mine').item;
    expect(exportProfile(p)).toEqual({ format: 'drumcompanion-mapping', version: 1, name: 'Mine', padMap: p.padMap });
  });
  it('round-trips through text', () => {
    const p = added([], 'Mine').item;
    const r = parseImportedProfile(JSON.stringify(exportProfile(p)));
    expect(r).toEqual({ ok: true, name: 'Mine', padMap: p.padMap });
  });
  it('rejects invalid JSON', () => {
    expect(parseImportedProfile('{nope').ok).toBe(false);
  });
  it('rejects wrong format or version', () => {
    const p = added([], 'Mine').item;
    expect(parseImportedProfile(JSON.stringify({ ...exportProfile(p), format: 'other' })).ok).toBe(false);
    expect(parseImportedProfile(JSON.stringify({ ...exportProfile(p), version: 2 })).ok).toBe(false);
    expect(parseImportedProfile('[]').ok).toBe(false);
    expect(parseImportedProfile('null').ok).toBe(false);
  });
  it('rejects an invalid padMap and a missing name', () => {
    expect(parseImportedProfile(JSON.stringify({ format: 'drumcompanion-mapping', version: 1, name: 'x', padMap: { notes: [[1, 2]] } })).ok).toBe(false);
    const p = added([], 'Mine').item;
    expect(parseImportedProfile(JSON.stringify({ format: 'drumcompanion-mapping', version: 1, padMap: p.padMap })).ok).toBe(false);
    expect(parseImportedProfile(JSON.stringify({ format: 'drumcompanion-mapping', version: 1, name: '  ', padMap: p.padMap })).ok).toBe(false);
  });
});

describe('assessStoredProfiles', () => {
  const good = () => serializeProfiles([added([], 'Good').item]);
  it('read failure: unreadable, empty list, nothing to back up', () => {
    const r = assessStoredProfiles({ failed: true });
    expect(r).toEqual({ list: [], status: 'load-failed', backup: undefined });
  });
  it('missing value (null/undefined) is fine', () => {
    expect(assessStoredProfiles({ failed: false, value: null }).status).toBe('ok');
    expect(assessStoredProfiles({ failed: false, value: undefined }).status).toBe('ok');
    expect(assessStoredProfiles({ failed: false, value: null }).backup).toBeUndefined();
  });
  it('a clean list is ok with no backup', () => {
    const v = good();
    const r = assessStoredProfiles({ failed: false, value: v });
    expect(r.status).toBe('ok');
    expect(r.list).toHaveLength(1);
    expect(r.backup).toBeUndefined();
  });
  it('dropped entries: partial, valid kept, raw value kept as backup', () => {
    const v = { version: 1, profiles: [...(good().profiles as unknown[]), { junk: true }] };
    const r = assessStoredProfiles({ failed: false, value: v });
    expect(r.status).toBe('partial');
    expect(r.list).toHaveLength(1);
    expect(r.backup).toBe(v);
  });
  it('non-null but unparseable value: partial with backup', () => {
    for (const v of ['garbage', 5, { version: 1 }, { version: 1, profiles: 'x' }]) {
      const r = assessStoredProfiles({ failed: false, value: v });
      expect(r.status).toBe('partial');
      expect(r.list).toEqual([]);
      expect(r.backup).toBe(v);
    }
  });
});

describe('import name cap', () => {
  it('truncates imported names to MAX_NAME_LENGTH', () => {
    const p = added([], 'Mine').item;
    const long = 'x'.repeat(MAX_NAME_LENGTH + 40);
    const r = parseImportedProfile(JSON.stringify({ ...exportProfile(p), name: long }));
    expect(r.ok && (r as { name: string }).name).toHaveLength(MAX_NAME_LENGTH);
  });
});
