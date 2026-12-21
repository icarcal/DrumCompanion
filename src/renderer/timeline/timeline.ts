import type { VisualPiece } from '../scene/visual-piece';

export const TIMELINE_MODES = ['ring', 'strip', 'off'] as const;
export type TimelineMode = (typeof TIMELINE_MODES)[number];

export const TRIP_MS = 8000;
export const MAX_HITS = 256;

export const TIMELINE_PIECES: readonly VisualPiece[] = ['kick', 'snare', 'hihat', 'tom-high', 'tom-mid', 'tom-low', 'crash', 'ride'];

export const PIECE_COLORS: Record<VisualPiece, string> = {
  kick: '#ff5b4d',
  snare: '#ffd047',
  hihat: '#4fe3d2',
  'tom-high': '#6fa8ff',
  'tom-mid': '#a183ff',
  'tom-low': '#ee72d8',
  crash: '#ff9b3d',
  ride: '#7be36b',
};

export interface TimelineHit {
  piece: VisualPiece;
  velocity: number;
  age: number;
}

export function parseTimelineMode(value: unknown): TimelineMode {
  return TIMELINE_MODES.find((mode) => mode === value) ?? 'ring';
}

export function markFade(age: number): number {
  return (1 - age * 0.6) * Math.min(1, (1 - age) / 0.08);
}

export class HitLog {
  private hits: { piece: VisualPiece; velocity: number; time: number }[] = [];

  add(piece: VisualPiece, velocity: number, time: number): void {
    this.hits.push({ piece, velocity, time });
    if (this.hits.length > MAX_HITS) this.hits.shift();
  }

  at(now: number): TimelineHit[] {
    this.hits = this.hits.filter((h) => now - h.time < TRIP_MS);
    return this.hits.map(({ piece, velocity, time }) => ({ piece, velocity, age: Math.max(0, now - time) / TRIP_MS }));
  }
}
