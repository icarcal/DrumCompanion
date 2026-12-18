import { loadPadMap, savePadMap } from '../pad-map-store';
import { PadMap } from '../pad-types';

const map: PadMap = {
  notes: new Map([[36, { piece: 'kick', zone: 'head' }]]),
  hihatController: 4,
  hihatInverted: false,
};

describe('pad-map-store', () => {
  beforeEach(() => localStorage.clear());
  it('returns null when nothing stored', () => {
    expect(loadPadMap()).toBeNull();
  });
  it('saves and loads', () => {
    savePadMap(map);
    expect(loadPadMap()).toEqual(map);
  });
  it('returns null for corrupt data', () => {
    localStorage.setItem('drumcompanion.padMap', '{bad');
    expect(loadPadMap()).toBeNull();
  });
});
