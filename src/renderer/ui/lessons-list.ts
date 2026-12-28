import { t } from '../i18n/i18n';
import { LEFT_PADS, LeftPad, LessonProgress, stepsOf, suggestedStep } from '../lessons/lesson-progress';
import { FAMILIES, RUDIMENTS, Rudiment } from '../lessons/rudiments';
import { graceLetters } from '../lessons/sticking';
import { button, el, option } from './dom';

export interface LessonsListHandlers {
  pick(id: string, step: number): void;
  setHandCheck(on: boolean): void;
  setLeftPad(pad: LeftPad): void;
}

const PAD_NAMES: Record<LeftPad, string> = {
  'tom-high': t('High tom'),
  'tom-mid': t('Mid tom'),
  'tom-low': t('Low tom'),
  ride: t('Ride'),
  crash: t('Crash'),
};

const sticking = (r: Rudiment): string => r.notes.map((n) => `${n.grace ? graceLetters(n.hand, n.grace) : ''}${n.hand}${n.accent ? '>' : ''}`).join(' ');

// The Lessons drawer: every rudiment by family, with its sticking and six steps; nothing is locked.
export class LessonsList {
  private readonly drawer = el('aside', 'lessons-drawer');
  private readonly body = el('div', 'lessons-body');
  private readonly handBox = el('input');
  private readonly padSelect = el('select', 'lessons-pad');
  private readonly toggleBtn: HTMLButtonElement;
  private readonly openCbs: (() => void)[] = [];
  private opened = false;

  constructor(root: HTMLElement, toggleHost: HTMLElement, private readonly h: LessonsListHandlers) {
    this.toggleBtn = button('lessons-toggle', t('Lessons'), () => (this.opened ? this.close() : this.open()));
    this.toggleBtn.setAttribute('aria-expanded', 'false');
    this.drawer.setAttribute('role', 'dialog');
    this.drawer.setAttribute('aria-label', t('Lessons'));
    const header = el('header', 'lessons-header');
    const close = button('kc-close', '×', () => this.close(), t('Close'));
    close.setAttribute('aria-label', t('Close'));
    header.append(el('h2', 'lessons-title', t('Lessons')), close);

    this.handBox.type = 'checkbox';
    this.handBox.addEventListener('change', () => h.setHandCheck(this.handBox.checked));
    for (const pad of LEFT_PADS) this.padSelect.appendChild(option(pad, PAD_NAMES[pad]));
    this.padSelect.addEventListener('change', () => h.setLeftPad(this.padSelect.value as LeftPad));
    const hands = el('label', 'lessons-hands');
    hands.append(this.handBox, el('span', '', t('Check my hands')));
    const pad = el('label', 'lessons-left');
    pad.append(el('span', '', t('Left hand')), this.padSelect);
    const footer = el('footer', 'lessons-footer');
    footer.append(hands, pad, el('p', 'lessons-hint', t('Right hand on the snare.')));

    this.drawer.append(header, this.body, footer);
    toggleHost.append(this.toggleBtn);
    root.append(this.drawer);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  onOpen(cb: () => void): void {
    this.openCbs.push(cb);
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    this.drawer.classList.add('open');
    this.toggleBtn.setAttribute('aria-expanded', 'true');
    for (const cb of this.openCbs) cb();
  }

  close(): void {
    this.opened = false;
    this.drawer.classList.remove('open');
    this.toggleBtn.setAttribute('aria-expanded', 'false');
  }

  render(p: LessonProgress): void {
    this.handBox.checked = p.handCheck;
    this.padSelect.value = p.leftPad;
    this.body.replaceChildren(
      ...FAMILIES.map((family) => {
        const section = el('section', 'lessons-family');
        section.append(el('h3', '', t(family.name)));
        for (const r of RUDIMENTS.filter((x) => x.family === family.id)) section.append(this.row(r, p));
        return section;
      }),
    );
  }

  private row(r: Rudiment, p: LessonProgress): HTMLElement {
    const row = el('div', 'lessons-rudiment');
    row.dataset.rudiment = r.id;
    const pick = (step: number): void => {
      this.close();
      this.h.pick(r.id, step);
    };
    const name = button('lessons-name', t(r.name), () => pick(suggestedStep(p, r.id)));
    const dots = el('span', 'lessons-dots');
    stepsOf(p, r.id).forEach((s, i) => {
      const title = s.best === null ? t('Step {n}', { n: i + 1 }) : t('Step {n}: best {score}%', { n: i + 1, score: Math.round(s.best * 100) });
      const dot = button(s.passed ? 'lessons-dot passed' : 'lessons-dot', '', () => pick(i), title);
      dot.dataset.step = String(i);
      dot.setAttribute('aria-label', `${t(r.name)}: ${title}`);
      dots.append(dot);
    });
    row.append(name, el('span', 'lessons-sticking', sticking(r)), dots);
    return row;
  }
}
