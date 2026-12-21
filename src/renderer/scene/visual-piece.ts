import type { DrumPieceId } from '../drums/drum-types';
import type { LayoutPiece } from './kit-look';

/** The pieces the 3D stage draws. The three hi-hat states share one hi-hat model. */
export type VisualPiece = LayoutPiece;

export function visualFor(piece: DrumPieceId): VisualPiece {
  return piece.startsWith('hihat') ? 'hihat' : (piece as VisualPiece);
}
