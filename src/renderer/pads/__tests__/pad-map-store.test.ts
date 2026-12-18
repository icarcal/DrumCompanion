import { serializePadMap, deserializePadMap, padMapFromDrumMap } from '../pad-map-store';
import { PadMap } from '../pad-types';

function makeMap(over: Partial<PadMap> = {}): PadMap {
  return {
    notes: new Map([
      [40, { piece: 'snare', zone: 'rim' }],
      [42, { piece: 'hihat-closed', zone: 'head' }],
    ]),
    hihatController: null,
    hihatInverted: false,
    ...over,
  };
}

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
