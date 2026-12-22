import type { AudioEngine } from '../audio/audio-engine';
import type { ClickPlan } from './click-samples';
import { MetronomeSettings, beatsPerBar, parseMetronomeSettings } from './metronome-settings';

export interface MetronomeView {
  setRunning(on: boolean): void;
  showBeat(barBeat: number | null): void;
  setSettings(s: MetronomeSettings): void;
  setKitHihatMissing(missing: boolean): void;
}

export interface MetronomeDeps {
  engine: () => AudioEngine;
  view: MetronomeView;
  save: (s: MetronomeSettings) => void;
  initial: MetronomeSettings;
  now?: () => number;
}

const POLL_MS = 250;
const TICK_MS = 20;

// Owns the metronome settings and on/off state, and drives whichever audio engine is active.
// The beat lights follow the engine's own beat position, polled, and are moved on between polls.
// Tells the app to keep time (full-speed timers even when the window is hidden) exactly while the metronome runs.
export function keepingTime(view: MetronomeView, keepTime: (on: boolean) => void): MetronomeView {
  return {
    setRunning: (on) => {
      keepTime(on);
      view.setRunning(on);
    },
    showBeat: (barBeat) => view.showBeat(barBeat),
    setSettings: (s) => view.setSettings(s),
    setKitHihatMissing: (missing) => view.setKitHihatMissing(missing),
  };
}

export class MetronomeController {
  private s: MetronomeSettings;
  private on = false;
  private ready = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastPoll = -Infinity;
  private gen = 0;
  private anchor: { barBeat: number; at: number } | null = null;
  private shown: number | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: MetronomeDeps) {
    this.s = deps.initial;
    this.now = deps.now ?? (() => performance.now());
    deps.view.setSettings(this.s);
    deps.view.setRunning(false);
  }

  get settings(): MetronomeSettings {
    return this.s;
  }

  get running(): boolean {
    return this.on;
  }

  toggle(): void {
    if (this.on) {
      this.on = false;
      this.deps.view.setRunning(false);
      if (this.ready) this.deps.engine().stopMetronome();
      this.halt();
      return;
    }
    this.on = true;
    this.deps.view.setRunning(true);
    if (this.ready) this.begin();
  }

  update(patch: Partial<MetronomeSettings>): void {
    this.s = parseMetronomeSettings({ ...this.s, ...patch });
    this.deps.view.setSettings(this.s);
    this.deps.save(this.s);
    if (this.on && this.ready) this.deps.engine().startMetronome(this.plan());
  }

  audioBusy(): void {
    this.ready = false;
    if (!this.on) return;
    this.deps.engine().stopMetronome();
    this.halt();
  }

  audioReady(): void {
    this.ready = true;
    this.deps.view.setKitHihatMissing(!this.deps.engine().hasKitHihat());
    if (this.on) this.begin();
  }

  audioFailed(): void {
    this.ready = false;
    if (!this.on) return;
    this.on = false;
    this.deps.view.setRunning(false);
    this.halt();
  }

  private plan(): ClickPlan {
    const { bpm, meter, sound, volume } = this.s;
    return { bpm, beatsPerBar: beatsPerBar(meter), sound, volume };
  }

  private begin(): void {
    this.halt();
    this.deps.engine().startMetronome(this.plan());
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private halt(): void {
    this.gen++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.lastPoll = -Infinity;
    this.anchor = null;
    this.shown = null;
    this.deps.view.showBeat(null);
  }

  private tick(): void {
    const now = this.now();
    if (now - this.lastPoll >= POLL_MS) {
      this.lastPoll = now;
      const gen = this.gen;
      this.deps
        .engine()
        .metronomePosition()
        .then((p) => {
          if (gen !== this.gen || !p) return;
          this.anchor = { barBeat: p.barBeat, at: this.now() - p.msSinceBeat };
          this.light();
        })
        .catch(() => {});
    }
    this.light();
  }

  private light(): void {
    if (!this.anchor) return;
    const elapsed = Math.floor((this.now() - this.anchor.at) / (60000 / this.s.bpm));
    const barBeat = (this.anchor.barBeat + Math.max(0, elapsed)) % beatsPerBar(this.s.meter);
    if (barBeat === this.shown) return;
    this.shown = barBeat;
    this.deps.view.showBeat(barBeat);
  }
}
