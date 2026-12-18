import { KitCustomizer, type CustomizerScene } from '../kit-customizer';
import { SettingsPanel } from '../settings-panel';
import { DeviceSelector } from '../device-selector';
import { MappingEditor } from '../mapping-editor';
import { GM_DRUM_MAP } from '../../drums/drum-map';
import { DEFAULT_LOOK, parseKitLook, type KitLook, type LayoutPiece } from '../../scene/kit-look';
import { BUILT_IN_PRESETS } from '../../scene/kit-look-presets';
import { LOOK_EXPORT_FORMAT, type UserLookPreset } from '../../looks/look-presets-store';
import { LookHistory } from '../customizer/look-history';

class FakeScene implements CustomizerScene {
  looks: KitLook[] = [];
  highlights: (string | null)[] = [];
  pick: LayoutPiece | null = null;
  picks: [number, number][] = [];
  applyLook(look: KitLook): void {
    this.looks.push(look);
  }
  pickPiece(x: number, y: number): LayoutPiece | null {
    this.picks.push([x, y]);
    return this.pick;
  }
  highlight(piece: string | null): void {
    this.highlights.push(piece);
  }
  last(): KitLook {
    return this.looks[this.looks.length - 1];
  }
}

let root: HTMLElement;
let canvasHost: HTMLElement;
let outside: HTMLElement;
let scene: FakeScene;
let kc: KitCustomizer;
let changes: KitLook[];

function make(look: KitLook = parseKitLook(DEFAULT_LOOK), presets: UserLookPreset[] = []): KitCustomizer {
  const c = new KitCustomizer({ root, canvasHost, scene, look, presets, now: () => 42 });
  c.onLookChange((l) => changes.push(l));
  return c;
}

const q = <T extends Element = HTMLElement>(sel: string): T => {
  const e = root.querySelector<T>(sel);
  if (!e) throw new Error(`missing ${sel}`);
  return e;
};
const fields = (): string[] => [...root.querySelectorAll<HTMLElement>('.kc-body [data-field]')].map((e) => e.dataset.field as string);
const tab = (id: string): void => q<HTMLButtonElement>(`.kc-tab[data-tab="${id}"]`).click();
const input = (sel: string): HTMLInputElement => q<HTMLInputElement>(`.kc-body input[data-field="${sel}"]`);
function fire(el: HTMLInputElement, value: string, type: 'input' | 'change'): void {
  el.value = value;
  el.dispatchEvent(new Event(type, { bubbles: true }));
}
const segBtn = (field: string, value: string): HTMLButtonElement => q<HTMLButtonElement>(`.kc-body .kc-seg[data-field="${field}"] [data-value="${value}"]`);
function pointer(target: Element, type: string, x: number, y: number): void {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  target.dispatchEvent(e);
}

beforeEach(() => {
  document.body.innerHTML = '';
  root = document.createElement('div');
  canvasHost = document.createElement('div');
  canvasHost.appendChild(document.createElement('canvas'));
  outside = document.createElement('div');
  document.body.append(root, canvasHost, outside);
  scene = new FakeScene();
  changes = [];
  kc = make();
});
afterEach(() => kc.destroy());

describe('drawer', () => {
  it('adds a Customize button and a closed drawer', () => {
    expect(q('.kc-toggle').textContent).toContain('Customize');
    expect(kc.isOpen()).toBe(false);
    q<HTMLButtonElement>('.kc-toggle').click();
    expect(kc.isOpen()).toBe(true);
    expect(q('.kc-drawer').classList.contains('open')).toBe(true);
    q<HTMLButtonElement>('.kc-toggle').click();
    expect(kc.isOpen()).toBe(false);
  });
  it('closes on an outside pointerdown and on Escape, not on drawer or canvas pointerdown', () => {
    kc.show();
    pointer(q('.kc-body'), 'pointerdown', 1, 1);
    pointer(canvasHost.firstElementChild as Element, 'pointerdown', 1, 1);
    expect(kc.isOpen()).toBe(true);
    pointer(outside, 'pointerdown', 1, 1);
    expect(kc.isOpen()).toBe(false);
    kc.show();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(kc.isOpen()).toBe(false);
  });
  it('has the seven tabs', () => {
    expect([...root.querySelectorAll('.kc-tab')].map((t) => t.textContent)).toEqual([
      'Drums', 'Heads & cymbals', 'Hardware', 'Kick logo', 'Stage', 'Layout', 'Presets',
    ]);
  });
});

