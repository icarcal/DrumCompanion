import type { LoadProgress, OutputDevice } from '../audio/audio-engine';
import { DRUM_PIECES } from '../drums/drum-map';
import type { DrumPieceId } from '../drums/drum-types';
import type { KitInfo, NativeStatus } from '../../shared/ipc';
import { isObj, num } from '../../shared/parse';
import { button, el, option } from './dom';
import { AUDIO_ENGINE_LABELS, AUDIO_ENGINE_MODES, AudioEngineMode, NATIVE_STATUS_TEXT, isAudioEngineMode } from '../audio/engine-switch';
import { t } from '../i18n/i18n';

export interface SoundSettingsValues {
  kitId: string | null;
  master: number;
  playAlong: boolean;
  pieces: Partial<Record<DrumPieceId, number>>;
  hihatThreshold: number;
  outputDeviceId: string | null;
  audioEngine: AudioEngineMode;
}

export const DEFAULT_SOUND_SETTINGS: SoundSettingsValues = {
  kitId: null,
  master: 0.8,
  playAlong: false,
  pieces: {},
  hihatThreshold: 64,
  outputDeviceId: null,
  audioEngine: 'standard',
};

const VOLUME = { min: 0, max: 1 };

export function parseSoundSettings(data: unknown): SoundSettingsValues {
  const values: SoundSettingsValues = { ...DEFAULT_SOUND_SETTINGS, pieces: {} };
  if (!isObj(data)) return values;
  const d = data;
  if (typeof d.kitId === 'string') values.kitId = d.kitId;
  if (typeof d.outputDeviceId === 'string' && d.outputDeviceId !== '' && d.outputDeviceId !== 'default') {
    values.outputDeviceId = d.outputDeviceId;
  }
  if (isAudioEngineMode(d.audioEngine)) values.audioEngine = d.audioEngine;
  values.master = num(d.master, VOLUME, values.master);
  values.playAlong = d.playAlong === true;
  values.hihatThreshold = Math.round(num(d.hihatThreshold, { min: 0, max: 127 }, values.hihatThreshold));
  if (isObj(d.pieces)) {
    const { pieces } = d;
    for (const { id } of DRUM_PIECES) {
      if (typeof pieces[id] === 'number') values.pieces[id] = num(pieces[id], VOLUME, 1);
    }
  }
  return values;
}

const ULTRA_WARNING =
  t('Ultra low takes over the output device: other sound on it (YouTube, Spotify) is muted while it is on.');

let idSeq = 0;

const ENGINE_NOTES: Record<AudioEngineMode, string> = {
  standard: t('Built-in browser audio. Works with every output.'),
  low: t('Other apps keep playing.'),
  ultra: t('Takes over the output device: other sound on it (YouTube, Spotify) is muted while this is on.'),
};

