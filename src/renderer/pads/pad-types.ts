import { DrumPieceId } from '../drums/drum-types';

export type PadZone = 'head' | 'rim' | 'bell' | 'edge';

export interface PadHit {
  piece: DrumPieceId;
  zone: PadZone;
}

export interface PadMap {
  notes: Map<number, PadHit>;
  hihatController: number | null;
  hihatInverted: boolean;
}

export interface HihatState {
  value: number;
}
