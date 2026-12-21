import { parseKitLook, type KitLook } from '../scene/kit-look';
import { createNamedList, type NamedItem } from '../storage/named-list';
import { isObj } from '../../shared/parse';

export type UserLookPreset = NamedItem<'look', KitLook>;

export const lookPresets = createNamedList({
  valueKey: 'look',
  listKey: 'presets',
  idPrefix: 'l',
  format: 'drumcompanion-look',
  store: (look: KitLook): KitLook => parseKitLook(look),
  parse: (raw) => (isObj(raw) ? parseKitLook(raw) : null),
  limitNames: true,
  messages: {
    duplicate: 'A look named "{name}" already exists.',
    notFound: 'Look not found.',
    wrongFile: 'That file is not a DrumCompanion kit look.',
    noName: 'The look file has no name.',
    invalid: 'The look in that file is invalid.',
  },
});