describe('tabs render a control for every field', () => {
  it('Drums', () => {
    const f = fields();
    for (const k of ['shells.finish', 'shells.color', 'shells.color2', 'shells.hoop', 'snareShell']) expect(f).toContain(k);
    for (const d of ['kick', 'snare', 'tom-high', 'tom-mid', 'tom-low']) {
      expect(root.querySelector(`.kc-drum-card[data-drum="${d}"]`)).not.toBeNull();
      for (const k of ['finish', 'color', 'color2', 'hoop']) expect(f).toContain(`override.${d}.${k}`);
    }
  });
  it('Heads & cymbals', () => {
    tab('heads');
    expect(fields()).toEqual(expect.arrayContaining(['heads.type', 'heads.color', 'cymbals.tone', 'cymbals.tint']));
  });
  it('Hardware', () => {
    tab('hardware');
    expect([...root.querySelectorAll<HTMLElement>('.kc-hw-card')].map((c) => c.dataset.value)).toEqual(['chrome', 'black', 'gold', 'nickel']);
  });
  it('Kick logo', () => {
    tab('logo');
    expect(fields()).toEqual(
      expect.arrayContaining(['kickLogo.show', 'kickLogo.title', 'kickLogo.subtitle', 'kickLogo.textColor', 'kickLogo.ringColor', 'kickLogo.accentColor', 'kickLogo.headColor', 'kickLogo.port']),
    );
    expect(input('kickLogo.title').value).toBe('Drum');
  });
  it('Stage', () => {
    tab('stage');
    expect(fields()).toEqual(
      expect.arrayContaining(['stage.rugPattern', 'stage.rugColor', 'stage.floor', 'stage.background', 'stage.lightLeft', 'stage.lightRight', 'stage.brightness']),
    );
    expect(q('.kc-row[data-field="stage.brightness"] output').textContent).toBe('100%');
  });
  it('Layout', () => {
    tab('layout');
    expect(fields()).toEqual(expect.arrayContaining(['piece', 'layout.visible', 'layout.x', 'layout.y', 'layout.z', 'layout.scale', 'layout.rotY']));
    expect(root.querySelectorAll('.kc-chip')).toHaveLength(9);
  });
  it('Presets', () => {
    tab('presets');
    expect([...root.querySelectorAll<HTMLElement>('.kc-preset-card')].map((c) => c.dataset.preset)).toEqual(BUILT_IN_PRESETS.map((p) => p.id));
    expect(q('.kc-preset-card[data-preset="classic-red-sparkle"]').classList.contains('active')).toBe(true);
  });
});

describe('live edits', () => {
  it('a color drag applies every step and reports the change', () => {
    fire(input('shells.color'), '#112233', 'input');
    expect(scene.last().shells.color).toBe('#112233');
    fire(input('shells.color'), '#223344', 'input');
    expect(scene.last().shells.color).toBe('#223344');
    expect(changes[changes.length - 1].shells.color).toBe('#223344');
    expect(q('.kc-row[data-field="shells.color"] .kc-hex').textContent).toBe('#223344');
  });
  it('segmented buttons, switches and text change the look', () => {
    segBtn('shells.finish', 'wood').click();
    expect(scene.last().shells.finish).toBe('wood');
    expect(segBtn('shells.finish', 'wood').classList.contains('on')).toBe(true);
    tab('logo');
    q<HTMLButtonElement>('.kc-switch[data-field="kickLogo.port"]').click();
    expect(scene.last().kickLogo.port).toBe(false);
    fire(input('kickLogo.title'), 'Thunder', 'input');
    expect(scene.last().kickLogo.title).toBe('Thunder');
    tab('hardware');
    q<HTMLButtonElement>('.kc-hw-card[data-value="gold"]').click();
    expect(scene.last().hardware).toBe('gold');
  });
  it('a custom head or cymbal color switches the type to custom', () => {
    tab('heads');
    fire(input('heads.color'), '#445566', 'change');
    expect(scene.last().heads).toEqual({ type: 'custom', color: '#445566' });
    fire(input('cymbals.tint'), '#665544', 'change');
    expect(scene.last().cymbals).toEqual({ tone: 'custom', tint: '#665544' });
    expect(segBtn('cymbals.tone', 'custom').classList.contains('on')).toBe(true);
  });
  it('sliders show live readouts', () => {
    tab('stage');
    fire(input('stage.brightness'), '0.8', 'input');
    expect(scene.last().stage.brightness).toBe(0.8);
    expect(q('.kc-row[data-field="stage.brightness"] output').textContent).toBe('80%');
  });
});

