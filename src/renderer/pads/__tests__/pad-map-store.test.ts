import { serializePadMap, deserializePadMap, padMapFromDrumMap, drumMapFromPadMap, applyDrumMapEdit } from '../pad-map-store';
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

describe('drum map conversion (mapping editor bridge)', () => {
  it('drumMapFromPadMap keeps the piece of every note', () => {
    const dm = drumMapFromPadMap(makeMap());
    expect(Array.from(dm.noteToPiece.entries())).toEqual([
      [40, 'snare'],
      [42, 'hihat-closed'],
    ]);
  });

  it('applyDrumMapEdit sets an edited note to head and keeps other zones', () => {
    const pad = makeMap({ hihatController: 4, hihatInverted: true });
    const edited = drumMapFromPadMap(pad);
    edited.noteToPiece.set(42, 'ride');
    edited.noteToPiece.set(50, 'crash');
    const next = applyDrumMapEdit(pad, edited);
    expect(next.notes.get(40)).toEqual({ piece: 'snare', zone: 'rim' });
    expect(next.notes.get(42)).toEqual({ piece: 'ride', zone: 'head' });
    expect(next.notes.get(50)).toEqual({ piece: 'crash', zone: 'head' });
    expect(next.hihatController).toBe(4);
    expect(next.hihatInverted).toBe(true);
    expect(pad.notes.get(42)).toEqual({ piece: 'hihat-closed', zone: 'head' });
  });

  it('applyDrumMapEdit drops notes the editor removed (preset switch)', () => {
    const edited = { name: 'General MIDI', noteToPiece: new Map([[36, 'kick' as const]]) };
    const next = applyDrumMapEdit(makeMap(), edited);
    expect(Array.from(next.notes.keys())).toEqual([36]);
  });
});
