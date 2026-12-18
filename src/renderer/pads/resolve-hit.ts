import { HihatState, PadHit, PadMap } from './pad-types';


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