describe('undo and reset', () => {
  it('a whole slider drag is one undo step', () => {
    tab('stage');
    const b = input('stage.brightness');
    fire(b, '0.9', 'input');
    fire(b, '0.8', 'input');
    fire(b, '0.7', 'input');
    fire(b, '0.7', 'change');
    segBtn('stage.floor', 'concrete').click();
    expect(kc.getLook().stage).toMatchObject({ brightness: 0.7, floor: 'concrete' });
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook().stage).toMatchObject({ brightness: 0.7, floor: 'wood' });
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook().stage.brightness).toBe(1);
    expect(scene.last().stage.brightness).toBe(1);
    expect(input('stage.brightness').value).toBe('1');
    expect(q<HTMLButtonElement>('.kc-undo').disabled).toBe(true);
  });
  it('a color drag that never fires change does not swallow the next click', () => {
    fire(input('shells.color'), '#111111', 'input');
    segBtn('shells.finish', 'gloss').click();
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook().shells).toMatchObject({ color: '#111111', finish: 'sparkle' });
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook().shells.color).toBe(DEFAULT_LOOK.shells.color);
  });
  it('blur ends a continuous gesture', () => {
    const c = input('shells.color');
    fire(c, '#111111', 'input');
    c.dispatchEvent(new Event('blur'));
    fire(c, '#222222', 'input');
    c.dispatchEvent(new Event('blur'));
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook().shells.color).toBe('#111111');
  });
  it('keeps at most 30 steps', () => {
    const h = new LookHistory();
    for (let i = 0; i < 40; i++) {
      h.begin(parseKitLook(DEFAULT_LOOK));
      h.end();
    }
    expect(h.size()).toBe(30);
  });
  it('reset restores the default and can be undone', () => {
    segBtn('shells.finish', 'pearl').click();
    q<HTMLButtonElement>('.kc-reset').click();
    expect(kc.getLook()).toEqual(parseKitLook(DEFAULT_LOOK));
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook().shells.finish).toBe('pearl');
  });
  it('Ctrl+Z undoes while open', () => {
    kc.show();
    segBtn('shells.finish', 'satin').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    expect(kc.getLook().shells.finish).toBe('sparkle');
  });
});

describe('per-drum overrides', () => {
  const card = (d: string): HTMLElement => q(`.kc-drum-card[data-drum="${d}"]`);
  const mode = (d: string, v: 'kit' | 'custom'): HTMLButtonElement => card(d).querySelector<HTMLButtonElement>(`.kc-drum-head [data-value="${v}"]`) as HTMLButtonElement;

  it('the default kick counts as "Use kit finish" and keeps its painted hoops', () => {
    expect(mode('kick', 'kit').classList.contains('on')).toBe(true);
    expect(kc.getLook().shellOverrides.kick).toEqual({ hoop: 'shell' });
  });
  it('Custom gives the drum its own shell; Use kit finish goes back to the default override', () => {
    mode('snare', 'custom').click();
    expect(kc.getLook().shellOverrides.snare).toEqual(kc.getLook().shells);
    fire(input('override.snare.color'), '#00ff00', 'change');
    expect(scene.last().shellOverrides.snare?.color).toBe('#00ff00');
    expect(scene.last().shells.color).toBe(DEFAULT_LOOK.shells.color);
    mode('snare', 'kit').click();
    expect(kc.getLook().shellOverrides.snare).toBeUndefined();

    mode('kick', 'custom').click();
    segBtn('override.kick.hoop', 'chrome').click();
    expect(kc.getLook().shellOverrides.kick?.hoop).toBe('chrome');
    mode('kick', 'kit').click();
    expect(kc.getLook().shellOverrides.kick).toEqual({ hoop: 'shell' });
  });
  it('Reset this piece on the kick restores its layout and default override', () => {
    mode('kick', 'custom').click();
    segBtn('override.kick.hoop', 'chrome').click();
    tab('layout');
    fire(input('layout.scale'), '1.2', 'change');
    q<HTMLButtonElement>('.kc-reset-piece').click();
    expect(kc.getLook().layout.kick).toEqual(DEFAULT_LOOK.layout.kick);
    expect(kc.getLook().shellOverrides.kick).toEqual({ hoop: 'shell' });
  });
});

