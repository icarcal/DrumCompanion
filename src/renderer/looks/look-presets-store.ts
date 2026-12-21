import { parseKitLook, type KitLook } from '../scene/kit-look';
import { createNamedList, type NamedItem } from '../storage/named-list';
import { isObj } from '../../shared/parse';

/** A kit look saved by the user. */
export type UserLookPreset = NamedItem<'look', KitLook>;

export const lookPresets = createNamedList({
  valueKey: 'look',
  listKey: 'presets',
  idPrefix: 'l',
  format: 'drumcompanion-look',
  store: (look: KitLook): KitLook => parseKitLook(look),
  parse: (raw) => (isObj(raw) ? parseKitLook(raw) : null),
  limitNames: true,
  words: { item: 'look', value: 'look', file: 'kit look' },
});
