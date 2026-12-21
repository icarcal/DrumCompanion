import { lookPresets, type UserLookPreset } from '../look-presets-store';
import { MAX_NAME_LENGTH, uniqueName } from '../../storage/named-list';
import { DEFAULT_LOOK, parseKitLook, type KitLook } from '../../scene/kit-look';

const {
  add: addPreset,
  assess: assessStoredPresets,
  remove: deletePreset,
  toFile: exportPreset,
  parseFile: parseImportedLook,
  parse: parsePresets,
  rename: renamePreset,
  serialize: serializePresets,
  update: updatePreset,
} = lookPresets;
const LOOK_EXPORT_FORMAT = 'drumcompanion-look';

const look = (patch: (l: KitLook) => void = () => undefined): KitLook => {
  const l = parseKitLook(DEFAULT_LOOK);
  patch(l);
  return l;
};
const BLUE = look((l) => {
  l.shells.color = '#1846b0';
});

function added(list: UserLookPreset[], name: string, l = BLUE, now = 1000) {
  const r = addPreset(list, name, l, now);
  if ('error' in r) throw new Error(r.error);
  return r;
}

describe('addPreset', () => {
  it('adds a trimmed named preset with id, savedAt and a copy of the look', () => {
    const l = look();
    const r = added([], '  My look ', l);
    expect(r.list).toHaveLength(1);
    expect(r.item.name).toBe('My look');
    expect(r.item.id).toEqual(expect.any(String));
    expect(r.item.savedAt).toBe(1000);
    expect(r.item.look).toEqual(l);
    l.shells.color = '#000000';
    expect(r.item.look.shells.color).not.toBe('#000000');
  });
  it('rejects empty and duplicate (case-insensitive) names', () => {
    expect(addPreset([], '  ', BLUE, 1).ok).toBe(false);
    const r = added([], 'Stage');
    const dup = addPreset(r.list, ' sTAGE ', BLUE, 2);
    expect(dup.ok).toBe(false);
    if ('error' in dup) expect(dup.error).toMatch(/already exists/);
  });
  it('rejects names longer than the limit', () => {
    expect(addPreset([], 'x'.repeat(MAX_NAME_LENGTH + 1), BLUE, 1).ok).toBe(false);
    expect(addPreset([], 'x'.repeat(MAX_NAME_LENGTH), BLUE, 1).ok).toBe(true);
  });
  it('gives distinct ids and does not mutate the input list', () => {
    const a = added([], 'A');
    const b = added(a.list, 'B');
    expect(a.list).toHaveLength(1);
    expect(new Set(b.list.map((p) => p.id)).size).toBe(2);
  });
});

describe('rename / update / delete', () => {
  it('renames, allowing a case change of the same preset', () => {
    const a = added([], 'Old');
    const r = renamePreset(a.list, a.item.id, 'OLD');
    expect(r.ok && r.item.name).toBe('OLD');
  });
  it('refuses a rename onto another preset name', () => {
    const b = added(added([], 'A').list, 'B');
    expect(renamePreset(b.list, b.item.id, 'a').ok).toBe(false);
  });
  it('fails for an unknown id', () => {
    expect(renamePreset([], 'nope', 'X').ok).toBe(false);
    expect(updatePreset([], 'nope', BLUE, 1).ok).toBe(false);
  });
  it('updates the look and savedAt, keeping name and id', () => {
    const a = added([], 'A', look(), 1);
    const r = updatePreset(a.list, a.item.id, BLUE, 99);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.item).toMatchObject({ id: a.item.id, name: 'A', savedAt: 99 });
    expect(r.item.look.shells.color).toBe('#1846b0');
    expect(a.list[0].look.shells.color).toBe(DEFAULT_LOOK.shells.color);
  });
  it('deletes by id', () => {
    const b = added(added([], 'A').list, 'B');
    expect(deletePreset(b.list, b.item.id).map((p) => p.name)).toEqual(['A']);
  });
});

