import '../styles/pad-setup.css';
import type { DrumPieceId } from '../drums/drum-types';
import type { PadMap } from '../pads/pad-types';
import {
  SETUP_STEPS,
  SetupEvent,
  SetupState,
  initialSetup,
  reduceSetup,
  setupResult,
} from '../pads/pad-setup';

export class PadSetupOverlay {
  private state: SetupState = initialSetup();
  private card: HTMLElement | null = null;
  private opened = false;
  private disconnected = false;
  private lastPiece: DrumPieceId | null | undefined;
  private lastNote: number | null = null;
  private completeCb: ((map: PadMap) => void) | null = null;

  constructor(
    private root: HTMLElement,
    private onHighlight: (piece: DrumPieceId | null) => void,
  ) {}

  open(): void {
    this.card?.remove();
    this.state = initialSetup();
    this.lastNote = null;
    this.disconnected = false;
    this.lastPiece = undefined;
    this.opened = true;
    this.card = document.createElement('div');
    this.card.className = 'pad-setup';
    this.root.appendChild(this.card);
    this.render();
  }

  close(): void {
    this.opened = false;
    this.card?.remove();
    this.card = null;
    this.lastPiece = undefined;
    this.onHighlight(null);
  }

  isOpen(): boolean {
    return this.opened;
  }

  onComplete(cb: (map: PadMap) => void): void {
    this.completeCb = cb;
  }

  setDisconnected(disconnected: boolean): void {
    this.disconnected = disconnected;
    if (this.opened) this.render();
  }

  handleNote(note: number): void {
    if (!this.opened) return;
    this.lastNote = note;
    this.dispatch({ type: 'note', note });
  }

  handleControl(controller: number, value: number): void {
    if (!this.opened) return;
    // Control events change nothing visible, so skip the re-render.
    this.state = reduceSetup(this.state, { type: 'control', controller, value });
  }

  private dispatch(event: SetupEvent): void {
    const next = reduceSetup(this.state, event);
    if (next === this.state) return;
    this.state = next;
    if (this.state.done) {
      const result = setupResult(this.state);
      this.close();
      this.completeCb?.(result);
      return;
    }
    this.render();
  }

  private button(text: string, event: SetupEvent): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', () => this.dispatch(event));
    return b;
  }

  private line(className: string, text: string): HTMLElement {
    const el = document.createElement('div');
    el.className = className;
    el.textContent = text;
    return el;
  }

  private render(): void {
    if (!this.card) return;
    const step = SETUP_STEPS[this.state.index];
    const card = this.card;
    card.replaceChildren();

    card.appendChild(this.line('pad-setup-count', `Step ${this.state.index + 1} of ${SETUP_STEPS.length}`));
    card.appendChild(this.line('pad-setup-label', step.label));
    if (this.lastNote !== null) {
      card.appendChild(this.line('pad-setup-note', `Got note ${this.lastNote}`));
    }
    const pending = this.state.pending;
    if (pending) {
      const other = SETUP_STEPS.find(
        (s) => pending.conflictWith && s.hit.piece === pending.conflictWith.piece && s.hit.zone === pending.conflictWith.zone,
      );
      const name = other ? other.label : pending.conflictWith?.piece ?? 'another pad';
      card.appendChild(this.line('pad-setup-warning', `Note ${pending.note} is already used for ${name}`));
    }
    if (this.disconnected) {
      card.appendChild(this.line('pad-setup-disconnected', 'Kit disconnected: plug it back in to continue'));
    }

    const actions = document.createElement('div');
    actions.className = 'pad-setup-actions';
    actions.appendChild(this.button('Back', { type: 'back' }));
    actions.appendChild(this.button('Redo', { type: 'redo' }));
    if (step.optional) actions.appendChild(this.button('Skip', { type: 'skip' }));
    if (pending) actions.appendChild(this.button('Use anyway', { type: 'confirmDuplicate' }));
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => this.close());
    actions.appendChild(cancel);
    card.appendChild(actions);

    const piece = step.hit.piece.startsWith('hihat-') ? 'hihat-closed' : step.hit.piece;
    if (piece !== this.lastPiece) {
      this.lastPiece = piece;
      this.onHighlight(piece);
    }
  }
}
