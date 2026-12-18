import type { PadHit, PadMap } from './pad-types';

export interface SetupStep {
  hit: PadHit;
  label: string;
  optional: boolean;
}

export const SETUP_STEPS: readonly SetupStep[] = [
  { hit: { piece: 'kick', zone: 'head' }, label: 'Hit your kick', optional: false },
  { hit: { piece: 'snare', zone: 'head' }, label: 'Hit the middle of your snare', optional: false },
  { hit: { piece: 'snare', zone: 'rim' }, label: 'Hit your snare rim', optional: true },
  { hit: { piece: 'hihat-closed', zone: 'head' }, label: 'Press the hi-hat pedal down and hit the hi-hat', optional: false },
  { hit: { piece: 'hihat-open', zone: 'head' }, label: 'Lift your foot and hit the hi-hat', optional: true },
  { hit: { piece: 'hihat-pedal', zone: 'head' }, label: 'Press the hi-hat pedal', optional: true },
  { hit: { piece: 'tom-high', zone: 'head' }, label: 'Hit tom 1, the left rack tom', optional: false },
  { hit: { piece: 'tom-mid', zone: 'head' }, label: 'Hit tom 2, the right rack tom', optional: false },
  { hit: { piece: 'tom-low', zone: 'head' }, label: 'Hit your floor tom', optional: false },
  { hit: { piece: 'crash', zone: 'head' }, label: 'Hit your crash', optional: false },
  { hit: { piece: 'crash', zone: 'edge' }, label: 'Hit the edge of your crash', optional: true },
  { hit: { piece: 'ride', zone: 'head' }, label: 'Hit your ride', optional: false },
  { hit: { piece: 'ride', zone: 'bell' }, label: 'Hit the bell of your ride', optional: true },
  { hit: { piece: 'ride', zone: 'edge' }, label: 'Hit the edge of your ride', optional: true },
];

export type SetupEvent =
  | { type: 'note'; note: number }
  | { type: 'control'; controller: number; value: number }
  | { type: 'redo' }
  | { type: 'skip' }
  | { type: 'back' }
  | { type: 'confirmDuplicate' };

export interface SetupState {
  index: number;
  assigned: Map<number, PadHit>;
  pending: { note: number; conflictWith: PadHit | null } | null;
  hihatController: number | null;
  hihatInverted: boolean;
  done: boolean;
  /** Last CC value seen during the hi-hat closed step. */
  closedValue: number | null;
  /** Last CC value seen during the hi-hat open step. */
  openValue: number | null;
}

const CLOSED_STEP = 3;
const OPEN_STEP = 4;

export function initialSetup(): SetupState {
  return {
    index: 0,
    assigned: new Map(),
    pending: null,
    hihatController: null,
    hihatInverted: false,
    done: false,
    closedValue: null,
    openValue: null,
  };
}

const sameHit = (a: PadHit, b: PadHit) => a.piece === b.piece && a.zone === b.zone;

function withDirection(s: SetupState): SetupState {
  let inverted = false;
  if (s.hihatController !== null && s.closedValue !== null) {
    inverted = s.openValue !== null ? s.closedValue > s.openValue : s.closedValue > 63;
  }
  return { ...s, hihatInverted: inverted };
}

function assign(state: SetupState, note: number): SetupState {
  const hit = SETUP_STEPS[state.index].hit;
  const assigned = new Map(state.assigned);
  for (const [n, h] of assigned) if (sameHit(h, hit)) assigned.delete(n);
  assigned.set(note, hit);
  return advance({ ...state, assigned, pending: null });
}

function advance(state: SetupState): SetupState {
  const index = Math.min(state.index + 1, SETUP_STEPS.length);
  return { ...state, index, done: index >= SETUP_STEPS.length };
}

export function reduceSetup(state: SetupState, event: SetupEvent): SetupState {
  if (state.done && event.type !== 'redo' && event.type !== 'back') return state;
  switch (event.type) {
    case 'note': {
      const existing = state.assigned.get(event.note);
      const hit = SETUP_STEPS[state.index].hit;
      if (existing && !sameHit(existing, hit)) {
        return { ...state, pending: { note: event.note, conflictWith: existing } };
      }
      return assign(state, event.note);
    }
    case 'confirmDuplicate':
      return state.pending ? assign(state, state.pending.note) : state;
    case 'skip':
      if (!SETUP_STEPS[state.index].optional) return state;
      return withDirection(advance({ ...state, pending: null }));
    case 'back':
      if (state.index === 0) return state;
      return { ...state, index: state.index - 1, pending: null, done: false };
    case 'redo': {
      if (state.index === 0) return state.pending ? { ...state, pending: null } : state;
      if (state.pending) return { ...state, pending: null };
      const index = state.index - 1;
      const hit = SETUP_STEPS[index].hit;
      const assigned = new Map(state.assigned);
      for (const [n, h] of assigned) if (sameHit(h, hit)) assigned.delete(n);
      const next: SetupState = { ...state, index, assigned, pending: null, done: false };
      if (index === CLOSED_STEP) next.closedValue = null;
      if (index === OPEN_STEP) next.openValue = null;
      if (next.closedValue === null && next.openValue === null) next.hihatController = null;
      return withDirection(next);
    }
    case 'control': {
      if (state.index !== CLOSED_STEP && state.index !== OPEN_STEP) return state;
      if (state.hihatController !== null && state.hihatController !== event.controller) return state;
      const prev = state.index === CLOSED_STEP ? state.closedValue : state.openValue;
      if (prev === event.value && state.hihatController === event.controller) return state;
      const next: SetupState = { ...state, hihatController: event.controller };
      if (state.index === CLOSED_STEP) next.closedValue = event.value;
      else next.openValue = event.value;
      return withDirection(next);
    }
  }
}

export function setupResult(state: SetupState): PadMap {
  return {
    notes: new Map(state.assigned),
    hihatController: state.hihatController,
    hihatInverted: state.hihatInverted,
  };
}
