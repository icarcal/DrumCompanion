import {
  addPreset,
  assessStoredPresets,
  deletePreset,
  exportPreset,
  LOOK_EXPORT_FORMAT,
  MAX_PRESET_NAME_LENGTH,
  parseImportedLook,
  parsePresets,
  renamePreset,
  serializePresets,
  uniquePresetName,
  updatePreset,
  type UserLookPreset,
} from '../look-presets-store';
import { DEFAULT_LOOK, parseKitLook, type KitLook } from '../../scene/kit-look';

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
    expect(r.presets).toHaveLength(1);
    expect(r.preset.name).toBe('My look');
    expect(r.preset.id).toEqual(expect.any(String));
    expect(r.preset.savedAt).toBe(1000);
    expect(r.preset.look).toEqual(l);
    l.shells.color = '#000000';
    expect(r.preset.look.shells.color).not.toBe('#000000');
  });
  it('rejects empty and duplicate (case-insensitive) names', () => {
    expect(addPreset([], '  ', BLUE, 1).ok).toBe(false);
    const r = added([], 'Stage');
    const dup = addPreset(r.presets, ' sTAGE ', BLUE, 2);
    expect(dup.ok).toBe(false);
    if ('error' in dup) expect(dup.error).toMatch(/already exists/);
  });
  it('rejects names longer than the limit', () => {
    expect(addPreset([], 'x'.repeat(MAX_PRESET_NAME_LENGTH + 1), BLUE, 1).ok).toBe(false);
    expect(addPreset([], 'x'.repeat(MAX_PRESET_NAME_LENGTH), BLUE, 1).ok).toBe(true);
  });
  it('gives distinct ids and does not mutate the input list', () => {
    const a = added([], 'A');
    const b = added(a.presets, 'B');
    expect(a.presets).toHaveLength(1);
    expect(new Set(b.presets.map((p) => p.id)).size).toBe(2);
  });
});

describe('rename / update / delete', () => {
  it('renames, allowing a case change of the same preset', () => {
    const a = added([], 'Old');
    const r = renamePreset(a.presets, a.preset.id, 'OLD');
    expect(r.ok && r.preset.name).toBe('OLD');
  });
  it('refuses a rename onto another preset name', () => {
    const b = added(added([], 'A').presets, 'B');
    expect(renamePreset(b.presets, b.preset.id, 'a').ok).toBe(false);
  });
  it('fails for an unknown id', () => {
    expect(renamePreset([], 'nope', 'X').ok).toBe(false);
    expect(updatePreset([], 'nope', BLUE, 1).ok).toBe(false);
  });
  it('updates the look and savedAt, keeping name and id', () => {
    const a = added([], 'A', look(), 1);
    const r = updatePreset(a.presets, a.preset.id, BLUE, 99);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.preset).toMatchObject({ id: a.preset.id, name: 'A', savedAt: 99 });
    expect(r.preset.look.shells.color).toBe('#1846b0');
    expect(a.presets[0].look.shells.color).toBe(DEFAULT_LOOK.shells.color);
  });
  it('deletes by id', () => {
    const b = added(added([], 'A').presets, 'B');
    expect(deletePreset(b.presets, b.preset.id).map((p) => p.name)).toEqual(['A']);
  });
});

describe('uniquePresetName', () => {
  it('returns the name or adds a counter', () => {
    const a = added(added([], 'Look').presets, 'look (2)');
    expect(uniquePresetName([], ' Fresh ')).toBe('Fresh');
    expect(uniquePresetName(a.presets, 'LOOK')).toBe('LOOK (3)');
  });
  it('trims a long base name so the counter always fits the length limit', () => {
    const long = 'L'.repeat(MAX_PRESET_NAME_LENGTH - 1);
    const a = added([], long);
    const name = uniquePresetName(a.presets, long);
    expect(name.length).toBeLessThanOrEqual(MAX_PRESET_NAME_LENGTH);
    expect(name.endsWith(' (2)')).toBe(true);
    expect(addPreset(a.presets, name, BLUE, 2).ok).toBe(true);
  });
});

describe('serialize / parse', () => {
  it('round-trips', () => {
    const b = added(added([], 'A', look()).presets, 'B');
    expect(parsePresets(JSON.parse(JSON.stringify(serializePresets(b.presets))))).toEqual(b.presets);
    expect(serializePresets(b.presets).version).toBe(1);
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
    const data = exportPreset(a.preset);
    expect(data).toEqual({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'Gig', look: a.preset.look });
    expect(LOOK_EXPORT_FORMAT).toBe('drumcompanion-look');
    const r = parseImportedLook(JSON.stringify(data));
    expect(r).toEqual({ ok: true, name: 'Gig', look: a.preset.look });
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
    expect(r.ok && r.name.length).toBe(MAX_PRESET_NAME_LENGTH);
  });
});

describe('assessStoredPresets', () => {
  it('load failure locks with no presets', () => {
    expect(assessStoredPresets({ failed: true })).toEqual({ presets: [], status: 'load-failed', backup: undefined });
  });
  it('missing value is ok and empty', () => {
    expect(assessStoredPresets({ failed: false, value: null })).toEqual({ presets: [], status: 'ok', backup: undefined });
    expect(assessStoredPresets({ failed: false })).toEqual({ presets: [], status: 'ok', backup: undefined });
  });
  it('a fully readable list is ok', () => {
    const stored = serializePresets(added([], 'A').presets);
    const r = assessStoredPresets({ failed: false, value: JSON.parse(JSON.stringify(stored)) });
    expect(r.status).toBe('ok');
    expect(r.presets).toHaveLength(1);
  });
  it('partly unreadable keeps the raw value as a backup', () => {
    const value = { version: 1, presets: [{ id: 'a', name: 'A', look: {} }, { id: 'b' }] };
    const r = assessStoredPresets({ failed: false, value });
    expect(r.status).toBe('partial');
    expect(r.presets.map((p) => p.id)).toEqual(['a']);
    expect(r.backup).toBe(value);
  });
  it('a value of the wrong shape is partial too', () => {
    expect(assessStoredPresets({ failed: false, value: 'garbage' }).status).toBe('partial');
  });
});
