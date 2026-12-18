import type { LoadProgress } from '../audio/audio-engine';
import { DRUM_PIECES } from '../drums/drum-map';
import type { DrumPieceId } from '../drums/drum-types';
import type { KitInfo } from '../../main/kit-protocol';

export interface SoundSettingsValues {
  kitId: string | null;
  master: number;
  pieces: Partial<Record<DrumPieceId, number>>;
  hihatThreshold: number;
}

export const DEFAULT_SOUND_SETTINGS: SoundSettingsValues = {
  kitId: null,
  master: 0.8,
  pieces: {},
  hihatThreshold: 64,
};

/** Kit picker, volumes, hi-hat threshold, load status, credits and the pad-setup button. */
export class SoundSettings {
  private values: SoundSettingsValues;
  private changeCb: ((values: SoundSettingsValues) => void) | null = null;
  private runSetupCb: (() => void) | null = null;
  private readonly loadingEl = SoundSettings.status('sound-loading');
  private readonly errorEl = SoundSettings.status('sound-error');
  private readonly creditsEl = SoundSettings.status('sound-credits');

  constructor(
    private readonly container: HTMLElement,
    private readonly kits: KitInfo[],
    values: SoundSettingsValues,
  ) {
    this.values = { ...values, pieces: { ...values.pieces } };
  }

  private static status(className: string): HTMLElement {
    const el = document.createElement('div');
    el.className = className;
    el.hidden = true;
    return el;
  }

  render(): void {
    const root = document.createElement('div');
    root.className = 'sound-settings';

    if (this.kits.length === 0) {
      const msg = document.createElement('p');
      msg.className = 'sound-no-kits';
      const code = document.createElement('code');
      code.textContent = 'npm run fetch-kits';
      msg.append('No kits found: run ', code);
      root.appendChild(msg);
    } else {
      const select = document.createElement('select');
      select.className = 'kit-select';
      for (const kit of this.kits) {
        const option = document.createElement('option');
        option.value = kit.id;
        option.textContent = kit.name;
        select.appendChild(option);
      }
      if (this.values.kitId && this.kits.some((k) => k.id === this.values.kitId)) select.value = this.values.kitId;
      select.addEventListener('change', () => {
        this.values.kitId = select.value;
        this.emit();
      });
      root.appendChild(this.row('Kit', select));
    }
    root.append(this.loadingEl, this.errorEl);

    root.appendChild(
      this.row(
        'Master volume',
        this.slider('master-volume', 0, 100, Math.round(this.values.master * 100), (v) => {
          this.values.master = v / 100;
        }),
      ),
    );

    const pieces = document.createElement('div');
    pieces.className = 'piece-volumes';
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

    const setup = document.createElement('button');
    setup.type = 'button';
    setup.className = 'run-setup';
    setup.textContent = 'Run pad setup again';
    setup.addEventListener('click', () => this.runSetupCb?.());
    root.appendChild(setup);

    root.appendChild(this.creditsEl);
    this.container.replaceChildren(root);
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
    const row = document.createElement('label');
    row.className = 'sound-row';
    const text = document.createElement('span');
    text.textContent = label;
    row.append(text, control);
    return row;
  }

  private slider(className: string, min: number, max: number, value: number, apply: (v: number) => void): HTMLInputElement {
    const input = document.createElement('input');
    input.type = 'range';
    input.className = className;
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    input.addEventListener('input', () => {
      apply(Number(input.value));
      this.emit();
    });
    return input;
  }
}