describe('uniqueName', () => {
  it('returns the name or adds a counter', () => {
    const a = added(added([], 'Look').list, 'look (2)');
    expect(uniqueName([], ' Fresh ')).toBe('Fresh');
    expect(uniqueName(a.list, 'LOOK')).toBe('LOOK (3)');
  });
  it('trims a long base name so the counter always fits the length limit', () => {
    const long = 'L'.repeat(MAX_NAME_LENGTH - 1);
    const a = added([], long);
    const name = uniqueName(a.list, long);
    expect(name.length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(name.endsWith(' (2)')).toBe(true);
    expect(addPreset(a.list, name, BLUE, 2).ok).toBe(true);
  });
});

describe('serialize / parse', () => {
  it('round-trips', () => {
    const b = added(added([], 'A', look()).list, 'B');
    expect(parsePresets(JSON.parse(JSON.stringify(serializePresets(b.list))))).toEqual(b.list);
    expect(serializePresets(b.list).version).toBe(1);
  });
  it('is tolerant: unreadable input gives []', () => {
    for (const v of [null, undefined, 3, 'x', [], {}, { presets: 'x' }]) expect(parsePresets(v)).toEqual([]);
  });
  it('drops bad entries, duplicate ids and duplicate names; clamps looks', () => {
    const stored = {
      version: 1,
      presets: [
        { id: 'a', name: 'One', look: { shells: { color: '#ABC' } }, savedAt: 5 },
        { id: 'a', name: 'Dup id', look: {} },
        { id: 'b', name: 'one', look: {} },
        { id: 'c', name: '', look: {} },
        { id: 'd', name: 'No look' },
        { id: 'e', name: 'Bad look', look: 'red' },
        null,
        { id: 'f', name: '  Two  ', look: { stage: { brightness: 99 } }, savedAt: 'x' },
      ],
    };
    const out = parsePresets(stored);
    expect(out.map((p) => p.id)).toEqual(['a', 'f']);
    expect(out[0].look.shells.color).toBe('#aabbcc');
    expect(out[1].name).toBe('Two');
    expect(out[1].savedAt).toBe(0);
    expect(out[1].look.stage.brightness).toBe(1.2);
  });
});

describe('export / import', () => {
  it('exports the documented format and imports it back', () => {
    const a = added([], 'Gig');
    const data = exportPreset(a.item);
    expect(data).toEqual({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'Gig', look: a.item.look });
    const r = parseImportedLook(JSON.stringify(data));
    expect(r).toEqual({ ok: true, name: 'Gig', look: a.item.look });
  });
  it('validates the look through parseKitLook', () => {
    const r = parseImportedLook(JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'X', look: { hardware: 'plastic', shells: { color: 'red' } } }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.look.hardware).toBe(DEFAULT_LOOK.hardware);
      expect(r.look.shells.color).toBe(DEFAULT_LOOK.shells.color);
    }
  });
  it('rejects bad files with a message', () => {
    const bad = [
      'not json',
      '[]',
      JSON.stringify({ format: 'drumcompanion-mapping', version: 1, name: 'X', look: {} }),
      JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 2, name: 'X', look: {} }),
      JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: '  ', look: {} }),
      JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'X', look: 'red' }),
      JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'X' }),
    ];
    for (const text of bad) {
      const r = parseImportedLook(text);
      expect(r.ok).toBe(false);
      if ('error' in r) expect(r.error).toEqual(expect.any(String));
    }
  });
  it('caps imported names', () => {
    const r = parseImportedLook(JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'n'.repeat(200), look: {} }));
    expect(r.ok && r.name.length).toBe(MAX_NAME_LENGTH);
  });
});

describe('assessStoredPresets', () => {
  it('load failure locks with no presets', () => {
    expect(assessStoredPresets({ failed: true })).toEqual({ list: [], status: 'load-failed', backup: undefined });
  });
  it('missing value is ok and empty', () => {
    expect(assessStoredPresets({ failed: false, value: null })).toEqual({ list: [], status: 'ok', backup: undefined });
    expect(assessStoredPresets({ failed: false })).toEqual({ list: [], status: 'ok', backup: undefined });
  });
  it('a fully readable list is ok', () => {
    const stored = serializePresets(added([], 'A').list);
    const r = assessStoredPresets({ failed: false, value: JSON.parse(JSON.stringify(stored)) });
    expect(r.status).toBe('ok');
    expect(r.list).toHaveLength(1);
  });
  it('partly unreadable keeps the raw value as a backup', () => {
    const value = { version: 1, presets: [{ id: 'a', name: 'A', look: {} }, { id: 'b' }] };
    const r = assessStoredPresets({ failed: false, value });
    expect(r.status).toBe('partial');
    expect(r.list.map((p) => p.id)).toEqual(['a']);
    expect(r.backup).toBe(value);
  });
  it('a value of the wrong shape is partial too', () => {
    expect(assessStoredPresets({ failed: false, value: 'garbage' }).status).toBe('partial');
  });
});