describe('layout and canvas selection', () => {
  it('a canvas click picks a piece, switches to Layout and highlights it', () => {
    kc.show();
    scene.pick = 'crash';
    const canvas = canvasHost.firstElementChild as Element;
    pointer(canvas, 'pointerdown', 100, 50);
    pointer(canvas, 'pointerup', 102, 51);
    expect(scene.picks).toEqual([[102, 51]]);
    expect(kc.activeTab()).toBe('layout');
    expect(kc.selectedPiece()).toBe('crash');
    expect(q('.kc-chip.on').textContent).toBe('Crash');
    expect(scene.highlights).toEqual(['crash']);
    fire(input('layout.x'), '0.5', 'change');
    expect(scene.last().layout.crash.x).toBe(0.5);
    kc.close();
    expect(scene.highlights).toEqual(['crash', null]);
  });
  it('maps the hi-hat to a drum id and does not pick on drags or while closed', () => {
    scene.pick = 'hihat';
    const canvas = canvasHost.firstElementChild as Element;
    pointer(canvas, 'pointerdown', 10, 10);
    pointer(canvas, 'pointerup', 10, 10);
    expect(scene.picks).toHaveLength(0);
    kc.show();
    pointer(canvas, 'pointerdown', 10, 10);
    pointer(canvas, 'pointerup', 60, 10);
    expect(scene.picks).toHaveLength(0);
    pointer(canvas, 'pointerdown', 10, 10);
    pointer(canvas, 'pointerup', 10, 10);
    expect(scene.highlights).toEqual(['hihat-closed']);
  });
  it('marks the picked drum in the Drums tab', () => {
    kc.show();
    scene.pick = 'tom-mid';
    const canvas = canvasHost.firstElementChild as Element;
    pointer(canvas, 'pointerdown', 1, 1);
    pointer(canvas, 'pointerup', 1, 1);
    tab('drums');
    expect(q('.kc-drum-card.selected').dataset.drum).toBe('tom-mid');
  });
  it('does not highlight a hidden piece picked from the list', () => {
    kc.show();
    tab('layout');
    q<HTMLButtonElement>('.kc-chip[data-value="ride"]').click();
    q<HTMLButtonElement>('.kc-switch[data-field="layout.visible"]').click();
    expect(scene.last().layout.ride.visible).toBe(false);
    expect(scene.highlights).toEqual(['ride', null]);
    q<HTMLButtonElement>('.kc-chip[data-value="snare"]').click();
    q<HTMLButtonElement>('.kc-chip[data-value="ride"]').click();
    expect(scene.highlights).toEqual(['ride', null, 'snare', null]);
    expect(q('.kc-chip[data-value="ride"]').classList.contains('hidden-piece')).toBe(true);
  });
});

describe('Settings', () => {
  it('opening Settings closes the drawer and opening the drawer closes Settings', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const settings = new SettingsPanel(host, new DeviceSelector(document.createElement('div')), document.createElement('div'), new MappingEditor(document.createElement('div'), GM_DRUM_MAP));
    settings.onOpen(() => kc.close());
    kc.onOpen(() => settings.close());
    kc.show();
    settings.open();
    expect(kc.isOpen()).toBe(false);
    kc.show();
    expect(settings.isVisible()).toBe(false);
    // The gear click itself is outside the drawer too.
    pointer(host.querySelector('.settings-toggle') as Element, 'pointerdown', 0, 0);
    expect(kc.isOpen()).toBe(false);
    settings.destroy();
  });
});

