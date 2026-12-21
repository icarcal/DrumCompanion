import { TIMELINE_MODES, type TimelineMode } from '../timeline/timeline';
import { button, el } from './dom';
import { t } from '../i18n/i18n';

const NAMES: Record<TimelineMode, string> = { ring: t('Ring'), strip: t('Strip'), off: t('Off') };

export function timelinePicker(current: TimelineMode, onPick: (mode: TimelineMode) => void): HTMLElement {
  const root = el('div', 'timeline-picker');
  const group = el('div', 'kc-seg');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', t('Timeline'));
  let active = current;
  const buttons = TIMELINE_MODES.map((mode) => {
    const b = button('kc-seg-btn', NAMES[mode], () => {
      if (mode === active) return;
      active = mode;
      update();
      onPick(mode);
    });
    b.setAttribute('role', 'radio');
    return b;
  });
  const update = (): void =>
    buttons.forEach((b, i) => {
      const on = TIMELINE_MODES[i] === active;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  update();
  group.append(...buttons);
  root.append(group, el('p', 'output-hint', t('Shows your last 8 seconds of playing: on the floor around the kit, or on a strip below it.')));
  return root;
}
