import { DRUM_PIECE_IDS, DrumMap, DrumPieceId } from '../drums/drum-types';
import { PadHit, PadMap, PadZone } from './pad-types';

const ZONES: PadZone[] = ['head', 'rim', 'bell', 'edge'];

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
    if (!(DRUM_PIECE_IDS as readonly unknown[]).includes(piece) || !ZONES.includes(zone as PadZone)) return null;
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

/** PadMap → DrumMap (piece only) for the Advanced mapping editor. */
export function drumMapFromPadMap(map: PadMap): DrumMap {
  const noteToPiece = new Map<number, DrumPieceId>();
  map.notes.forEach((hit, note) => noteToPiece.set(note, hit.piece));
  return { name: 'Custom', noteToPiece };
}

/**
 * Applies a mapping-editor DrumMap back onto a PadMap. Notes whose piece is unchanged keep
 * their zone; edited or new notes become `{ piece, zone: 'head' }`; notes the editor no
 * longer has (e.g. after a preset switch) are dropped. Returns a new PadMap.
 */
export function applyDrumMapEdit(map: PadMap, edited: DrumMap): PadMap {
  const notes = new Map<number, PadHit>();
  edited.noteToPiece.forEach((piece, note) => {
    const prev = map.notes.get(note);
    notes.set(note, prev && prev.piece === piece ? { ...prev } : { piece, zone: 'head' });
  });
  return { notes, hihatController: map.hihatController, hihatInverted: map.hihatInverted };
}
