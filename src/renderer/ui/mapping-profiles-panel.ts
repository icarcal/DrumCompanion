import { mappingProfiles, type MappingProfile } from '../pads/mapping-profiles';
import { MAX_NAME_LENGTH, uniqueName } from '../storage/named-list';
import { button, el, option } from './dom';
import { downloadJson, jsonFileInput } from './json-file';
import { deserializePadMap } from '../pads/pad-map-store';
import type { PadMap } from '../pads/pad-types';

type Mode = 'idle' | 'save' | 'rename' | 'delete';

/** Settings section: save, load, rename, delete, export and import named pad mappings. */
export class MappingProfilesPanel {
  private profiles: MappingProfile[];
  private selectedId: string | null;
  private activeId: string | null = null;
  private modified = false;
  private mode: Mode = 'idle';
  private error = '';
  private nameDraft = '';
  private notice: string | null = null;
  private locked = false;
  private changeCb: ((profiles: MappingProfile[]) => void) | null = null;
  private loadCb: ((map: PadMap, profile: MappingProfile) => void) | null = null;
  private activeCb: ((id: string | null) => void) | null = null;

  constructor(
    private readonly container: HTMLElement,
    profiles: MappingProfile[],
    private readonly getMap: () => PadMap,
    private readonly now: () => number = Date.now,
  ) {
    this.profiles = profiles.slice();
    this.selectedId = this.profiles[0]?.id ?? null;
  }

  onChange(cb: (profiles: MappingProfile[]) => void): void {
    this.changeCb = cb;
  }
  onLoad(cb: (map: PadMap, profile: MappingProfile) => void): void {
    this.loadCb = cb;
  }
  onActiveChange(cb: (id: string | null) => void): void {
    this.activeCb = cb;
  }

  /** Marks which profile is the one currently applied (null if none / unknown). */
  setActive(id: string | null): void {
    this.activeId = id && this.profiles.some((p) => p.id === id) ? id : null;
    this.modified = false;
    if (this.activeId) this.selectedId = this.activeId;
  }

  /** The active map was edited since it was loaded/saved. */
  setModified(modified: boolean): void {
    const next = modified && this.activeId !== null;
    if (next === this.modified) return;
    this.modified = next;
    this.render();
  }

  /** One-line informational message (null clears it). */
  setNotice(text: string | null): void {
    this.notice = text;
    this.render();
  }

  /** Stored profiles could not be read: show the message and disable every write action. */
  setLocked(message: string): void {
    this.locked = true;
    this.notice = message;
    this.mode = 'idle';
    this.render();
  }

  private selected(): MappingProfile | undefined {
    return this.profiles.find((p) => p.id === this.selectedId);
  }

  private commit(profiles: MappingProfile[]): void {
    this.profiles = profiles;
    this.changeCb?.(profiles.slice());
  }

  private setActiveId(id: string | null): void {
    this.activeId = id;
    this.modified = false;
    this.activeCb?.(id);
  }

  render(): void {
    const prev = this.container.querySelector<HTMLInputElement>('input.profile-name');
    const refocus = prev !== null && document.activeElement === prev;
    const caret = refocus ? [prev.selectionStart, prev.selectionEnd] : null;
    this.build();
    if (refocus) {
      const next = this.container.querySelector<HTMLInputElement>('input.profile-name');
      next?.focus();
      if (next && caret && caret[0] !== null && caret[1] !== null) next.setSelectionRange(caret[0], caret[1]);
    }
  }

  private build(): void {
    const root = el('div', 'mapping-profiles');
    const sel = this.selected();

    const select = el('select', 'profile-select');
    select.append(...this.profiles.map((p) => option(p.id, p.name)));
    if (sel) select.value = sel.id;
    select.addEventListener('change', () => {
      this.selectedId = select.value;
      this.mode = 'idle';
      this.error = '';
      this.render();
    });
    root.appendChild(select);

    if (sel && sel.id === this.activeId) {
      root.appendChild(
        this.modified ? el('div', 'profile-modified', 'Active (modified since loaded)') : el('div', 'profile-active', 'Active'),
      );
    }

    if (this.notice) root.appendChild(el('div', 'profile-notice', this.notice));

    const buttons = el('div', 'profile-buttons');
    const has = sel !== undefined;
    const lock = this.locked;
    buttons.append(
      this.button('profile-load', 'Load', !has, () => this.doLoad()),
      this.button('profile-update', 'Update', !has || lock, () => this.doUpdate()),
      this.button('profile-save-new', 'Save as new', lock, () => this.startMode('save', '')),
      this.button('profile-rename', 'Rename', !has || lock, () => this.startMode('rename', sel?.name ?? '')),
      this.button('profile-delete', 'Delete', !has || lock, () => this.startMode('delete', '')),
      this.button('profile-export', 'Export', !has, () => this.doExport()),
      this.button('profile-import', 'Import', lock, () => fileInput.click()),
    );
    root.appendChild(buttons);

    const fileInput = jsonFileInput('profile-import-file', (text) => this.doImport(text));
    root.appendChild(fileInput);

    if (this.mode === 'save' || this.mode === 'rename') root.appendChild(this.nameRow());
    if (this.mode === 'delete' && sel) root.appendChild(this.deleteRow(sel));

    const err = el('div', 'profile-error', this.error);
    err.hidden = !this.error;
    root.appendChild(err);

    this.container.replaceChildren(root);
  }