export class SoundSettings {
  private values: SoundSettingsValues;
  private changeCb: ((values: SoundSettingsValues) => void) | null = null;
  private runSetupCb: (() => void) | null = null;
  private readonly loadingEl = SoundSettings.status('sound-loading');
  private readonly errorEl = SoundSettings.status('sound-error');
  private readonly outputSelect = el('select', 'output-select');
  private readonly outputMissingEl = SoundSettings.status('output-missing');
  private readonly onDeviceChange = (): void => void this.refreshDevices();
  private devices: OutputDevice[] = [];
  private readonly creditsEl = SoundSettings.status('sound-credits');
  private readonly engineButtons = new Map<AudioEngineMode, HTMLButtonElement>();
  private readonly engineNoteEl = el('p', 'engine-note');
  private readonly engineWarningEl = el('p', 'engine-warning', ULTRA_WARNING);
  private kitSelect: HTMLSelectElement | null = null;
  private readonly engineMissingEl = SoundSettings.status('engine-missing');
  private readonly engineReasonEl = SoundSettings.status('engine-reason');
  private engineSelectCb: ((mode: AudioEngineMode) => void) | null = null;
  private activeEngine: AudioEngineMode;
  private nativeStatus: NativeStatus = 'ready';
  private engineBusy = false;
  private lockPickers = false;
  private ultraDevice: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly kits: KitInfo[],
    values: SoundSettingsValues,
    private readonly listDevices: () => Promise<OutputDevice[]> = async () => [],
    private readonly quickHost?: HTMLElement,
    private readonly engineModes: readonly AudioEngineMode[] = AUDIO_ENGINE_MODES,
  ) {
    this.values = { ...values, pieces: { ...values.pieces } };
    this.activeEngine = values.audioEngine;
  }

  private static status(className: string): HTMLElement {
    const status = el('div', className);
    status.hidden = true;
    return status;
  }

  render(): void {
    const root = el('div', 'sound-settings');
    const quick = this.quickHost ?? root;
    this.quickHost?.replaceChildren();

    if (this.kits.length === 0) {
      const msg = el('p', 'sound-no-kits', `${t('No kits found: run')} `);
      msg.appendChild(el('code', '', 'npm run fetch-kits'));
      quick.appendChild(msg);
    } else {
      const select = el('select', 'kit-select');
      this.kitSelect = select;
      for (const kit of this.kits) {
        select.appendChild(option(kit.id, kit.name));
      }
      if (this.values.kitId && this.kits.some((k) => k.id === this.values.kitId)) select.value = this.values.kitId;
      select.addEventListener('change', () => {
        this.values.kitId = select.value;
        this.emit();
      });
      quick.appendChild(this.row(t('Kit'), select));
    }
    quick.append(this.loadingEl, this.errorEl);

    root.append(this.engineRow(), this.engineNoteEl, this.engineWarningEl, this.engineMissingEl, this.engineReasonEl);

    this.outputSelect.addEventListener('change', () => {
      this.values.outputDeviceId = this.outputSelect.value === 'default' ? null : this.outputSelect.value;
      this.updateOutputSelect();
      this.emit();
    });
    const hint = el(
      'p',
      'output-hint',
      t('Pick the device you listen on. Wired headphones or a fast output lower the delay; watch the Latency readout.'),
    );
    this.outputMissingEl.textContent = t('Saved device not connected');
    root.append(this.row(t('Output device'), this.outputSelect), hint, this.outputMissingEl);
    this.updateOutputSelect();
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.onDeviceChange);
    navigator.mediaDevices?.addEventListener?.('devicechange', this.onDeviceChange);
    void this.refreshDevices();

    quick.appendChild(
      this.volumeRow(
        t('Master volume'),
        this.slider('master-volume', 0, 100, Math.round(this.values.master * 100), (v) => {
          this.values.master = v / 100;
        }),
      ),
    );

    quick.appendChild(this.playAlongRow());

    const pieces = el('div', 'piece-volumes');
    for (const piece of DRUM_PIECES) {
      const input = this.slider('piece-volume', 0, 100, Math.round((this.values.pieces[piece.id] ?? 1) * 100), (v) => {
        this.values.pieces[piece.id] = v / 100;
      });
      input.dataset.piece = piece.id;
      pieces.appendChild(this.volumeRow(piece.name, input));
    }
    root.appendChild(pieces);

    root.appendChild(
      this.row(
        t('Hi-hat open threshold'),
        this.slider('hihat-threshold', 0, 127, this.values.hihatThreshold, (v) => {
          this.values.hihatThreshold = v;
        }),
      ),
    );

    root.appendChild(button('kc-btn run-setup', t('Run pad setup again'), () => this.runSetupCb?.()));

    root.appendChild(this.creditsEl);
    this.container.replaceChildren(root);
  }

  private engineRow(): HTMLElement {
    const row = el('div', 'sound-row engine-row');
    const seg = el('div', 'kc-seg engine-seg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', t('Audio engine'));
    const n = ++idSeq;
    this.engineNoteEl.id = `engine-note-${n}`;
    this.engineWarningEl.id = `engine-warning-${n}`;
    this.engineReasonEl.id = `engine-reason-${n}`;
    seg.setAttribute('aria-describedby', `${this.engineNoteEl.id} ${this.engineWarningEl.id} ${this.engineReasonEl.id}`);
    this.engineButtons.clear();
    for (const mode of this.engineModes) {
      const b = button('kc-seg-btn engine-btn', AUDIO_ENGINE_LABELS[mode], () => this.selectEngine(mode), ENGINE_NOTES[mode]);
      b.dataset.mode = mode;
      b.setAttribute('role', 'radio');
      b.addEventListener('keydown', (e) => this.onEngineKey(e, mode));
      this.engineButtons.set(mode, b);
      seg.appendChild(b);
    }
    this.engineReasonEl.setAttribute('aria-live', 'polite');
    row.append(el('span', '', t('Audio engine')), seg);
    this.updateEngineControl();
    return row;
  }

  private isEngineDisabled(mode: AudioEngineMode): boolean {
    return this.engineBusy || (mode !== 'standard' && this.nativeStatus !== 'ready');
  }

  private selectEngine(mode: AudioEngineMode): void {
    if (this.isEngineDisabled(mode)) return;
    this.values.audioEngine = mode;
    this.activeEngine = mode;
    this.ultraDevice = null;
    this.updateEngineControl();
    this.emit();
    this.engineSelectCb?.(mode);
  }

  private onEngineKey(e: KeyboardEvent, from: AudioEngineMode): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    if (this.engineBusy) return;
    const modes = this.engineModes;
    let i = modes.indexOf(from);
    for (let k = 0; k < modes.length; k++) {
      i = (i + step + modes.length) % modes.length;
      if (!this.isEngineDisabled(modes[i])) break;
    }
    const target = modes[i];
    this.selectEngine(target);
    this.engineButtons.get(target)?.focus();
  }

  private updateEngineControl(): void {
    for (const [mode, button] of this.engineButtons) {
      const on = mode === this.activeEngine;
      button.classList.toggle('on', on);
      button.setAttribute('aria-checked', String(on));
      button.setAttribute('aria-disabled', String(this.isEngineDisabled(mode)));
      button.tabIndex = on ? 0 : -1;
    }
    this.engineNoteEl.textContent =
      this.activeEngine === 'ultra' && this.ultraDevice
        ? t('Ultra low has {device} to itself: other sound on it (YouTube, Spotify) is muted while this is on.', { device: this.ultraDevice })
        : ENGINE_NOTES[this.activeEngine];
    this.engineWarningEl.hidden = this.activeEngine === 'ultra' || !this.engineModes.includes('ultra');
    this.engineMissingEl.hidden = this.nativeStatus === 'ready';
    this.engineMissingEl.textContent = this.nativeStatus === 'ready' ? '' : NATIVE_STATUS_TEXT[this.nativeStatus];
    if (this.kitSelect) this.kitSelect.disabled = this.engineBusy && this.lockPickers;
    this.outputSelect.disabled = this.engineBusy && this.lockPickers;
  }

  setNativeStatus(status: NativeStatus): void {
    this.nativeStatus = status;
    this.updateEngineControl();
  }

  setActiveEngine(mode: AudioEngineMode, reason: string | null, device: string | null = null): void {
    this.activeEngine = mode;
    this.ultraDevice = device;
    this.engineReasonEl.hidden = reason === null;
    this.engineReasonEl.textContent = reason ?? '';
    this.updateEngineControl();
  }

  setEngineBusy(busy: boolean, lockPickers = busy): void {
    this.engineBusy = busy;
    this.lockPickers = lockPickers;
    this.updateEngineControl();
  }

  onEngineSelect(cb: (mode: AudioEngineMode) => void): void {
    this.engineSelectCb = cb;
  }

  async setOutputDeviceId(id: string | null): Promise<void> {
    this.values.outputDeviceId = id;
    await this.refreshDevices();
  }

  async refreshDevices(): Promise<void> {
    try {
      this.devices = await this.listDevices();
    } catch {
      this.devices = [];
    }
    this.updateOutputSelect();
  }

  private updateOutputSelect(): void {
    const saved = this.values.outputDeviceId;
    const known = saved !== null && this.devices.some((d) => d.id === saved);
    const options = [{ id: 'default', label: t('System default') }, ...this.devices].map((d) => option(d.id, d.label));
    this.outputSelect.replaceChildren(...options);
    this.outputSelect.value = known ? saved : 'default';
    this.outputMissingEl.hidden = saved === null || known || this.devices.length === 0;
  }

  setLoading(p: LoadProgress | null): void {
    this.loadingEl.hidden = p === null;
    if (!p) return;
    const percent = p.total > 0 ? Math.round((p.loaded / p.total) * 100) : 0;
    this.loadingEl.textContent = t('Loading kit… {percent}%', { percent });
  }

  setError(message: string | null): void {
    this.errorEl.hidden = message === null;
    this.errorEl.textContent = message ?? '';
  }

  setCredits(text: string | null): void {
    this.creditsEl.hidden = !text;
    this.creditsEl.textContent = text ?? '';
  }

  onChange(cb: (values: SoundSettingsValues) => void): void {
    this.changeCb = cb;
  }

  onRunSetup(cb: () => void): void {
    this.runSetupCb = cb;
  }

  private emit(): void {
    this.changeCb?.({ ...this.values, pieces: { ...this.values.pieces } });
  }

  private row(label: string, control: HTMLElement): HTMLElement {
    const row = el('label', 'sound-row');
    row.append(el('span', '', label), control);
    return row;
  }

  private playAlongRow(): HTMLElement {
    const label = t('Play along with music');
    const help = t('Makes the drums sound fuller and leaves room for Spotify or YouTube, so they stop fighting. Soft and hard hits sound a little closer.');
    const toggle = button('kc-switch play-along', '', () => {
      this.values.playAlong = !this.values.playAlong;
      show();
      this.emit();
    }, help);
    toggle.setAttribute('role', 'switch');
    toggle.setAttribute('aria-label', label);
    toggle.appendChild(el('span', 'kc-switch-knob'));
    const show = (): void => {
      toggle.classList.toggle('on', this.values.playAlong);
      toggle.setAttribute('aria-checked', String(this.values.playAlong));
    };
    show();
    const row = el('div', 'sound-row play-along-row');
    const text = el('span', '', `${label} `);
    const info = el('span', 'info-tip', 'i');
    info.title = help;
    text.appendChild(info);
    row.append(text, toggle);
    return row;
  }

  private volumeRow(label: string, input: HTMLInputElement): HTMLElement {
    const row = this.row(label, input);
    row.classList.add('volume-row');
    const readout = el('span', 'volume-readout');
    // Screen readers get the value from the slider itself.
    readout.setAttribute('aria-hidden', 'true');
    const show = (): void => {
      readout.textContent = `${input.value}%`;
      input.setAttribute('aria-valuetext', readout.textContent);
    };
    show();
    input.addEventListener('input', show);
    row.appendChild(readout);
    return row;
  }

  private slider(className: string, min: number, max: number, value: number, apply: (v: number) => void): HTMLInputElement {
    const input = el('input', className);
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    const fill = (): void => input.style.setProperty('--fill', `${((Number(input.value) - min) / (max - min)) * 100}%`);
    fill();
    input.addEventListener('input', () => {
      fill();
      apply(Number(input.value));
      this.emit();
    });
    return input;
  }
}
