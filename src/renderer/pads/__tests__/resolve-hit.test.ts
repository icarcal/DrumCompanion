import { resolveHit, hihatOpenness, initialHihatState, serializePadMap, deserializePadMap, padMapFromDrumMap } from '../resolve-hit';
import { PadMap } from '../pad-types';

function makeMap(over: Partial<PadMap> = {}): PadMap {
  return {
    notes: new Map([
      [40, { piece: 'snare', zone: 'rim' }],
      [42, { piece: 'hihat-closed', zone: 'head' }],
      [46, { piece: 'hihat-open', zone: 'edge' }],
      [44, { piece: 'hihat-pedal', zone: 'head' }],
    ]),
    hihatController: null,
    hihatInverted: false,
    ...over,
  };
}

describe('resolveHit', () => {
  it('returns undefined for unknown note', () => {
    expect(resolveHit(makeMap(), 99, { value: 0 }, 64)).toBeUndefined();
  });
  it('returns learned piece and zone', () => {
    expect(resolveHit(makeMap(), 40, { value: 0 }, 64)).toEqual({ piece: 'snare', zone: 'rim' });
  });
  it('hi-hat note resolves to open when openness above threshold', () => {
    const map = makeMap({ hihatController: 4, hihatInverted: true });
    expect(hihatOpenness(map, { value: 20 })).toBeCloseTo(0.843, 2);
    expect(resolveHit(map, 42, { value: 20 }, 64)?.piece).toBe('hihat-open');
  });
  it('hi-hat note resolves to closed when pedal down', () => {
    const map = makeMap({ hihatController: 4, hihatInverted: true });
    expect(resolveHit(map, 46, { value: 127 }, 64)?.piece).toBe('hihat-closed');
  });
  it('hi-hat pieces unchanged when no controller', () => {
    const map = makeMap();
    expect(resolveHit(map, 42, { value: 127 }, 64)?.piece).toBe('hihat-closed');
    expect(resolveHit(map, 46, { value: 0 }, 64)?.piece).toBe('hihat-open');
  });
  it('hihat-pedal is never re-resolved', () => {
    const map = makeMap({ hihatController: 4 });
    expect(resolveHit(map, 44, { value: 127 }, 64)?.piece).toBe('hihat-pedal');
  });
  it('initialHihatState returns the closed end', () => {
    expect(initialHihatState(makeMap())).toEqual({ value: 0 });
    expect(initialHihatState(makeMap({ hihatInverted: true }))).toEqual({ value: 127 });
  });
});

describe('serialization', () => {
  it('round-trips', () => {
    const map = makeMap({ hihatController: 4, hihatInverted: true });
    const back = deserializePadMap(JSON.parse(JSON.stringify(serializePadMap(map))));
    expect(back).toEqual(map);
  });
  it('deserialize returns null for garbage', () => {
    expect(deserializePadMap(42)).toBeNull();
    expect(deserializePadMap({})).toBeNull();
    expect(deserializePadMap({ notes: 'x' })).toBeNull();
  });
  it('padMapFromDrumMap maps every note with zone head', () => {
    const pm = padMapFromDrumMap({ name: 'x', noteToPiece: new Map([[36, 'kick'], [38, 'snare']]) });
    expect(pm.notes.get(36)).toEqual({ piece: 'kick', zone: 'head' });
    expect(pm.notes.get(38)).toEqual({ piece: 'snare', zone: 'head' });
    expect(pm.hihatController).toBeNull();
    expect(pm.hihatInverted).toBe(false);
  });
});
