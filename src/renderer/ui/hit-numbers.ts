import type { VisualPiece } from '../scene/visual-piece';
import { el } from './dom';

export class HitNumbers {
  private readonly numbers = new Map<VisualPiece, HTMLElement>();

  constructor(private readonly host: HTMLElement) {}

  show(piece: VisualPiece, velocity: number, at: { x: number; y: number } | null): void {
    if (!at) return;
    let number = this.numbers.get(piece);
    if (!number) {
      number = el('span', 'hit-number');
      number.setAttribute('aria-hidden', 'true');
      this.numbers.set(piece, number);
      this.host.append(number);
    }
    number.textContent = String(velocity);
    number.style.left = `${at.x}px`;
    number.style.top = `${at.y}px`;
    for (const animation of number.getAnimations?.() ?? []) {
      animation.cancel();
      animation.play();
    }
  }
}
