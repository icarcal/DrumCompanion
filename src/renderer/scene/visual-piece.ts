import type { DrumPieceId } from '../drums/drum-types';
import type { LayoutPiece } from './kit-look';

export type VisualPiece = LayoutPiece;

export function visualFor(piece: DrumPieceId): VisualPiece {
  return piece.startsWith('hihat') ? 'hihat' : (piece as VisualPiece);
}
