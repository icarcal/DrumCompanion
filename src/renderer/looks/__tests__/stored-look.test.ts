import { assessStoredLook } from '../stored-look';
import { DEFAULT_LOOK, parseKitLook } from '../../scene/kit-look';

describe('assessStoredLook', () => {
  it('a failed read shows the default and must never save', () => {
    expect(assessStoredLook({ failed: true })).toEqual({ look: parseKitLook(DEFAULT_LOOK), canSave: false, backup: undefined });
  });
  it('nothing stored: default, saving allowed, no backup', () => {
    expect(assessStoredLook({ failed: false, value: null })).toEqual({ look: parseKitLook(DEFAULT_LOOK), canSave: true, backup: undefined });
    expect(assessStoredLook({ failed: false })).toMatchObject({ canSave: true, backup: undefined });
  });
  it('a clean stored look loads as is with no backup', () => {
    const stored = JSON.parse(JSON.stringify(parseKitLook({ shells: { color: '#123456' } })));
    const r = assessStoredLook({ failed: false, value: stored });
    expect(r.look.shells.color).toBe('#123456');
    expect(r).toMatchObject({ canSave: true, backup: undefined });
  });
  it('key order does not count as a fallback', () => {
    const l = JSON.parse(JSON.stringify(parseKitLook(DEFAULT_LOOK)));
    const reordered = { layout: l.layout, stage: l.stage, ...l };
    expect(assessStoredLook({ failed: false, value: reordered }).backup).toBeUndefined();
  });
  it('a stored look with invalid fields keeps the raw value as a backup', () => {
    const value = { ...JSON.parse(JSON.stringify(parseKitLook(DEFAULT_LOOK))), hardware: 'plastic' };
    const r = assessStoredLook({ failed: false, value });
    expect(r.look.hardware).toBe(DEFAULT_LOOK.hardware);
    expect(r.canSave).toBe(true);
    expect(r.backup).toBe(value);
  });
  it('garbage keeps a backup too', () => {
    expect(assessStoredLook({ failed: false, value: 'red' }).backup).toBe('red');
  });
});
