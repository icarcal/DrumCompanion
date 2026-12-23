import { t } from '../i18n/i18n';
import type { MetronomeView } from '../metronome/metronome-controller';
import {
  CLICK_SOUNDS,
  ClickSound,
  METERS,
  Meter,
  MetronomeSettings,
  beatsPerBar,
  clampBpm,
} from '../metronome/metronome-settings';
import { button, el, option } from './dom';

export interface MetronomeBarHandlers {
  toggle(): void;
  update(patch: Partial<MetronomeSettings>): void;
  tap(): void;
}

const SOUND_LABELS: Record<ClickSound, string> = {
  click: t('Click'),
  woodblock: t('Woodblock'),
  cowbell: t('Cowbell'),
  beep: t('Beep'),
  'kit-hihat': t('Kit hi-hat'),
};

const FIELD_TAGS = ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'];

// M starts and stops the metronome, with the same rules as the keyboard drums.
export function metronomeKey(event: KeyboardEvent): boolean {
  if (event.repeat || event.key.toLowerCase() !== 'm') return false;
  const target = event.target as HTMLElement | null;
  return !(target && FIELD_TAGS.includes(target.tagName));
}

const part = <T extends HTMLElement>(node: T, name: string): T => {
  node.dataset.part = name;
  return node;
};

export class MetronomeBar implements MetronomeView {
  private readonly root = el('div', 'metronome-bar');
  private readonly toggleBtn: HTMLButtonElement;
  private readonly bpmInput = part(el('input', 'metro-bpm'), 'bpm');
  private readonly lights = part(el('span', 'metro-lights'), 'lights');
  private readonly soundSelect = part(el('select', 'metro-select'), 'sound');
  private readonly meterSelect = part(el('select', 'metro-select'), 'meter');
  private readonly volumeInput = part(el('input', 'metro-volume'), 'volume');
  private readonly moreBtn: HTMLButtonElement;
  private readonly lockable: (HTMLInputElement | HTMLButtonElement | HTMLSelectElement)[];
  private settings: MetronomeSettings | null = null;

  constructor(host: HTMLElement, private readonly handlers: MetronomeBarHandlers) {
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', t('Metronome'));
    this.toggleBtn = part(button('metro-toggle', '', () => handlers.toggle()), 'toggle');

    this.bpmInput.type = 'text';
    this.bpmInput.inputMode = 'numeric';
    this.bpmInput.maxLength = 3;
    this.bpmInput.setAttribute('aria-label', t('Tempo (BPM)'));
    this.bpmInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.commitBpm();
    });
    this.bpmInput.addEventListener('change', () => this.commitBpm());

    const slower = part(button('metro-step', '−', () => this.stepBpm(-1), t('Slower')), 'slower');
    const faster = part(button('metro-step', '+', () => this.stepBpm(1), t('Faster')), 'faster');
    const tap = part(button('metro-tap', t('Tap'), () => handlers.tap(), t('Tap the beat to set the tempo')), 'tap');

    for (const sound of CLICK_SOUNDS) this.soundSelect.appendChild(option(sound, SOUND_LABELS[sound]));
    this.soundSelect.setAttribute('aria-label', t('Click sound'));
    this.soundSelect.addEventListener('change', () => handlers.update({ sound: this.soundSelect.value as ClickSound }));

    for (const meter of METERS) this.meterSelect.appendChild(option(meter, meter));
    this.meterSelect.setAttribute('aria-label', t('Beats per bar'));
    this.meterSelect.addEventListener('change', () => handlers.update({ meter: this.meterSelect.value as Meter }));

    this.volumeInput.type = 'range';
    this.volumeInput.min = '0';
    this.volumeInput.max = '100';
    this.volumeInput.setAttribute('aria-label', t('Click volume'));
    this.volumeInput.title = t('Click volume');
    this.volumeInput.addEventListener('input', () => handlers.update({ volume: Number(this.volumeInput.value) / 100 }));

    this.moreBtn = part(button('metro-more-btn', '⚙', () => this.toggleMore(), t('More metronome settings')), 'more');
    this.moreBtn.setAttribute('aria-expanded', 'false');

    const bpmBox = el('label', 'metro-bpm-box');
    bpmBox.append(this.bpmInput, el('span', 'metro-unit', t('BPM')));
    const more = el('span', 'metro-more');
    more.append(this.soundSelect, this.meterSelect, this.volumeInput);
    this.root.append(this.toggleBtn, bpmBox, slower, faster, tap, this.lights, more, this.moreBtn);
    this.lockable = [this.bpmInput, slower, faster, tap, this.meterSelect];
    host.appendChild(this.root);
    this.setRunning(false);
  }

  setRunning(on: boolean): void {
    this.toggleBtn.setAttribute('aria-pressed', String(on));
    this.toggleBtn.setAttribute('aria-label', on ? t('Stop metronome') : t('Start metronome'));
    this.toggleBtn.title = `${on ? t('Stop metronome') : t('Start metronome')} (M)`;
    this.toggleBtn.textContent = on ? '■' : '▶';
    this.root.classList.toggle('running', on);
  }

  setSettings(s: MetronomeSettings): void {
    this.settings = s;
    this.bpmInput.value = String(s.bpm);
    this.soundSelect.value = s.sound;
    this.meterSelect.value = s.meter;
    this.volumeInput.value = String(Math.round(s.volume * 100));
    const count = beatsPerBar(s.meter);
    if (this.lights.children.length !== count) {
      this.lights.replaceChildren(
        ...Array.from({ length: count }, (_, i) => el('i', i === 0 ? 'metro-light first' : 'metro-light')),
      );
    }
  }

  // A lesson fixes the tempo and meter; the sound and volume stay free.
  setLocked(locked: boolean): void {
    for (const control of this.lockable) control.disabled = locked;
  }

  showBeat(barBeat: number | null): void {
    [...this.lights.children].forEach((light, i) => light.classList.toggle('on', i === barBeat));
  }

  setKitHihatMissing(missing: boolean): void {
    const hat = this.soundSelect.querySelector<HTMLOptionElement>('option[value="kit-hihat"]');
    if (hat) hat.title = missing ? t('This kit has no closed hi-hat, so Kit hi-hat plays Click.') : '';
  }

  private commitBpm(): void {
    const typed = Number(this.bpmInput.value.trim());
    if (!this.bpmInput.value.trim() || !Number.isFinite(typed)) {
      if (this.settings) this.bpmInput.value = String(this.settings.bpm);
      return;
    }
    const bpm = clampBpm(typed);
    this.bpmInput.value = String(bpm);
    if (bpm !== this.settings?.bpm) this.handlers.update({ bpm });
  }

  private stepBpm(delta: number): void {
    if (this.settings) this.handlers.update({ bpm: clampBpm(this.settings.bpm + delta) });
  }

  private toggleMore(): void {
    const open = this.root.classList.toggle('more-open');
    this.moreBtn.setAttribute('aria-expanded', String(open));
  }
}
