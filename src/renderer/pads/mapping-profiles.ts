import { NamedItem, createNamedList } from '../storage/named-list';
import { deserializePadMap, serializePadMap } from './pad-map-store';
import type { PadMap } from './pad-types';

export type MappingProfile = NamedItem<'padMap', unknown>;

export const mappingProfiles = createNamedList({
  valueKey: 'padMap',
  listKey: 'profiles',
  idPrefix: 'p',
  format: 'drumcompanion-mapping',
  store: (map: PadMap): unknown => serializePadMap(map),
  parse: (raw) => (deserializePadMap(raw) ? raw : null),
  limitNames: false,
  messages: {
    duplicate: 'A profile named "{name}" already exists.',
    notFound: 'Profile not found.',
    wrongFile: 'That file is not a DrumCompanion mapping.',
    noName: 'The mapping file has no name.',
    invalid: 'The mapping in that file is invalid.',
  },
});
