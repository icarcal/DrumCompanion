import { MappingProfilesPanel } from '../mapping-profiles-panel';
import { mappingProfiles, MappingProfile } from '../../pads/mapping-profiles';
import { serializePadMap, deserializePadMap } from '../../pads/pad-map-store';
import type { PadMap } from '../../pads/pad-types';

const MAP: PadMap = { notes: new Map([[36, { piece: 'kick', zone: 'head' }]]), hihatController: 4, hihatInverted: false };
const MAP2: PadMap = { notes: new Map([[38, { piece: 'snare', zone: 'rim' }]]), hihatController: null, hihatInverted: true };

function seed(...names: string[]): MappingProfile[] {
  let list: MappingProfile[] = [];
  names.forEach((n, i) => {
    const r = mappingProfiles.add(list, n, i === 0 ? MAP : MAP2, 100 + i);
    if ('error' in r) throw new Error(r.error);
    list = r.list;
  });
  return list;
}

function setup(profiles: MappingProfile[] = [], current: PadMap = MAP2, activeId: string | null = null) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let map = current;
  const panel = new MappingProfilesPanel(container, profiles, () => map, () => 5000);
  panel.setActive(activeId);
  panel.render();
  const onChange = jest.fn();
  const onLoad = jest.fn();
  const onActiveChange = jest.fn();
  panel.onChange(onChange);
  panel.onLoad(onLoad);
  panel.onActiveChange(onActiveChange);
  return { container, panel, onChange, onLoad, onActiveChange, setMap: (m: PadMap) => (map = m) };
}

