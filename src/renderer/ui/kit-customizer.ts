import { DEFAULT_LOOK, parseKitLook, type KitLook, type LayoutPiece } from '../scene/kit-look';
import type { DrumPieceId } from '../drums/drum-types';
import type { UserLookPreset } from '../looks/look-presets-store';
import { el, type Ctx } from './customizer/controls';
import { drumsTab, hardwareTab, headsTab, logoTab, stageTab } from './customizer/look-tabs';
import { layoutTab } from './customizer/layout-tab';
import { PresetsTab } from './customizer/presets-tab';
import { LookHistory } from './customizer/look-history';

/** What the drawer needs from the 3D stage (StageScene, or a fake in tests). */
export interface CustomizerScene {
  applyLook(look: KitLook): void;
  pickPiece(clientX: number, clientY: number): LayoutPiece | null;
  highlight(piece: DrumPieceId | null): void;
}

export interface KitCustomizerOptions {
  /** Where the toggle button and the drawer are mounted. */
  root: HTMLElement;
  /** The 3D view: clicks on it select pieces while the drawer is open, and never close it. */
  canvasHost: HTMLElement;
  scene: CustomizerScene;
  look: KitLook;
  presets?: UserLookPreset[];
  now?: () => number;
}

export type CustomizerTab = 'drums' | 'heads' | 'hardware' | 'logo' | 'stage' | 'layout' | 'presets';

const TABS: { id: CustomizerTab; label: string }[] = [
  { id: 'drums', label: 'Drums' },
  { id: 'heads', label: 'Heads & cymbals' },
  { id: 'hardware', label: 'Hardware' },
  { id: 'logo', label: 'Kick logo' },
  { id: 'stage', label: 'Stage' },
  { id: 'layout', label: 'Layout' },
  { id: 'presets', label: 'Presets' },
];

/** A click that moved more than this (px) was an orbit drag, not a pick. */
const CLICK_SLOP = 5;

const BRUSH_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20.7 4.6 19.4 3.3a1 1 0 0 0-1.4 0L9 12.3l2.7 2.7 9-9a1 1 0 0 0 0-1.4ZM7.5 14a3 3 0 0 0-3 3c0 1.3-1.1 2-2 2 .9 1.2 2.5 2 4 2a4 4 0 0 0 4-4 3 3 0 0 0-3-3Z"/></svg>';
const UNDO_ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const RESET_ICON =
  '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/></svg>';

/** The scene's highlight works on drum pieces: the hi-hat is any hi-hat id; the throne has none. */
const highlightId = (p: LayoutPiece): DrumPieceId | null => (p === 'throne' ? null : p === 'hihat' ? 'hihat-closed' : p);

/** The "Customize kit" drawer: edits the KitLook live on the 3D stage. */
export class KitCustomizer {
  private look: KitLook;
  private readonly scene: CustomizerScene;
  private readonly canvasHost: HTMLElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly drawer: HTMLElement;
  private readonly body: HTMLElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly tabButtons = new Map<CustomizerTab, HTMLButtonElement>();
  private readonly history = new LookHistory();
  private readonly presetsTab: PresetsTab;
  private syncers: ((look: KitLook) => void)[] = [];
  private tab: CustomizerTab = 'drums';
  private selected: LayoutPiece = 'kick';
  /** A piece the user picked (canvas or list); highlighted while the drawer is open. */
  private focused: LayoutPiece | null = null;
  /** What was last passed to scene.highlight. */
  private highlighted: DrumPieceId | null = null;
  private open = false;
  private down: { x: number; y: number } | null = null;
  private lookCb: ((look: KitLook) => void) | null = null;
  private readonly openCbs: (() => void)[] = [];