describe('presets', () => {
  let saved: UserLookPreset[][];
  beforeEach(() => {
    saved = [];
    kc.onPresetsChange((l) => saved.push(l));
    tab('presets');
  });
  const click = (sel: string): void => q<HTMLButtonElement>(sel).click();
  const typeName = (name: string): void => {
    const i = q<HTMLInputElement>('input.kc-preset-name');
    i.value = name;
    i.dispatchEvent(new Event('input'));
  };

  it('applies a built-in preset as a copy and leaves BUILT_IN_PRESETS unchanged', () => {
    const before = JSON.stringify(BUILT_IN_PRESETS);
    click('.kc-preset-card[data-preset="natural-wood"]');
    expect(scene.last()).toEqual(BUILT_IN_PRESETS[2].look);
    expect(q('.kc-preset-card[data-preset="natural-wood"]').classList.contains('active')).toBe(true);
    tab('drums');
    fire(input('shells.color'), '#010203', 'change');
    segBtn('shells.finish', 'pearl').click();
    expect(JSON.stringify(BUILT_IN_PRESETS)).toBe(before);
    tab('presets');
    expect(root.querySelector('.kc-preset-card.active')).toBeNull();
    q<HTMLButtonElement>('.kc-undo').click();
    q<HTMLButtonElement>('.kc-undo').click();
    expect(kc.getLook()).toEqual(BUILT_IN_PRESETS[2].look);
  });
  it('saves, renames, updates and deletes with inline confirm', () => {
    click('.kc-save-new');
    typeName('Gig night');
    click('.kc-name-ok');
    expect(saved).toHaveLength(1);
    expect(saved[0][0]).toMatchObject({ name: 'Gig night', savedAt: 42 });
    expect(q('.kc-user-row.selected').textContent).toContain('Gig night');

    click('.kc-save-new');
    typeName('gig NIGHT');
    click('.kc-name-ok');
    expect(q('.kc-error').textContent).toMatch(/already exists/);
    click('.kc-name-cancel');

    click('.kc-rename');
    typeName('Gig');
    q<HTMLInputElement>('input.kc-preset-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(saved[saved.length - 1][0].name).toBe('Gig');

    kc.reset();
    click('.kc-update');
    expect(saved[saved.length - 1][0].look).toEqual(parseKitLook(DEFAULT_LOOK));

    click('.kc-delete');
    expect(q('.kc-confirm').textContent).toContain('Delete "Gig"?');
    click('.kc-delete-yes');
    expect(saved[saved.length - 1]).toEqual([]);
  });
  it('clicking a saved look applies a copy of it', () => {
    kc.destroy();
    const look = parseKitLook({ shells: { color: '#0000ff' } });
    kc = make(parseKitLook(DEFAULT_LOOK), [{ id: 'a', name: 'Blue', look, savedAt: 1 }]);
    tab('presets');
    click('.kc-user-row[data-id="a"]');
    expect(kc.getLook().shells.color).toBe('#0000ff');
    tab('drums');
    fire(input('shells.color'), '#ff0000', 'change');
    expect(look.shells.color).toBe('#0000ff');
  });
  it('exports the selected look as a JSON download', async () => {
    click('.kc-save-new');
    typeName('Out');
    click('.kc-name-ok');
    let blob: Blob | null = null;
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b: Blob) => {
      blob = b;
      return 'blob:x';
    };
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
    const clicks: string[] = [];
    const spy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    });
    click('.kc-export');
    spy.mockRestore();
    expect(clicks).toEqual(['Out.drumcompanion-look.json']);
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsText(blob as unknown as Blob);
    });
    expect(JSON.parse(text)).toMatchObject({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'Out' });
  });
  it('imports a look file, applies it and keeps names unique', async () => {
    click('.kc-save-new');
    typeName('Imported');
    click('.kc-name-ok');
    const file = q<HTMLInputElement>('.kc-import-file');
    const text = JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: 'imported', look: { hardware: 'gold' } });
    Object.defineProperty(file, 'files', { value: [{ text: async () => text }] });
    file.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 0));
    expect(saved[saved.length - 1].map((p) => p.name)).toEqual(['Imported', 'imported (2)']);
    expect(kc.getLook().hardware).toBe('gold');
  });
  it('imports a long colliding name with the counter inside the length limit', async () => {
    const long = 'N'.repeat(59);
    click('.kc-save-new');
    typeName(long);
    click('.kc-name-ok');
    const file = q<HTMLInputElement>('.kc-import-file');
    Object.defineProperty(file, 'files', { value: [{ text: async () => JSON.stringify({ format: LOOK_EXPORT_FORMAT, version: 1, name: long, look: {} }) }] });
    file.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 0));
    expect(root.querySelector('.kc-error')).toBeNull();
    const names = saved[saved.length - 1].map((p) => p.name);
    expect(names).toHaveLength(2);
    expect(names[1].endsWith(' (2)')).toBe(true);
    expect(names[1].length).toBeLessThanOrEqual(60);
  });
  it('shows an import error', async () => {
    const file = q<HTMLInputElement>('.kc-import-file');
    Object.defineProperty(file, 'files', { value: [{ text: async () => '{"format":"nope"}' }] });
    file.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 0));
    expect(q('.kc-error').textContent).toMatch(/not a DrumCompanion kit look/);
  });
  it('locked: writes are disabled', () => {
    kc.setPresetsLocked('Saved looks could not be loaded');
    expect(q('.kc-notice').textContent).toContain('could not be loaded');
    expect(q<HTMLButtonElement>('.kc-save-new').disabled).toBe(true);
    expect(q<HTMLButtonElement>('.kc-import').disabled).toBe(true);
  });
});
