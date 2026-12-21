import {
  DRUM_PIECES,
  GM_DRUM_MAP,
  YAMAHA_DTX_MAP,
  getPresetMap,
  deserializeMap,
} from '../drum-map';
import type { DrumPieceId } from '../drum-types';

describe('DRUM_PIECES', () => {
  it('defines all 10 drum pieces', () => {
    expect(DRUM_PIECES).toHaveLength(10);
  });

  it('includes every DrumPieceId', () => {
    const ids = DRUM_PIECES.map((p) => p.id);
    const expectedIds: DrumPieceId[] = [
      'kick',
      'snare',
      'hihat-closed',
      'hihat-open',
      'hihat-pedal',
      'tom-high',
      'tom-mid',
      'tom-low',
      'crash',
      'ride',
    ];
    expect(ids).toEqual(expect.arrayContaining(expectedIds));
    expect(expectedIds).toEqual(expect.arrayContaining(ids));
  });
});

describe('GM_DRUM_MAP', () => {
  it('has name "General MIDI"', () => {
    expect(GM_DRUM_MAP.name).toBe('General MIDI');
  });

  it('maps standard GM notes correctly', () => {
    const map = GM_DRUM_MAP.noteToPiece;
    expect(map.get(36)).toBe('kick');
    expect(map.get(38)).toBe('snare');
    expect(map.get(42)).toBe('hihat-closed');
    expect(map.get(46)).toBe('hihat-open');
    expect(map.get(44)).toBe('hihat-pedal');
    expect(map.get(48)).toBe('tom-high');
    expect(map.get(45)).toBe('tom-mid');
    expect(map.get(43)).toBe('tom-low');
    expect(map.get(49)).toBe('crash');
    expect(map.get(51)).toBe('ride');
  });

  it('maps exactly 10 notes', () => {
    expect(GM_DRUM_MAP.noteToPiece.size).toBe(10);
  });
});

describe('YAMAHA_DTX_MAP', () => {
  it('has name "Yamaha DTX"', () => {
    expect(YAMAHA_DTX_MAP.name).toBe('Yamaha DTX');
  });

  it('includes all standard GM mappings', () => {
    const map = YAMAHA_DTX_MAP.noteToPiece;
    expect(map.get(36)).toBe('kick');
    expect(map.get(38)).toBe('snare');
    expect(map.get(42)).toBe('hihat-closed');
    expect(map.get(46)).toBe('hihat-open');
    expect(map.get(44)).toBe('hihat-pedal');
    expect(map.get(48)).toBe('tom-high');
    expect(map.get(45)).toBe('tom-mid');
    expect(map.get(43)).toBe('tom-low');
    expect(map.get(49)).toBe('crash');
    expect(map.get(51)).toBe('ride');
  });

  it('includes multi-zone pad mappings', () => {
    const map = YAMAHA_DTX_MAP.noteToPiece;
    expect(map.get(40)).toBe('snare');       // snare rim
    expect(map.get(55)).toBe('crash');       // crash edge
    expect(map.get(53)).toBe('ride');        // ride bell
    expect(map.get(59)).toBe('ride');        // ride edge
  });

  it('has more mappings than GM due to multi-zone pads', () => {
    expect(YAMAHA_DTX_MAP.noteToPiece.size).toBeGreaterThan(
      GM_DRUM_MAP.noteToPiece.size
    );
  });
});

describe('getPresetMap', () => {
  it('returns GM map for "gm" preset', () => {
    const map = getPresetMap('gm');
    expect(map).toBe(GM_DRUM_MAP);
  });

  it('returns Yamaha DTX map for "yamaha-dtx" preset', () => {
    const map = getPresetMap('yamaha-dtx');
    expect(map).toBe(YAMAHA_DTX_MAP);
  });

  it('returns the GM notes, named Custom, for the "custom" preset', () => {
    const map = getPresetMap('custom');
    expect(map.name).toBe('Custom');
    expect(map.noteToPiece).toEqual(GM_DRUM_MAP.noteToPiece);
  });
});

describe('deserializeMap', () => {
  it('reads a stored map (string note keys)', () => {
    const map = deserializeMap({ name: 'Custom', noteToPiece: { '36': 'kick', '60': 'snare' } });
    expect(map.name).toBe('Custom');
    expect(map.noteToPiece).toEqual(new Map([[36, 'kick'], [60, 'snare']]));
  });
});