  constructor(opts: KitCustomizerOptions) {
    this.scene = opts.scene;
    this.canvasHost = opts.canvasHost;
    this.look = parseKitLook(opts.look);
    this.presetsTab = new PresetsTab(opts.presets ?? [], () => parseKitLook(this.look), (look) => this.replaceLook(look), opts.now);

    this.toggleBtn = el('button', 'kc-toggle');
    this.toggleBtn.type = 'button';
    this.toggleBtn.title = 'Customize kit';
    this.toggleBtn.setAttribute('aria-expanded', 'false');
    this.toggleBtn.innerHTML = `${BRUSH_ICON}<span>Customize</span>`;
    this.toggleBtn.addEventListener('click', () => (this.open ? this.close() : this.show()));

    this.drawer = el('aside', 'kc-drawer');
    this.drawer.setAttribute('role', 'dialog');
    this.drawer.setAttribute('aria-label', 'Customize kit');
    const header = el('header', 'kc-header');
    const titles = el('div', 'kc-titles');
    titles.append(el('p', 'kc-eyebrow', 'Live preview'), el('h2', 'kc-title', 'Customize kit'));
    const actions = el('div', 'kc-header-actions');
    this.undoBtn = this.iconButton('kc-undo', UNDO_ICON, 'Undo', 'Undo (Ctrl+Z)', () => this.undo());
    const reset = this.iconButton('kc-reset', RESET_ICON, 'Reset', 'Back to the default look', () => this.reset());
    const close = el('button', 'kc-close', '×');
    close.type = 'button';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => this.close());
    actions.append(this.undoBtn, reset, close);
    header.append(titles, actions);

