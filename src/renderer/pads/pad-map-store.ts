import { PadMap } from './pad-types';
import { deserializePadMap, serializePadMap } from './resolve-hit';

const KEY = 'drumcompanion.padMap';

export function loadPadMap(): PadMap | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw === null ? null : deserializePadMap(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function savePadMap(map: PadMap): void {
  localStorage.setItem(KEY, JSON.stringify(serializePadMap(map)));
}
