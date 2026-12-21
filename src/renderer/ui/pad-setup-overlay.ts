import '../styles/pad-setup.css';
import { visualFor, type VisualPiece } from '../scene/visual-piece';
import { button, el } from './dom';
import type { PadMap } from '../pads/pad-types';
import {
  SETUP_STEPS,
  SetupEvent,
  SetupState,
  initialSetup,
  reduceSetup,
  setupResult,
} from '../pads/pad-setup';
import { type Message, t } from '../i18n/i18n';

export class PadSetupOverlay {
  private state: SetupState = initialSetup();
  private card: HTMLElement | null = null;
  private disconnected = false;
  private lastPiece: VisualPiece | null | undefined;
  private lastNote: number | null = null;
  private completeCb: ((map: PadMap) => void) | null = null;

  constructor(
    private root: HTMLElement,
    private onHighlight: (piece: VisualPiece | null) => void,
  ) {}

  open(): void {
    this.card?.remove();
    this.state = initialSetup();
    this.lastNote = null;
    this.disconnected = false;
    this.lastPiece = undefined;
    this.card = el('div', 'pad-setup');
    this.root.appendChild(this.card);
    this.render();
  }

  close(): void {
    this.card?.remove();
    this.card = null;
    this.lastPiece = undefined;
    this.onHighlight(null);
  }

  isOpen(): boolean {
    return this.card !== null;
  }

  onComplete(cb: (map: PadMap) => void): void {
    this.completeCb = cb;
  }

  setDisconnected(disconnected: boolean): void {
    this.disconnected = disconnected;
    this.render();
  }

  handleNote(note: number): void {
    if (!this.card) return;
    this.lastNote = note;
    this.dispatch({ type: 'note', note });
  }

  handleControl(controller: number, value: number): void {
    if (!this.card) return;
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

  private render(): void {
    if (!this.card) return;
    const step = SETUP_STEPS[this.state.index];
    const card = this.card;
    card.replaceChildren();

    card.appendChild(el('div', 'pad-setup-count', t('Step {step} of {total}', { step: this.state.index + 1, total: SETUP_STEPS.length })));
    card.appendChild(el('div', 'pad-setup-label', step.label));
    if (this.lastNote !== null) {
      card.appendChild(el('div', 'pad-setup-note', t('Got note {note}', { note: this.lastNote })));
    }
    const pending = this.state.pending;
    if (pending) {
      const other = SETUP_STEPS.find(
        (s) => pending.conflictWith && s.hit.piece === pending.conflictWith.piece && s.hit.zone === pending.conflictWith.zone,
      );
      const name = other ? other.label : pending.conflictWith?.piece ?? t('another pad');
      card.appendChild(el('div', 'pad-setup-warning', t('Note {note} is already used for {pad}', { note: pending.note, pad: name })));
    }
    if (this.disconnected) {
      card.appendChild(el('div', 'pad-setup-disconnected', t('Kit disconnected: plug it back in to continue')));
    }

    const actions = el('div', 'pad-setup-actions');
    const act = (label: Message, event: SetupEvent): HTMLButtonElement => button('kc-btn', t(label), () => this.dispatch(event));
    actions.appendChild(act('Back', { type: 'back' }));
    actions.appendChild(act('Redo', { type: 'redo' }));
    if (step.optional) actions.appendChild(act('Skip', { type: 'skip' }));
    if (pending) actions.appendChild(act('Use anyway', { type: 'confirmDuplicate' }));
    actions.appendChild(button('kc-btn', t('Cancel'), () => this.close()));
    card.appendChild(actions);

    const piece = visualFor(step.hit.piece);
    if (piece !== this.lastPiece) {
      this.lastPiece = piece;
      this.onHighlight(piece);
    }
  }
}