    const nav = el('nav', 'kc-tabs');
    nav.setAttribute('role', 'tablist');
    for (const t of TABS) {
      const b = el('button', 'kc-tab', t.label);
      b.type = 'button';
      b.dataset.tab = t.id;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => this.setTab(t.id));
      this.tabButtons.set(t.id, b);
      nav.appendChild(b);
    }
    this.body = el('div', 'kc-body');
    this.drawer.append(header, nav, this.body);
    opts.root.append(this.toggleBtn, this.drawer);
    this.renderTab();

    document.addEventListener('pointerdown', this.onOutside);
    document.addEventListener('keydown', this.onKey);
    this.canvasHost.addEventListener('pointerdown', this.onCanvasDown, true);
    this.canvasHost.addEventListener('pointerup', this.onCanvasUp, true);
  }

  /** Called after every change with a copy of the new look (persist it). */
  onLookChange(cb: (look: KitLook) => void): void {
    this.lookCb = cb;
  }
  /** Called with the saved looks list after every save, update, rename, delete or import. */
  onPresetsChange(cb: (presets: UserLookPreset[]) => void): void {
    this.presetsTab.onChange(cb);
  }
  /** Called when the drawer opens (close Settings). */
  onOpen(cb: () => void): void {
    this.openCbs.push(cb);
  }
  setPresetsNotice(text: string | null): void {
    this.presetsTab.setNotice(text);
  }
  setPresetsLocked(message: string): void {
    this.presetsTab.setLocked(message);
  }

  getLook(): KitLook {
    return parseKitLook(this.look);
  }
  isOpen(): boolean {
    return this.open;
  }
  activeTab(): CustomizerTab {
    return this.tab;
  }
  selectedPiece(): LayoutPiece {
    return this.selected;
  }

  show(): void {
    if (this.open) return;
    this.open = true;
    this.drawer.classList.add('open');
    this.toggleBtn.classList.add('active');
    this.toggleBtn.setAttribute('aria-expanded', 'true');
    for (const cb of this.openCbs) cb();
    this.updateHighlight();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.history.end();
    this.drawer.classList.remove('open');
    this.toggleBtn.classList.remove('active');
    this.toggleBtn.setAttribute('aria-expanded', 'false');
    this.focused = null;
    this.updateHighlight();
  }

  setTab(tab: CustomizerTab): void {
    this.tab = tab;
    this.renderTab();
  }

  /** Selects a piece for the Layout tab (and the matching drum card) and highlights it. */
  selectPiece(piece: LayoutPiece, switchTab = true): void {
    this.selected = piece;
    this.focused = piece;
    if (switchTab) this.tab = 'layout';
    this.renderTab();
    this.updateHighlight();
  }

  undo(): void {
    const prev = this.history.undo();
    if (!prev) return;
    this.look = prev;
    this.changed();
  }

  reset(): void {
    this.replaceLook(parseKitLook(DEFAULT_LOOK));
  }

  destroy(): void {
    document.removeEventListener('pointerdown', this.onOutside);
    document.removeEventListener('keydown', this.onKey);
    this.canvasHost.removeEventListener('pointerdown', this.onCanvasDown, true);
    this.canvasHost.removeEventListener('pointerup', this.onCanvasUp, true);
    this.toggleBtn.remove();
    this.drawer.remove();
  }

  // ---------------------------------------------------------------- editing

  private edit = (mutate: (look: KitLook) => void, final: boolean): void => {
    // A final or discrete edit never joins an open gesture (e.g. a color drag whose `change` never fired).
    if (final) this.history.end();
    const before = parseKitLook(this.look);
    mutate(this.look);
    this.look = parseKitLook(this.look);
    const changed = JSON.stringify(before) !== JSON.stringify(this.look);
    if (changed) this.history.begin(before);
    if (final) this.history.end();
    if (changed) this.changed();
  };

  /** Replaces the whole look as one undo step (presets, reset). */
  private replaceLook(look: KitLook): void {
    this.edit((l) => Object.assign(l, parseKitLook(look)), true);
  }

  private changed(): void {
    this.scene.applyLook(parseKitLook(this.look));
    this.syncAll();
    this.updateHighlight();
    this.lookCb?.(parseKitLook(this.look));
  }

  private syncAll(): void {
    for (const fn of this.syncers) fn(this.look);
    this.undoBtn.disabled = !this.history.canUndo();
    if (this.tab === 'presets') this.presetsTab.syncActive(this.look);
  }

  private renderTab(): void {
    this.syncers = [];
    const ctx: Ctx = { look: () => this.look, edit: this.edit, end: () => this.history.end(), sync: (fn) => this.syncers.push(fn) };
    for (const [id, b] of this.tabButtons) {
      b.classList.toggle('on', id === this.tab);
      b.setAttribute('aria-selected', String(id === this.tab));
    }
    const content = (() => {
      switch (this.tab) {
        case 'drums':
          return drumsTab(ctx, this.focused);
        case 'heads':
          return headsTab(ctx);
        case 'hardware':
          return hardwareTab(ctx);
        case 'logo':
          return logoTab(ctx);
        case 'stage':
          return stageTab(ctx);
        case 'layout':
          return layoutTab(ctx, this.selected, (p) => this.selectPiece(p, false));
        case 'presets':
          return this.presetsTab.element();
      }
    })();
    content.dataset.tab = this.tab;
    this.body.replaceChildren(content);
    this.body.scrollTop = 0;
    this.syncAll();
  }

  private updateHighlight(): void {
    const p = this.open ? this.focused : null;
    // A hidden piece is not highlighted (there is nothing to see), and the rest are not dimmed for it.
    const target = p && this.look.layout[p].visible ? highlightId(p) : null;
    if (target === this.highlighted) return;
    this.highlighted = target;
    this.scene.highlight(target);
  }

  private iconButton(cls: string, icon: string, label: string, title: string, fn: () => void): HTMLButtonElement {
    const b = el('button', `kc-head-btn ${cls}`);
    b.type = 'button';
    b.title = title;
    b.innerHTML = `${icon}<span>${label}</span>`;
    b.addEventListener('click', fn);
    return b;
  }

  // ---------------------------------------------------------------- events

  private onOutside = (event: Event): void => {
    if (!this.open) return;
    const t = event.target;
    if (t instanceof Node && (this.drawer.contains(t) || this.toggleBtn.contains(t) || this.canvasHost.contains(t))) return;
    this.close();
  };

  private onKey = (event: KeyboardEvent): void => {
    if (!this.open) return;
    if (event.key === 'Escape') {
      this.close();
      return;
    }
    const typing = event.target instanceof HTMLInputElement && event.target.type === 'text';
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !typing) {
      event.preventDefault();
      this.undo();
    }
  };

  private onCanvasDown = (event: PointerEvent): void => {
    this.down = this.open ? { x: event.clientX, y: event.clientY } : null;
  };

  private onCanvasUp = (event: PointerEvent): void => {
    const down = this.down;
    this.down = null;
    if (!this.open || !down) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK_SLOP) return;
    const piece = this.scene.pickPiece(event.clientX, event.clientY);
    if (piece) this.selectPiece(piece);
  };
}
