import { NamedItem, createNamedList } from '../storage/named-list';
import { deserializePadMap, serializePadMap } from './pad-map-store';
import type { PadMap } from './pad-types';

/** A named, saved pad mapping. `padMap` is the output of `serializePadMap`. */
export type MappingProfile = NamedItem<'padMap', unknown>;

export const mappingProfiles = createNamedList({
  valueKey: 'padMap',
  listKey: 'profiles',
  idPrefix: 'p',
  format: 'drumcompanion-mapping',
  store: (map: PadMap): unknown => serializePadMap(map),
  parse: (raw) => (deserializePadMap(raw) ? raw : null),
  limitNames: false,
  words: { item: 'profile', value: 'mapping', file: 'mapping' },
});