  private button(className: string, label: string, disabled: boolean, onClick: () => void): HTMLButtonElement {
    const b = button(`kc-btn ${className}`, label, onClick);
    b.disabled = disabled;
    return b;
  }

  private startMode(mode: Mode, draft: string): void {
    this.mode = mode;
    this.nameDraft = draft;
    this.error = '';
    this.render();
    this.container.querySelector<HTMLInputElement>('input.profile-name')?.focus();
  }

  private nameRow(): HTMLElement {
    const row = el('div', 'profile-name-row');
    const input = el('input', 'kc-text profile-name');
    input.type = 'text';
    input.placeholder = 'Profile name';
    input.maxLength = MAX_NAME_LENGTH;
    input.value = this.nameDraft;
    input.addEventListener('input', () => {
      this.nameDraft = input.value;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.confirmName();
      else if (e.key === 'Escape') this.cancel();
    });
    row.append(
      input,
      this.button('profile-confirm', this.mode === 'save' ? 'Save' : 'Rename', false, () => this.confirmName()),
      this.button('profile-cancel', 'Cancel', false, () => this.cancel()),
    );
    return row;
  }

  private deleteRow(sel: MappingProfile): HTMLElement {
    const row = el('div', 'profile-delete-row');
    row.append(
      el('span', '', `Delete "${sel.name}"?`),
      this.button('profile-delete-yes', 'Yes', false, () => this.confirmDelete(sel)),
      this.button('profile-delete-no', 'No', false, () => this.cancel()),
    );
    return row;
  }

  private cancel(): void {
    this.mode = 'idle';
    this.error = '';
    this.render();
  }

  private fail(message: string): void {
    this.error = message;
    this.render();
    this.container.querySelector<HTMLInputElement>('input.profile-name')?.focus();
  }

  private confirmName(): void {
    if (this.mode === 'save') {
      const r = mappingProfiles.add(this.profiles, this.nameDraft, this.getMap(), this.now());
      if ('error' in r) return this.fail(r.error);
      this.mode = 'idle';
      this.error = '';
      this.selectedId = r.item.id;
      this.commit(r.list);
      this.setActiveId(r.item.id);
      this.render();
    } else if (this.mode === 'rename' && this.selectedId) {
      const r = mappingProfiles.rename(this.profiles, this.selectedId, this.nameDraft);
      if ('error' in r) return this.fail(r.error);
      this.mode = 'idle';
      this.error = '';
      this.commit(r.list);
      this.render();
    }
  }

  private confirmDelete(sel: MappingProfile): void {
    this.mode = 'idle';
    this.error = '';
    const wasActive = this.activeId === sel.id;
    this.commit(mappingProfiles.remove(this.profiles, sel.id));
    this.selectedId = this.profiles[0]?.id ?? null;
    if (wasActive) this.setActiveId(null);
    this.render();
  }

  private doLoad(): void {
    const sel = this.selected();
    if (!sel) return;
    const map = deserializePadMap(sel.padMap);
    if (!map) return this.fail('That profile is damaged and cannot be loaded.');
    this.error = '';
    this.loadCb?.(map, sel);
    this.setActiveId(sel.id);
    this.render();
  }

  private doUpdate(): void {
    const sel = this.selected();
    if (!sel) return;
    const r = mappingProfiles.update(this.profiles, sel.id, this.getMap(), this.now());
    if ('error' in r) return this.fail(r.error);
    this.error = '';
    this.commit(r.list);
    this.setActiveId(sel.id);
    this.render();
  }

  private doExport(): void {
    const sel = this.selected();
    if (!sel) return;
    downloadJson(mappingProfiles.toFile(sel), sel.name, 'drumcompanion-mapping.json');
  }

  private doImport(text: string | null): void {
    if (text === null) return this.fail('Could not read that file.');
    const parsed = mappingProfiles.parseFile(text);
    if ('error' in parsed) return this.fail(parsed.error);
    const map = deserializePadMap(parsed.padMap);
    if (!map) return this.fail('The mapping in that file is invalid.');
    const r = mappingProfiles.add(this.profiles, uniqueName(this.profiles, parsed.name), map, this.now());
    if ('error' in r) return this.fail(r.error);
    this.error = '';
    this.selectedId = r.item.id;
    this.commit(r.list);
    this.render();
  }
}
