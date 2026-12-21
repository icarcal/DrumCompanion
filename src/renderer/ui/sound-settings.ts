import type { LoadProgress, OutputDevice } from '../audio/audio-engine';
import { DRUM_PIECES } from '../drums/drum-map';
import type { DrumPieceId } from '../drums/drum-types';
import type { KitInfo, NativeStatus } from '../../shared/ipc';
import { isObj, num } from '../../shared/parse';
import { button, el, option } from './dom';
import { AUDIO_ENGINE_LABELS, AUDIO_ENGINE_MODES, AudioEngineMode, NATIVE_STATUS_TEXT, isAudioEngineMode } from '../audio/engine-switch';

export interface SoundSettingsValues {
  kitId: string | null;
  master: number;
  pieces: Partial<Record<DrumPieceId, number>>;
  hihatThreshold: number;
  /** Output device id for the current engine (the device name in the native modes); null is the system default. */
  outputDeviceId: string | null;
  /** The audio engine the user picked (the active one may differ after a fallback). */
  audioEngine: AudioEngineMode;
}

export const DEFAULT_SOUND_SETTINGS: SoundSettingsValues = {
  kitId: null,
  master: 0.8,
  pieces: {},
  hihatThreshold: 64,
  outputDeviceId: null,
  audioEngine: 'standard',
};

const VOLUME = { min: 0, max: 1 };

/** Validates stored sound settings field by field; anything unreadable gets the default. */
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
  'Ultra low takes over the output device: other sound on it (YouTube, Spotify) is muted while it is on.';

let idSeq = 0;

const ENGINE_NOTES: Record<AudioEngineMode, string> = {
  standard: 'Built-in browser audio. Works with every output.',
  low: 'Other apps keep playing.',
  ultra: 'Takes over the output device: other sound on it (YouTube, Spotify) is muted while this is on.',
};

