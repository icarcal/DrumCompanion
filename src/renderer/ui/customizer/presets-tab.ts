import type { KitLook } from '../../scene/kit-look';
import { BUILT_IN_PRESETS } from '../../scene/kit-look-presets';
import { lookPresets, type UserLookPreset } from '../../looks/look-presets-store';
import { MAX_NAME_LENGTH, uniqueName } from '../../storage/named-list';
import { downloadJson, jsonFileInput } from '../json-file';
import { section } from './controls';
import { button, el } from '../dom';

type Mode = 'idle' | 'save' | 'rename' | 'delete';

const key = (look: KitLook): string => JSON.stringify(look);

function swatches(look: KitLook, className: string): HTMLElement {
  const strip = el('span', className);
  for (const c of [look.shells.color, look.shells.color2, look.kickLogo.ringColor, look.stage.rugColor, look.stage.lightLeft, look.stage.lightRight]) {
    const s = el('span', 'kc-swatch');
    s.style.background = c;
    strip.appendChild(s);
  }
  return strip;
}

/** The Presets tab: built-in looks plus the user's saved looks (save, update, rename, delete, export, import). */
export class PresetsTab {
  private presets: UserLookPreset[];
  private selectedId: string | null = null;
  private mode: Mode = 'idle';
  private nameDraft = '';
  private error = '';
  private notice: string | null = null;
  private locked = false;
  private root: HTMLElement = el('div', 'kc-tab-body kc-presets');
  private changeCb: ((presets: UserLookPreset[]) => void) | null = null;

  constructor(
    presets: UserLookPreset[],
    private readonly current: () => KitLook,
    private readonly apply: (look: KitLook) => void,
    private readonly now: () => number = Date.now,
  ) {
    this.presets = presets.slice();
  }

  onChange(cb: (presets: UserLookPreset[]) => void): void {
    this.changeCb = cb;
  }

  list(): UserLookPreset[] {
    return this.presets.slice();
  }

  setNotice(text: string | null): void {
    this.notice = text;
    this.render();
  }

  /** Stored looks could not be read: show why and disable every write. */
  setLocked(message: string): void {
    this.locked = true;
    this.notice = message;
    this.mode = 'idle';
    this.render();
  }

  element(): HTMLElement {
    this.render();
    return this.root;
  }

  /** Marks the cards whose look is the one shown. */
  syncActive(look: KitLook): void {
    const k = key(look);
    for (const card of this.root.querySelectorAll<HTMLElement>('[data-look-key]')) card.classList.toggle('active', card.dataset.lookKey === k);
  }

  private commit(presets: UserLookPreset[]): void {
    this.presets = presets;
    this.changeCb?.(presets.slice());
  }

  render(): void {
    const input = this.root.querySelector<HTMLInputElement>('input.kc-preset-name');
    const refocus = input !== null && document.activeElement === input;
    this.root.replaceChildren(this.builtIns(), this.userLooks());
    if (refocus) this.root.querySelector<HTMLInputElement>('input.kc-preset-name')?.focus();
    this.syncActive(this.current());
  }

  private builtIns(): HTMLElement {
    const s = section('Built-in looks');
    const grid = el('div', 'kc-preset-grid');
    for (const p of BUILT_IN_PRESETS) {
      const card = button('kc-preset-card', '', () => this.apply(p.look));
      card.dataset.preset = p.id;
      card.dataset.lookKey = key(p.look);
      card.append(swatches(p.look, 'kc-swatches'), el('span', 'kc-preset-name-label', p.name));
      grid.appendChild(card);
    }
    s.appendChild(grid);
    return s;
  }