const q = <T extends HTMLElement>(c: HTMLElement, sel: string): T => c.querySelector<T>(sel)!;
const click = (c: HTMLElement, sel: string) => q(c, sel).click();
const select = (c: HTMLElement, value: string) => {
  const s = q<HTMLSelectElement>(c, 'select.profile-select');
  s.value = value;
  s.dispatchEvent(new Event('change'));
};
const typeName = (c: HTMLElement, value: string) => {
  const i = q<HTMLInputElement>(c, 'input.profile-name');
  i.value = value;
  i.dispatchEvent(new Event('input'));
};
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('MappingProfilesPanel', () => {
  it('lists profiles and disables selection-bound buttons when empty', () => {
    const { container } = setup();
    expect(q<HTMLSelectElement>(container, 'select.profile-select').options).toHaveLength(0);
    for (const c of ['load', 'update', 'rename', 'delete', 'export']) {
      expect(q<HTMLButtonElement>(container, `button.profile-${c}`).disabled).toBe(true);
    }
    expect(q<HTMLButtonElement>(container, 'button.profile-save-new').disabled).toBe(false);
  });

  it('save as new: inline name, adds, selects, activates, emits', () => {
    const { container, onChange, onActiveChange } = setup();
    click(container, 'button.profile-save-new');
    typeName(container, 'Stage');
    click(container, 'button.profile-confirm');
    const opts = Array.from(q<HTMLSelectElement>(container, 'select.profile-select').options);
    expect(opts.map((o) => o.textContent)).toEqual(['Stage']);
    const list: MappingProfile[] = onChange.mock.calls[0][0];
    expect(list[0]).toMatchObject({ name: 'Stage', savedAt: 5000, padMap: serializePadMap(MAP2) });
    expect(onActiveChange).toHaveBeenCalledWith(list[0].id);
    expect(container.querySelector('input.profile-name')).toBeNull();
  });

  it('save as new with empty or duplicate name shows an error and does not emit', () => {
    const { container, onChange } = setup(seed('Stage'));
    click(container, 'button.profile-save-new');
    click(container, 'button.profile-confirm');
    expect(q(container, '.profile-error').textContent).not.toBe('');
    typeName(container, 'stage');
    click(container, 'button.profile-confirm');
    expect(q(container, '.profile-error').textContent).toMatch(/already exists/);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('cancel closes the inline name field', () => {
    const { container } = setup();
    click(container, 'button.profile-save-new');
    click(container, 'button.profile-cancel');
    expect(container.querySelector('input.profile-name')).toBeNull();
  });

  it('Enter confirms and Escape cancels the name field', () => {
    const { container, onChange } = setup();
    click(container, 'button.profile-save-new');
    typeName(container, 'A');
    q(container, 'input.profile-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onChange).toHaveBeenCalledTimes(1);
    click(container, 'button.profile-save-new');
    q(container, 'input.profile-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(container.querySelector('input.profile-name')).toBeNull();
  });

  it('load calls onLoad with the deserialized map and marks it active', () => {
    const profiles = seed('A', 'B');
    const { container, onLoad, onActiveChange } = setup(profiles);
    select(container, profiles[1].id);
    click(container, 'button.profile-load');
    const [map, profile] = onLoad.mock.calls[0];
    expect(profile.id).toBe(profiles[1].id);
    expect(map).toEqual(deserializePadMap(profiles[1].padMap));
    expect(onActiveChange).toHaveBeenCalledWith(profiles[1].id);
  });

  it('update overwrites the selected profile with the current map', () => {
    const profiles = seed('A');
    const { container, onChange } = setup(profiles);
    click(container, 'button.profile-update');
    const list: MappingProfile[] = onChange.mock.calls[0][0];
    expect(list[0]).toMatchObject({ id: profiles[0].id, padMap: serializePadMap(MAP2), savedAt: 5000 });
  });

  it('rename: inline field prefilled, applies, rejects collisions', () => {
    const profiles = seed('A', 'B');
    const { container, onChange } = setup(profiles);
    select(container, profiles[0].id);
    click(container, 'button.profile-rename');
    expect(q<HTMLInputElement>(container, 'input.profile-name').value).toBe('A');
    typeName(container, 'b');
    click(container, 'button.profile-confirm');
    expect(onChange).not.toHaveBeenCalled();
    expect(q(container, '.profile-error').textContent).toMatch(/already exists/);
    typeName(container, 'Renamed');
    click(container, 'button.profile-confirm');
    expect(onChange.mock.calls[0][0].map((p: MappingProfile) => p.name)).toEqual(['Renamed', 'B']);
  });

  it('delete needs an inline confirm; No cancels, Yes deletes', () => {
    const profiles = seed('A', 'B');
    const { container, onChange, onActiveChange } = setup(profiles, MAP2, profiles[0].id);
    select(container, profiles[0].id);
    click(container, 'button.profile-delete');
    expect(onChange).not.toHaveBeenCalled();
    click(container, 'button.profile-delete-no');
    expect(container.querySelector('button.profile-delete-yes')).toBeNull();
    click(container, 'button.profile-delete');
    click(container, 'button.profile-delete-yes');
    expect(onChange.mock.calls[0][0].map((p: MappingProfile) => p.name)).toEqual(['B']);
    expect(onActiveChange).toHaveBeenCalledWith(null);
  });

  it('shows modified state for the active profile only', () => {
    const profiles = seed('A', 'B');
    const { container, panel } = setup(profiles, MAP2, profiles[0].id);
    expect(container.querySelector('.profile-modified')).toBeNull();
    panel.setModified(true);
    expect(q(container, '.profile-modified').textContent).toMatch(/modified/i);
    select(container, profiles[1].id);
    expect(container.querySelector('.profile-modified')).toBeNull();
    select(container, profiles[0].id);
    expect(q(container, '.profile-modified')).not.toBeNull();
  });

  it('update on the active profile clears modified', () => {
    const profiles = seed('A');
    const { container, panel } = setup(profiles, MAP2, profiles[0].id);
    panel.setModified(true);
    click(container, 'button.profile-update');
    expect(container.querySelector('.profile-modified')).toBeNull();
  });

  it('export downloads <name>.drumcompanion-mapping.json with the export format', async () => {
    const profiles = seed('My Kit');
    const { container } = setup(profiles);
    let blob: Blob | null = null;
    (URL as any).createObjectURL = jest.fn((b: Blob) => ((blob = b), 'blob:x'));
    (URL as any).revokeObjectURL = jest.fn();
    const anchors: HTMLAnchorElement[] = [];
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      anchors.push(this);
    };
    try {
      click(container, 'button.profile-export');
    } finally {
      HTMLAnchorElement.prototype.click = orig;
    }
    expect(anchors[0].download).toBe('My Kit.drumcompanion-mapping.json');
    const text = await new Promise<string>((res) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.readAsText(blob!);
    });
    expect(JSON.parse(text)).toEqual(mappingProfiles.toFile(profiles[0]));
  });

  function importFile(container: HTMLElement, text: string): Promise<unknown> {
    const input = q<HTMLInputElement>(container, 'input.profile-import-file');
    Object.defineProperty(input, 'files', { value: [{ text: async () => text }], configurable: true });
    input.dispatchEvent(new Event('change'));
    return flush();
  }

  it('import adds a valid profile and selects it (renaming on collision)', async () => {
    const profiles = seed('Mine');
    const { container, onChange } = setup(profiles);
    await importFile(container, JSON.stringify(mappingProfiles.toFile(profiles[0])));
    const list: MappingProfile[] = onChange.mock.calls[0][0];
    expect(list.map((p) => p.name)).toEqual(['Mine', 'Mine (2)']);
    expect(q<HTMLSelectElement>(container, 'select.profile-select').value).toBe(list[1].id);
  });

  it('import of a long colliding name keeps the counter inside the length limit', async () => {
    const profiles = seed('M'.repeat(59));
    const { container, onChange } = setup(profiles);
    await importFile(container, JSON.stringify(mappingProfiles.toFile(profiles[0])));
    expect(onChange).toHaveBeenCalled();
    const list: MappingProfile[] = onChange.mock.calls[0][0];
    expect(list).toHaveLength(2);
    expect(list[1].name.endsWith(' (2)')).toBe(true);
    expect(list[1].name.length).toBeLessThanOrEqual(60);
  });

  it('import clicks the hidden file input from the Import button', () => {
    const { container } = setup();
    const input = q<HTMLInputElement>(container, 'input.profile-import-file');
    input.click = jest.fn();
    click(container, 'button.profile-import');
    expect(input.click).toHaveBeenCalled();
  });

  it('import of an invalid file shows an error and changes nothing', async () => {
    const { container, onChange } = setup(seed('A'));
    await importFile(container, '{"nope":1}');
    expect(q(container, '.profile-error').textContent).not.toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('import of an unreadable file shows an error', async () => {
    const { container, onChange } = setup();
    const input = q<HTMLInputElement>(container, 'input.profile-import-file');
    Object.defineProperty(input, 'files', { value: [{ text: async () => { throw new Error('x'); } }], configurable: true });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(q(container, '.profile-error').textContent).not.toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('setModified re-renders only when the state changes', () => {
    const profiles = seed('A');
    const { container, panel } = setup(profiles, MAP2, profiles[0].id);
    panel.setModified(true);
    const node = q(container, '.mapping-profiles');
    panel.setModified(true);
    expect(q(container, '.mapping-profiles')).toBe(node);
    panel.setModified(false);
    expect(q(container, '.mapping-profiles')).not.toBe(node);
  });

  it('keeps focus and caret in the name field across a re-render', () => {
    const profiles = seed('A');
    const { container, panel } = setup(profiles, MAP2, profiles[0].id);
    click(container, 'button.profile-save-new');
    const input = q<HTMLInputElement>(container, 'input.profile-name');
    input.value = 'Hello';
    input.dispatchEvent(new Event('input'));
    input.setSelectionRange(2, 2);
    panel.setModified(true);
    const after = q<HTMLInputElement>(container, 'input.profile-name');
    expect(document.activeElement).toBe(after);
    expect(after.value).toBe('Hello');
    expect(after.selectionStart).toBe(2);
  });

  it('shows a notice line and clears it', () => {
    const { container, panel } = setup();
    panel.setNotice('Some saved profiles could not be read; a backup was kept.');
    expect(q(container, '.profile-notice').textContent).toMatch(/backup was kept/);
    panel.setNotice(null);
    expect(container.querySelector('.profile-notice')).toBeNull();
  });

  it('locked mode: message shown, save/update/rename/delete/import disabled', () => {
    const profiles = seed('A');
    const { container, panel } = setup(profiles);
    panel.setLocked('Profiles could not be loaded');
    expect(q(container, '.profile-notice').textContent).toBe('Profiles could not be loaded');
    for (const c of ['save-new', 'update', 'rename', 'delete', 'import']) {
      expect(q<HTMLButtonElement>(container, `button.profile-${c}`).disabled).toBe(true);
    }
  });
});