/** Kit picker, volumes, hi-hat threshold, load status, credits and the pad-setup button. */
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
  /** The mode actually running (differs from values.audioEngine after a fallback). */
  private activeEngine: AudioEngineMode;
  private nativeStatus: NativeStatus = 'ready';
  private engineBusy = false;
  private lockPickers = false;
  /** The device Ultra low has to itself, for the note. */
  private ultraDevice: string | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly kits: KitInfo[],
    values: SoundSettingsValues,
    private readonly listDevices: () => Promise<OutputDevice[]> = async () => [],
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

    if (this.kits.length === 0) {
      const msg = el('p', 'sound-no-kits', 'No kits found: run ');
      msg.appendChild(el('code', '', 'npm run fetch-kits'));
      root.appendChild(msg);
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
      root.appendChild(this.row('Kit', select));
    }
    root.append(this.loadingEl, this.errorEl);

    root.append(this.engineRow(), this.engineNoteEl, this.engineWarningEl, this.engineMissingEl, this.engineReasonEl);

    this.outputSelect.addEventListener('change', () => {
      this.values.outputDeviceId = this.outputSelect.value === 'default' ? null : this.outputSelect.value;
      this.updateOutputSelect();
      this.emit();
    });
    const hint = el(
      'p',
      'output-hint',
      'Pick the device you listen on. Wired headphones or a fast output lower the delay; watch the Latency readout.',
    );
    this.outputMissingEl.textContent = 'Saved device not connected';
    root.append(this.row('Output device', this.outputSelect), hint, this.outputMissingEl);
    this.updateOutputSelect();
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.onDeviceChange);
    navigator.mediaDevices?.addEventListener?.('devicechange', this.onDeviceChange);
    void this.refreshDevices();

    root.appendChild(
      this.row(
        'Master volume',
        this.slider('master-volume', 0, 100, Math.round(this.values.master * 100), (v) => {
          this.values.master = v / 100;
        }),
      ),
    );

    const pieces = el('div', 'piece-volumes');
    for (const piece of DRUM_PIECES) {
      const input = this.slider('piece-volume', 0, 100, Math.round((this.values.pieces[piece.id] ?? 1) * 100), (v) => {
        this.values.pieces[piece.id] = v / 100;
      });
      input.dataset.piece = piece.id;
      pieces.appendChild(this.row(piece.name, input));
    }
    root.appendChild(pieces);

    root.appendChild(
      this.row(
        'Hi-hat open threshold',
        this.slider('hihat-threshold', 0, 127, this.values.hihatThreshold, (v) => {
          this.values.hihatThreshold = v;
        }),
      ),
    );

    root.appendChild(button('kc-btn run-setup', 'Run pad setup again', () => this.runSetupCb?.()));

    root.appendChild(this.creditsEl);
    this.container.replaceChildren(root);
  }

  private engineRow(): HTMLElement {
    // A div, not a <label>: a label would forward clicks on its text to the first button.
    const row = el('div', 'sound-row engine-row');
    const seg = el('div', 'kc-seg engine-seg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', 'Audio engine');
    const n = ++idSeq;
    this.engineNoteEl.id = `engine-note-${n}`;
    this.engineWarningEl.id = `engine-warning-${n}`;
    this.engineReasonEl.id = `engine-reason-${n}`;
    seg.setAttribute('aria-describedby', `${this.engineNoteEl.id} ${this.engineWarningEl.id} ${this.engineReasonEl.id}`);
    this.engineButtons.clear();
    for (const mode of AUDIO_ENGINE_MODES) {
      const b = button('kc-seg-btn engine-btn', AUDIO_ENGINE_LABELS[mode], () => this.selectEngine(mode), ENGINE_NOTES[mode]);
      b.dataset.mode = mode;
      b.setAttribute('role', 'radio');
      b.addEventListener('keydown', (e) => this.onEngineKey(e, mode));
      this.engineButtons.set(mode, b);
      seg.appendChild(b);
    }
    this.engineReasonEl.setAttribute('aria-live', 'polite');
    row.append(el('span', '', 'Audio engine'), seg);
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
    this.ultraDevice = null; // named once the switch has opened it
    this.updateEngineControl();
    this.emit();
    this.engineSelectCb?.(mode);
  }

  /** Radio group keys: arrows move to the next enabled option and select it (wrapping). */
  private onEngineKey(e: KeyboardEvent, from: AudioEngineMode): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    if (this.engineBusy) return;
    const modes = AUDIO_ENGINE_MODES;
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
      // aria-disabled, not disabled: a disabled button would drop keyboard focus mid-switch.
      button.setAttribute('aria-disabled', String(this.isEngineDisabled(mode)));
      button.tabIndex = on ? 0 : -1;
    }
    this.engineNoteEl.textContent =
      this.activeEngine === 'ultra' && this.ultraDevice
        ? `Ultra low has ${this.ultraDevice} to itself: other sound on it (YouTube, Spotify) is muted while this is on.`
        : ENGINE_NOTES[this.activeEngine];
    this.engineWarningEl.hidden = this.activeEngine === 'ultra';
    this.engineMissingEl.hidden = this.nativeStatus === 'ready';
    this.engineMissingEl.textContent = this.nativeStatus === 'ready' ? '' : NATIVE_STATUS_TEXT[this.nativeStatus];
    if (this.kitSelect) this.kitSelect.disabled = this.engineBusy && this.lockPickers;
    this.outputSelect.disabled = this.engineBusy && this.lockPickers;
  }

  /** Native options are disabled, with a note, unless the engine is ready. */
  setNativeStatus(status: NativeStatus): void {
    this.nativeStatus = status;
    this.updateEngineControl();
  }

  /** Shows the running mode and, after a fallback, why. */
  setActiveEngine(mode: AudioEngineMode, reason: string | null, device: string | null = null): void {
    this.activeEngine = mode;
    this.ultraDevice = device;
    this.engineReasonEl.hidden = reason === null;
    this.engineReasonEl.textContent = reason ?? '';
    this.updateEngineControl();
  }

  /** Locks the control and the kit/output pickers while an engine switch (and kit reload) runs. */
  setEngineBusy(busy: boolean, lockPickers = busy): void {
    this.engineBusy = busy;
    this.lockPickers = lockPickers;
    this.updateEngineControl();
  }

  /** Called on every click, also on the mode already shown (that retries after a crash). */
  onEngineSelect(cb: (mode: AudioEngineMode) => void): void {
    this.engineSelectCb = cb;
  }

  /** The engine changed and so did device ids: take the new id and reload the list. */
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
    const options = [{ id: 'default', label: 'System default' }, ...this.devices].map((d) => option(d.id, d.label));
    this.outputSelect.replaceChildren(...options);
    this.outputSelect.value = known ? saved : 'default';
    // Only claim "not connected" once the device list has loaded.
    this.outputMissingEl.hidden = saved === null || known || this.devices.length === 0;
  }

  setLoading(p: LoadProgress | null): void {
    this.loadingEl.hidden = p === null;
    if (!p) return;
    const percent = p.total > 0 ? Math.round((p.loaded / p.total) * 100) : 0;
    this.loadingEl.textContent = `Loading kit… ${percent}%`;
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
