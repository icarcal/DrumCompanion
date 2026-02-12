import type {
  DrumPieceId,
  DrumPieceDefinition,
  DrumMap,
  DrumMapPreset,
} from './drum-types';

export const DRUM_PIECES: readonly DrumPieceDefinition[] = [
  { id: 'kick', name: 'Kick', category: 'drum' },
  { id: 'snare', name: 'Snare', category: 'drum' },
  { id: 'hihat-closed', name: 'Hi-Hat (Closed)', category: 'cymbal' },
  { id: 'hihat-open', name: 'Hi-Hat (Open)', category: 'cymbal' },
  { id: 'hihat-pedal', name: 'Hi-Hat (Pedal)', category: 'cymbal' },
  { id: 'tom-high', name: 'High Tom', category: 'drum' },
  { id: 'tom-mid', name: 'Mid Tom', category: 'drum' },
  { id: 'tom-low', name: 'Low Tom', category: 'drum' },
  { id: 'crash', name: 'Crash', category: 'cymbal' },
  { id: 'ride', name: 'Ride', category: 'cymbal' },
];

export const GM_DRUM_MAP: DrumMap = {
  name: 'General MIDI',
  noteToPiece: new Map<number, DrumPieceId>([
    [36, 'kick'],
    [38, 'snare'],
    [42, 'hihat-closed'],
    [46, 'hihat-open'],
    [44, 'hihat-pedal'],
    [48, 'tom-high'],
    [45, 'tom-mid'],
    [43, 'tom-low'],
    [49, 'crash'],
    [51, 'ride'],
  ]),
};

export const YAMAHA_DTX_MAP: DrumMap = {
  name: 'Yamaha DTX',
  noteToPiece: new Map<number, DrumPieceId>([
    // Standard GM mappings
    [36, 'kick'],
    [38, 'snare'],
    [42, 'hihat-closed'],
    [46, 'hihat-open'],
    [44, 'hihat-pedal'],
    [48, 'tom-high'],
    [45, 'tom-mid'],
    [43, 'tom-low'],
    [49, 'crash'],
    [51, 'ride'],
    // Multi-zone pad mappings
    [40, 'snare'],   // snare rim
    [55, 'crash'],   // crash edge
    [53, 'ride'],    // ride bell
    [59, 'ride'],    // ride edge
  ]),
};

export function getPresetMap(preset: DrumMapPreset): DrumMap {
  switch (preset) {
    case 'gm':
      return GM_DRUM_MAP;
    case 'yamaha-dtx':
      return YAMAHA_DTX_MAP;
    case 'custom':
      return GM_DRUM_MAP;
  }
}

export function lookupPiece(
  map: DrumMap,
  midiNote: number
): DrumPieceId | undefined {
  return map.noteToPiece.get(midiNote);
}

export function createCustomMap(
  basePreset: DrumMapPreset,
  overrides: Map<number, DrumPieceId>
): DrumMap {
  const base = getPresetMap(basePreset);
  const merged = new Map<number, DrumPieceId>(base.noteToPiece);

  for (const [note, piece] of overrides) {
    merged.set(note, piece);
  }

  return { name: 'Custom', noteToPiece: merged };
}

interface SerializedDrumMap {
  name: string;
  noteToPiece: Record<string, DrumPieceId>;
}

export function serializeMap(map: DrumMap): SerializedDrumMap {
  const entries: Record<string, DrumPieceId> = {};
  for (const [note, piece] of map.noteToPiece) {
    entries[String(note)] = piece;
  }
  return { name: map.name, noteToPiece: entries };
}

export function deserializeMap(data: unknown): DrumMap {
  const obj = data as SerializedDrumMap;
  const noteToPiece = new Map<number, DrumPieceId>();

  for (const [noteStr, piece] of Object.entries(obj.noteToPiece)) {
    noteToPiece.set(Number(noteStr), piece as DrumPieceId);
  }

  return { name: obj.name, noteToPiece };
}
