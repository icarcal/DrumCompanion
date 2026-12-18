export const DRUM_PIECE_IDS = [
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
] as const;

export type DrumPieceId = (typeof DRUM_PIECE_IDS)[number];

export interface DrumPieceDefinition {
  id: DrumPieceId;
  name: string;
  category: 'drum' | 'cymbal';
}

export interface DrumMap {
  name: string;
  noteToPiece: Map<number, DrumPieceId>;
}

export type DrumMapPreset = 'gm' | 'yamaha-dtx' | 'custom';
