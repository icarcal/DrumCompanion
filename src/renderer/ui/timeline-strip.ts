import type { VisualPiece } from '../scene/visual-piece';
import { type HitLog, PIECE_COLORS, TIMELINE_PIECES, markFade } from '../timeline/timeline';
import { type Message, t } from '../i18n/i18n';
import { el } from './dom';

const NAMES: Record<VisualPiece, Message> = {
  kick: 'Kick',
  snare: 'Snare',
  hihat: 'Hi-hat',
  'tom-high': 'High tom',
  'tom-mid': 'Mid tom',
  'tom-low': 'Low tom',
  crash: 'Crash',
  ride: 'Ride',
};

const BAR_WIDTH = 6;

export class TimelineStrip {
  private readonly canvas = el('canvas', 'strip-canvas');
  private readonly velocity = el('span', 'strip-velocity', '--');
  private readonly piece = el('span', 'strip-piece');
  private visible = false;
  private frame = 0;

  constructor(private readonly host: HTMLElement, private readonly log: HitLog) {
    const names = el('ul', 'strip-names');
    for (const id of TIMELINE_PIECES) {
      const name = el('li', '', t(NAMES[id]));
      name.style.setProperty('--piece', PIECE_COLORS[id]);
      names.append(name);
    }
    const last = el('div', 'strip-last');
    last.append(this.velocity, this.piece);
    host.append(names, this.canvas, last);
    host.hidden = true;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.host.hidden = !visible;
    this.schedule();
  }

  hit(name: string, piece: VisualPiece, velocity: number): void {
    this.velocity.textContent = String(velocity);
    this.velocity.style.color = PIECE_COLORS[piece];
    this.piece.textContent = name;
    this.schedule();
  }

  private schedule(): void {
    if (!this.visible || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.draw()) this.schedule();
    });
  }

  private draw(): boolean {
    const hits = this.log.at(performance.now());
    const context = this.canvas.getContext('2d');
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!context || width === 0) return false;
    const scale = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h });
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    const lane = height / TIMELINE_PIECES.length;
    for (const { piece, velocity, age } of hits) {
      const bar = lane * (0.25 + 0.6 * (velocity / 127));
      const y = lane * (TIMELINE_PIECES.indexOf(piece) + 0.5);
      context.globalAlpha = markFade(age);
      context.fillStyle = PIECE_COLORS[piece];
      context.beginPath();
      context.roundRect((width - BAR_WIDTH) * (1 - age), y - bar / 2, BAR_WIDTH, bar, BAR_WIDTH / 2);
      context.fill();
    }
    return hits.length > 0;
  }
}
