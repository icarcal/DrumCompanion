import type {
  DrumPieceId,
  DrumPieceDefinition,
  DrumMap,
  DrumMapPreset,
} from './drum-types';
import { t } from '../i18n/i18n';

export const DRUM_PIECES: readonly DrumPieceDefinition[] = [
  { id: 'kick', name: t('Kick') },
  { id: 'snare', name: t('Snare') },
  { id: 'hihat-closed', name: t('Hi-Hat (Closed)') },
  { id: 'hihat-open', name: t('Hi-Hat (Open)') },
  { id: 'hihat-pedal', name: t('Hi-Hat (Pedal)') },
  { id: 'tom-high', name: t('High Tom') },
  { id: 'tom-mid', name: t('Mid Tom') },
  { id: 'tom-low', name: t('Low Tom') },
  { id: 'crash', name: t('Crash') },
  { id: 'ride', name: t('Ride') },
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
    [40, 'snare'],
    [55, 'crash'],
    [53, 'ride'],
    [59, 'ride'],
  ]),
};

export function getPresetMap(preset: DrumMapPreset): DrumMap {
  switch (preset) {
    case 'gm':
      return GM_DRUM_MAP;
    case 'yamaha-dtx':
      return YAMAHA_DTX_MAP;
    case 'custom':
      return { ...GM_DRUM_MAP, name: 'Custom' };
  }
}

interface SerializedDrumMap {
  name: string;
  noteToPiece: Record<string, DrumPieceId>;
}

export function deserializeMap(data: unknown): DrumMap {
  const obj = data as SerializedDrumMap;
  const noteToPiece = new Map<number, DrumPieceId>();

  for (const [noteStr, piece] of Object.entries(obj.noteToPiece)) {
    noteToPiece.set(Number(noteStr), piece as DrumPieceId);
  }

  return { name: obj.name, noteToPiece };
}
