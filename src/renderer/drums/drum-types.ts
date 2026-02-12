export type DrumPieceId =
  | 'kick'
  | 'snare'
  | 'hihat-closed'
  | 'hihat-open'
  | 'hihat-pedal'
  | 'tom-high'
  | 'tom-mid'
  | 'tom-low'
  | 'crash'
  | 'ride';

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
