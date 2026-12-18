import type { DrumPieceId } from '../drums/drum-types';

/** The pieces the 3D stage draws. The three hi-hat states share one hi-hat model. */
export type VisualPiece = 'kick' | 'snare' | 'hihat' | 'tom-high' | 'tom-mid' | 'tom-low' | 'crash' | 'ride';

export function visualFor(piece: DrumPieceId): VisualPiece {
  return piece.startsWith('hihat') ? 'hihat' : (piece as VisualPiece);
}
