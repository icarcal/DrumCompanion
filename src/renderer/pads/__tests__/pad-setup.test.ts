import { initialSetup, reduceSetup, setupResult, SETUP_STEPS, SetupState, SetupEvent } from '../pad-setup';

const run = (s: SetupState, ...evs: SetupEvent[]) => evs.reduce(reduceSetup, s);
const note = (n: number): SetupEvent => ({ type: 'note', note: n });

describe('pad-setup', () => {
  it('note assigns current step and advances', () => {
    const s = run(initialSetup(), note(36));
    expect(s.index).toBe(1);
    expect(s.assigned.get(36)).toEqual({ piece: 'kick', zone: 'head' });
  });

  it('skip only works on optional steps', () => {
    expect(run(initialSetup(), { type: 'skip' }).index).toBe(0);
    const s = run(initialSetup(), note(36), note(38), { type: 'skip' });
    expect(s.index).toBe(3);
  });

  it('redo removes previous assignment and goes back', () => {
    const s = run(initialSetup(), note(36), { type: 'redo' });
    expect(s.index).toBe(0);
    expect(s.assigned.size).toBe(0);
  });

  it('duplicate note waits for confirmation', () => {
    const s = run(initialSetup(), note(36), note(36));
    expect(s.index).toBe(1);
    expect(s.pending).toEqual({ note: 36, conflictWith: { piece: 'kick', zone: 'head' } });
  });

  it('confirmDuplicate assigns and advances', () => {
    const s = run(initialSetup(), note(36), note(36), { type: 'confirmDuplicate' });
    expect(s.index).toBe(2);
    expect(s.pending).toBeNull();
    expect(s.assigned.get(36)).toEqual({ piece: 'snare', zone: 'head' });
  });

  it('learns hi-hat controller and direction', () => {
    const toClosed = run(initialSetup(), note(36), note(38), { type: 'skip' });
    const s = run(
      toClosed,
      { type: 'control', controller: 4, value: 120 },
      note(42),
      { type: 'control', controller: 4, value: 10 },
    );
    expect(s.hihatController).toBe(4);
    expect(s.hihatInverted).toBe(true);
  });

  it('ignores other controllers and falls back without open step', () => {
    const toClosed = run(initialSetup(), note(36), note(38), { type: 'skip' });
    const s = run(
      toClosed,
      { type: 'control', controller: 4, value: 120 },
      { type: 'control', controller: 7, value: 0 },
      note(42),
      { type: 'skip' },
    );
    expect(s.hihatController).toBe(4);
    expect(s.hihatInverted).toBe(true);
    expect(run(initialSetup(), { type: 'control', controller: 4, value: 1 }).hihatController).toBeNull();
  });

  it('done after last step', () => {
    let s = initialSetup();
    SETUP_STEPS.forEach((_, i) => { s = reduceSetup(s, note(30 + i)); });
    expect(s.done).toBe(true);
  });

  it('setupResult builds PadMap', () => {
    const r = setupResult(run(initialSetup(), note(36)));
    expect(r.notes.get(36)).toEqual({ piece: 'kick', zone: 'head' });
    expect(r.hihatController).toBeNull();
    expect(r.hihatInverted).toBe(false);
  });
});
