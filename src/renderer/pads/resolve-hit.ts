import { DrumMap, DrumPieceId } from '../drums/drum-types';
import { HihatState, PadHit, PadMap, PadZone } from './pad-types';

const ZONES: PadZone[] = ['head', 'rim', 'bell', 'edge'];
const PIECES: DrumPieceId[] = [
  'kick', 'snare', 'hihat-closed', 'hihat-open', 'hihat-pedal',
  'tom-high', 'tom-mid', 'tom-low', 'crash', 'ride',
];

/** 0 = closed … 1 = open. */
export function hihatOpenness(map: PadMap, hihat: HihatState): number {
  if (map.hihatController === null) return 0;
  const raw = map.hihatInverted ? 127 - hihat.value : hihat.value;
  return Math.min(1, Math.max(0, raw / 127));
}

export function initialHihatState(map: PadMap): HihatState {
  return { value: map.hihatInverted ? 127 : 0 };
}

export function resolveHit(
  map: PadMap,
  note: number,
  hihat: HihatState,
  threshold: number
): PadHit | undefined {
  const learned = map.notes.get(note);
  if (!learned) return undefined;
  const isHat = learned.piece === 'hihat-closed' || learned.piece === 'hihat-open';
  if (!isHat || map.hihatController === null) return { ...learned };
  const open = hihatOpenness(map, hihat) >= threshold / 127;
  return { piece: open ? 'hihat-open' : 'hihat-closed', zone: learned.zone };
}

export function serializePadMap(map: PadMap): unknown {
  return {
    notes: Array.from(map.notes.entries()),
    hihatController: map.hihatController,
    hihatInverted: map.hihatInverted,
  };
}

export function deserializePadMap(data: unknown): PadMap | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.notes)) return null;
  const notes = new Map<number, PadHit>();
  for (const entry of d.notes) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [note, hit] = entry as [unknown, unknown];
    if (typeof note !== 'number' || typeof hit !== 'object' || hit === null) return null;
    const { piece, zone } = hit as Record<string, unknown>;
    if (!PIECES.includes(piece as DrumPieceId) || !ZONES.includes(zone as PadZone)) return null;
    notes.set(note, { piece: piece as DrumPieceId, zone: zone as PadZone });
  }
  const ctrl: unknown = d.hihatController ?? null;
  if (ctrl !== null && typeof ctrl !== 'number') return null;
  return { notes, hihatController: ctrl as number | null, hihatInverted: d.hihatInverted === true };
}

export function padMapFromDrumMap(map: DrumMap): PadMap {
  const notes = new Map<number, PadHit>();
  map.noteToPiece.forEach((piece, note) => notes.set(note, { piece, zone: 'head' }));
  return { notes, hihatController: null, hihatInverted: false };
}