  private userLooks(): HTMLElement {
    const s = section('Your looks');
    if (this.notice) s.appendChild(el('p', 'kc-notice', this.notice));
    const list = el('div', 'kc-user-list');
    if (this.presets.length === 0) list.appendChild(el('p', 'kc-empty', 'No saved looks yet. Save the current look to keep it.'));
    for (const p of this.presets) {
      const row = button('kc-user-row', '', () => {
        this.selectedId = p.id;
        this.mode = 'idle';
        this.error = '';
        this.apply(p.look);
        this.render();
      });
      row.dataset.id = p.id;
      row.dataset.lookKey = key(p.look);
      row.classList.toggle('selected', p.id === this.selectedId);
      row.append(swatches(p.look, 'kc-swatches kc-swatches-mini'), el('span', 'kc-user-name', p.name));
      list.appendChild(row);
    }
    s.appendChild(list);

    const sel = this.presets.find((p) => p.id === this.selectedId);
    const lock = this.locked;
    const bar = el('div', 'kc-actions kc-preset-actions');
    const b = (cls: string, label: string, disabled: boolean, fn: () => void): HTMLButtonElement => {
      const x = button(`kc-btn ${cls}`, label, fn);
      x.disabled = disabled;
      return x;
    };
    bar.append(
      b('kc-btn-primary kc-save-new', 'Save as new', lock, () => this.startMode('save', uniqueName(this.presets, 'My look'))),
      b('kc-update', 'Update', !sel || lock, () => this.doUpdate()),
      b('kc-rename', 'Rename', !sel || lock, () => this.startMode('rename', sel?.name ?? '')),
      b('kc-delete', 'Delete', !sel || lock, () => this.startMode('delete', '')),
      b('kc-export', 'Export', !sel, () => this.doExport()),
      b('kc-import', 'Import', lock, () => file.click()),
    );
    const file = jsonFileInput('kc-import-file', (text) => this.doImport(text));
    s.append(bar, file);

    if (this.mode === 'save' || this.mode === 'rename') s.appendChild(this.nameRow());
    if (this.mode === 'delete' && sel) {
      const row = el('div', 'kc-confirm');
      row.append(
        el('span', '', `Delete "${sel.name}"?`),
        button('kc-btn kc-btn-danger kc-delete-yes', 'Delete', () => this.confirmDelete(sel.id)),
        button('kc-btn kc-delete-no', 'Cancel', () => this.cancel()),
      );
      s.appendChild(row);
    }
    if (this.error) s.appendChild(el('p', 'kc-error', this.error));
    return s;
  }

  private nameRow(): HTMLElement {
    const row = el('div', 'kc-confirm kc-name-row');
    const input = el('input', 'kc-text kc-preset-name');
    input.type = 'text';
    input.maxLength = MAX_NAME_LENGTH;
    input.placeholder = 'Look name';
    input.value = this.nameDraft;
    input.addEventListener('input', () => (this.nameDraft = input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.confirmName();
      else if (e.key === 'Escape') {
        e.stopPropagation(); // cancel the edit, keep the drawer open
        this.cancel();
      }
    });
    row.append(
      input,
      button('kc-btn kc-btn-primary kc-name-ok', this.mode === 'save' ? 'Save' : 'Rename', () => this.confirmName()),
      button('kc-btn kc-name-cancel', 'Cancel', () => this.cancel()),
    );
    return row;
  }

  private startMode(mode: Mode, draft: string): void {
    this.mode = mode;
    this.nameDraft = draft;
    this.error = '';
    this.render();
    const input = this.root.querySelector<HTMLInputElement>('input.kc-preset-name');
    input?.focus();
    input?.select();
  }

  private cancel(): void {
    this.mode = 'idle';
    this.error = '';
    this.render();
  }

  private fail(message: string): void {
    this.error = message;
    this.render();
  }

  private confirmName(): void {
    const r =
      this.mode === 'save'
        ? lookPresets.add(this.presets, this.nameDraft, this.current(), this.now())
        : lookPresets.rename(this.presets, this.selectedId ?? '', this.nameDraft);
    if ('error' in r) return this.fail(r.error);
    this.mode = 'idle';
    this.error = '';
    this.selectedId = r.item.id;
    this.commit(r.list);
    this.render();
  }

  private confirmDelete(id: string): void {
    this.mode = 'idle';
    this.error = '';
    this.selectedId = null;
    this.commit(lookPresets.remove(this.presets, id));
    this.render();
  }

  private doUpdate(): void {
    const r = lookPresets.update(this.presets, this.selectedId ?? '', this.current(), this.now());
    if ('error' in r) return this.fail(r.error);
    this.mode = 'idle';
    this.error = '';
    this.commit(r.list);
    this.render();
  }

  private doExport(): void {
    const sel = this.presets.find((p) => p.id === this.selectedId);
    if (!sel) return;
    downloadJson(lookPresets.toFile(sel), sel.name, 'drumcompanion-look.json');
  }

  private doImport(text: string | null): void {
    if (text === null) return this.fail('Could not read that file.');
    const parsed = lookPresets.parseFile(text);
    if ('error' in parsed) return this.fail(parsed.error);
    const r = lookPresets.add(this.presets, uniqueName(this.presets, parsed.name), parsed.look, this.now());
    if ('error' in r) return this.fail(r.error);
    this.error = '';
    this.mode = 'idle';
    this.selectedId = r.item.id;
    this.commit(r.list);
    this.apply(r.item.look);
    this.render();
  }
}
