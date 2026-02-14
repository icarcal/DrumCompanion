import type { DrumPieceId } from './drum-types';
import { DRUM_PIECE_VISUALS } from './drum-pieces';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_DURATION_MS = 200;

export class DrumKitRenderer {
  private container: HTMLElement;
  private svg: SVGSVGElement | null = null;
  private pieces: Map<DrumPieceId, SVGEllipseElement> = new Map();
  private hitTimers: Map<DrumPieceId, ReturnType<typeof setTimeout>> =
    new Map();

  constructor(container: HTMLElement) {
    this.container = container;
  }

  render(): void {
    // Clean up any existing SVG before re-rendering
    this.cleanupSvg();

    // Create the root SVG element
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('viewBox', '0 0 1000 800');
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');

    // Render each drum piece
    for (const visual of DRUM_PIECE_VISUALS) {
      const group = document.createElementNS(SVG_NS, 'g');

      // Create the ellipse
      const ellipse = document.createElementNS(SVG_NS, 'ellipse');
      ellipse.setAttribute('cx', String(visual.cx));
      ellipse.setAttribute('cy', String(visual.cy));
      ellipse.setAttribute('rx', String(visual.rx));
      ellipse.setAttribute('ry', String(visual.ry));
      ellipse.setAttribute('fill', visual.color);
      ellipse.setAttribute('data-piece-id', visual.id);
      ellipse.classList.add('drum-piece');

      // Store reference for hit animations
      this.pieces.set(visual.id, ellipse);

      // Create the text label
      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', String(visual.cx));
      label.setAttribute('y', String(visual.cy));
      label.setAttribute('text-anchor', 'middle');
      label.setAttribute('dominant-baseline', 'central');
      label.classList.add('drum-label');
      label.textContent = visual.label;

      group.appendChild(ellipse);
      group.appendChild(label);
      this.svg.appendChild(group);
    }

    this.container.appendChild(this.svg);
  }

  hit(pieceId: DrumPieceId, velocity: number): void {
    const ellipse = this.pieces.get(pieceId);
    if (!ellipse) {
      return;
    }

    // Clear any existing timer for this piece (handles rapid re-hits)
    const existingTimer = this.hitTimers.get(pieceId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }

    // Calculate intensity from velocity (0-127 -> 0.0-1.0)
    const intensity = velocity / 127;

    // Apply hit state
    ellipse.classList.add('hit');
    ellipse.style.setProperty('--hit-intensity', String(intensity));

    // Schedule removal of hit state
    const timer = setTimeout(() => {
      ellipse.classList.remove('hit');
      this.hitTimers.delete(pieceId);
    }, HIT_DURATION_MS);

    this.hitTimers.set(pieceId, timer);
  }

  destroy(): void {
    // Clear all pending timers
    for (const timer of this.hitTimers.values()) {
      clearTimeout(timer);
    }
    this.hitTimers.clear();

    // Remove SVG and clear references
    this.cleanupSvg();
    this.pieces.clear();
  }

  private cleanupSvg(): void {
    if (this.svg && this.svg.parentNode) {
      this.svg.parentNode.removeChild(this.svg);
    }
    this.svg = null;
  }
}
