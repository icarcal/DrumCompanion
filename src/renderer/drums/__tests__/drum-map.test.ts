import {
  DRUM_PIECES,
  GM_DRUM_MAP,
  YAMAHA_DTX_MAP,
  getPresetMap,
  lookupPiece,
  createCustomMap,
  serializeMap,
  deserializeMap,
} from '../drum-map';
import type { DrumPieceId, DrumMap } from '../drum-types';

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

  it('assigns correct categories', () => {
    const drums = DRUM_PIECES.filter((p) => p.category === 'drum');
    const cymbals = DRUM_PIECES.filter((p) => p.category === 'cymbal');

    const drumIds = drums.map((p) => p.id);
    expect(drumIds).toContain('kick');
    expect(drumIds).toContain('snare');
    expect(drumIds).toContain('tom-high');
    expect(drumIds).toContain('tom-mid');
    expect(drumIds).toContain('tom-low');

    const cymbalIds = cymbals.map((p) => p.id);
    expect(cymbalIds).toContain('hihat-closed');
    expect(cymbalIds).toContain('hihat-open');
    expect(cymbalIds).toContain('hihat-pedal');
    expect(cymbalIds).toContain('crash');
    expect(cymbalIds).toContain('ride');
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

  it('returns GM map for "custom" preset (as base)', () => {
    const map = getPresetMap('custom');
    expect(map).toBe(GM_DRUM_MAP);
  });
});

describe('lookupPiece', () => {
  it('returns correct DrumPieceId for mapped notes', () => {
    expect(lookupPiece(GM_DRUM_MAP, 36)).toBe('kick');
    expect(lookupPiece(GM_DRUM_MAP, 38)).toBe('snare');
    expect(lookupPiece(GM_DRUM_MAP, 51)).toBe('ride');
  });

  it('returns undefined for unmapped notes', () => {
    expect(lookupPiece(GM_DRUM_MAP, 0)).toBeUndefined();
    expect(lookupPiece(GM_DRUM_MAP, 127)).toBeUndefined();
    expect(lookupPiece(GM_DRUM_MAP, 60)).toBeUndefined();
  });

  it('allows multiple notes to map to the same piece', () => {
    // In Yamaha DTX, both 38 (snare head) and 40 (snare rim) map to 'snare'
    expect(lookupPiece(YAMAHA_DTX_MAP, 38)).toBe('snare');
    expect(lookupPiece(YAMAHA_DTX_MAP, 40)).toBe('snare');

    // Both 51 (ride bow) and 53 (ride bell) and 59 (ride edge) map to 'ride'
    expect(lookupPiece(YAMAHA_DTX_MAP, 51)).toBe('ride');
    expect(lookupPiece(YAMAHA_DTX_MAP, 53)).toBe('ride');
    expect(lookupPiece(YAMAHA_DTX_MAP, 59)).toBe('ride');
  });
});

describe('createCustomMap', () => {
  it('creates a map based on a preset with overrides applied', () => {
    const overrides = new Map<number, DrumPieceId>([
      [60, 'kick'],      // map note 60 to kick
      [36, 'snare'],     // remap kick note to snare
    ]);
    const custom = createCustomMap('gm', overrides);

    expect(custom.name).toBe('Custom');
    expect(custom.noteToPiece.get(60)).toBe('kick');
    expect(custom.noteToPiece.get(36)).toBe('snare');
    // Other GM mappings should remain
    expect(custom.noteToPiece.get(38)).toBe('snare');
    expect(custom.noteToPiece.get(51)).toBe('ride');
  });

  it('preserves base preset mappings that are not overridden', () => {
    const overrides = new Map<number, DrumPieceId>();
    const custom = createCustomMap('gm', overrides);

    expect(custom.noteToPiece.get(36)).toBe('kick');
    expect(custom.noteToPiece.get(49)).toBe('crash');
    expect(custom.noteToPiece.size).toBe(GM_DRUM_MAP.noteToPiece.size);
  });

  it('can use yamaha-dtx as base preset', () => {
    const overrides = new Map<number, DrumPieceId>([[70, 'tom-high']]);
    const custom = createCustomMap('yamaha-dtx', overrides);

    // Should have all Yamaha mappings plus the override
    expect(custom.noteToPiece.get(40)).toBe('snare');    // from Yamaha base
    expect(custom.noteToPiece.get(70)).toBe('tom-high'); // override
  });
});

describe('serialization', () => {
  it('round-trips GM map through serialize/deserialize', () => {
    const serialized = serializeMap(GM_DRUM_MAP);
    const deserialized = deserializeMap(serialized);

    expect(deserialized.name).toBe(GM_DRUM_MAP.name);
    expect(deserialized.noteToPiece.size).toBe(GM_DRUM_MAP.noteToPiece.size);

    for (const [note, piece] of GM_DRUM_MAP.noteToPiece) {
      expect(deserialized.noteToPiece.get(note)).toBe(piece);
    }
  });

  it('round-trips Yamaha DTX map through serialize/deserialize', () => {
    const serialized = serializeMap(YAMAHA_DTX_MAP);
    const deserialized = deserializeMap(serialized);

    expect(deserialized.name).toBe(YAMAHA_DTX_MAP.name);
    expect(deserialized.noteToPiece.size).toBe(YAMAHA_DTX_MAP.noteToPiece.size);

    for (const [note, piece] of YAMAHA_DTX_MAP.noteToPiece) {
      expect(deserialized.noteToPiece.get(note)).toBe(piece);
    }
  });

  it('round-trips custom map through serialize/deserialize', () => {
    const overrides = new Map<number, DrumPieceId>([
      [60, 'kick'],
      [61, 'snare'],
    ]);
    const custom = createCustomMap('gm', overrides);
    const serialized = serializeMap(custom);
    const deserialized = deserializeMap(serialized);

    expect(deserialized.name).toBe('Custom');
    expect(deserialized.noteToPiece.get(60)).toBe('kick');
    expect(deserialized.noteToPiece.get(61)).toBe('snare');
    expect(deserialized.noteToPiece.get(36)).toBe('kick');
  });

  it('serializes to a plain object suitable for JSON storage', () => {
    const serialized = serializeMap(GM_DRUM_MAP);
    // Should be a plain object, not containing Map instances
    const json = JSON.stringify(serialized);
    const parsed = JSON.parse(json);
    expect(parsed.name).toBe('General MIDI');
    expect(typeof parsed.noteToPiece).toBe('object');
    expect(parsed.noteToPiece).not.toBeInstanceOf(Map);
  });

  it('deserializes from JSON-parsed data', () => {
    const serialized = serializeMap(GM_DRUM_MAP);
    const json = JSON.stringify(serialized);
    const parsed = JSON.parse(json);
    const deserialized = deserializeMap(parsed);

    expect(deserialized.name).toBe('General MIDI');
    expect(deserialized.noteToPiece).toBeInstanceOf(Map);
    expect(deserialized.noteToPiece.get(36)).toBe('kick');
  });
});
