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

  describe('edge cases', () => {
    const skip: SetupEvent = { type: 'skip' };
    const redo: SetupEvent = { type: 'redo' };
    const cc = (value: number): SetupEvent => ({ type: 'control', controller: 4, value });
    const atClosed = () => run(initialSetup(), note(36), note(38), skip);

    it('back is a no-op at step 0 and removes no assignment', () => {
      const s0 = initialSetup();
      expect(reduceSetup(s0, { type: 'back' })).toBe(s0);
      const s = run(initialSetup(), note(36), { type: 'back' });
      expect(s.index).toBe(0);
      expect(s.assigned.size).toBe(1);
    });

    it('redo while a conflict is pending clears pending and stays on the step', () => {
      const s = run(initialSetup(), note(36), note(36), redo);
      expect(s.pending).toBeNull();
      expect(s.index).toBe(1);
      expect(s.assigned.get(36)).toEqual({ piece: 'kick', zone: 'head' });
    });

    it('redo on step 0 clears pending; with none it returns the same state', () => {
      const s0 = initialSetup();
      expect(reduceSetup(s0, redo)).toBe(s0);
      const pending: SetupState = { ...s0, pending: { note: 1, conflictWith: null } };
      expect(reduceSetup(pending, redo).pending).toBeNull();
    });

    it('redo after a skipped optional step keeps earlier assignments', () => {
      const s = run(initialSetup(), note(36), note(38), skip, redo);
      expect(s.index).toBe(2);
      expect(s.assigned.size).toBe(2);
    });

    it('redo clears closedValue/openValue and resets the controller', () => {
      let s = run(atClosed(), cc(120), note(42), cc(10));
      expect(s.openValue).toBe(10);
      s = reduceSetup(s, { type: 'back' }); // step 3
      s = run(s, note(42), redo); // at step 4 then redo -> step 3
      expect(s.index).toBe(3);
      expect(s.closedValue).toBeNull();
      expect(s.openValue).toBe(10);
      expect(s.hihatController).toBe(4); // open value still known
      const t = run(atClosed(), cc(120), note(42), redo); // open never seen
      expect(t.index).toBe(3);
      expect(t.closedValue).toBeNull();
      expect(t.hihatController).toBeNull();
      expect(t.hihatInverted).toBe(false);
    });

    it('re-hitting the same note for the same hit is no conflict and leaves no stale mapping', () => {
      const s = run(initialSetup(), note(36), { type: 'back' }, note(36));
      expect(s.pending).toBeNull();
      expect(s.index).toBe(1);
      const t = run(initialSetup(), note(36), { type: 'back' }, note(40));
      expect([...t.assigned.keys()]).toEqual([40]);
    });

    it('does not mutate the previous state or its Map', () => {
      const s0 = initialSetup();
      const s1 = reduceSetup(s0, note(36));
      const snap = [...s1.assigned.entries()];
      reduceSetup(s1, redo);
      reduceSetup(s1, note(36));
      expect(s0.assigned.size).toBe(0);
      expect(s0.index).toBe(0);
      expect([...s1.assigned.entries()]).toEqual(snap);
      expect(s1.index).toBe(1);
    });

    it('completes via skip on the last step', () => {
      let s = initialSetup();
      for (let i = 0; i < SETUP_STEPS.length - 1; i++) {
        s = reduceSetup(s, SETUP_STEPS[i].optional ? skip : note(30 + i));
      }
      expect(s.done).toBe(false);
      s = reduceSetup(s, skip);
      expect(s.done).toBe(true);
    });

    it('ignored events return the same state object', () => {
      const s = run(initialSetup(), note(36));
      expect(reduceSetup(s, cc(5))).toBe(s);
      expect(reduceSetup(s, skip)).toBe(s);
      expect(reduceSetup(s, { type: 'confirmDuplicate' })).toBe(s);
    });
  });
});
