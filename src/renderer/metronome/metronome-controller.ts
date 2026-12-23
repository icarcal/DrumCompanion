import type { AudioEngine } from '../audio/audio-engine';
import type { ClickPlan } from './click-samples';
import { Meter, MetronomeSettings, beatsPerBar, parseMetronomeSettings } from './metronome-settings';

export interface MetronomeView {
  setRunning(on: boolean): void;
  showBeat(barBeat: number | null): void;
  setSettings(s: MetronomeSettings): void;
  setKitHihatMissing(missing: boolean): void;
  setLocked(locked: boolean): void;
}

// What a lesson fixes while it is open; the user's own tempo and meter come back when it is lifted.
export interface MetronomeLock {
  bpm: number;
  meter: Meter;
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
    setLocked: (locked) => view.setLocked(locked),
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
  private locked: MetronomeLock | null = null;
  private readonly startListeners = new Set<(at: number) => void>();
  private readonly haltListeners = new Set<() => void>();

  constructor(private readonly deps: MetronomeDeps) {
    this.s = deps.initial;
    this.now = deps.now ?? (() => performance.now());
    deps.view.setSettings(this.effective());
    deps.view.setRunning(false);
  }

  get settings(): MetronomeSettings {
    return this.s;
  }

  get running(): boolean {
    return this.on;
  }

  start(): void {
    if (!this.on) this.toggle();
  }

  stop(): void {
    if (this.on) this.toggle();
  }

  // While locked, the lesson's tempo and meter play and show; changes to them are ignored, and nothing about the lock is saved.
  lock(o: MetronomeLock | null): void {
    this.locked = o;
    this.deps.view.setLocked(o !== null);
    this.deps.view.setSettings(this.effective());
    if (this.on && this.ready) this.begin();
  }

  // Called with the time the engine's metronome really started (which can be later than start(), while the audio is busy).
  onStart(cb: (at: number) => void): () => void {
    this.startListeners.add(cb);
    return () => this.startListeners.delete(cb);
  }

  // Called when a running metronome stops: by stop(), or because the audio went busy or failed.
  onHalt(cb: () => void): () => void {
    this.haltListeners.add(cb);
    return () => this.haltListeners.delete(cb);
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
    if (this.locked) {
      const { bpm: _bpm, meter: _meter, ...rest } = patch;
      patch = rest;
    }
    this.s = parseMetronomeSettings({ ...this.s, ...patch });
    this.deps.view.setSettings(this.effective());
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

  private effective(): MetronomeSettings {
    return this.locked ? { ...this.s, bpm: this.locked.bpm, meter: this.locked.meter } : this.s;
  }

  private plan(): ClickPlan {
    const { bpm, meter, sound, volume } = this.effective();
    return { bpm, beatsPerBar: beatsPerBar(meter), sound, volume };
  }

  private begin(): void {
    this.halt();
    this.deps.engine().startMetronome(this.plan());
    this.timer = setInterval(() => this.tick(), TICK_MS);
    const at = this.now();
    for (const cb of [...this.startListeners]) cb(at);
  }

  private halt(): void {
    if (this.timer) for (const cb of [...this.haltListeners]) cb();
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
    const elapsed = Math.floor((this.now() - this.anchor.at) / (60000 / this.effective().bpm));
    const barBeat = (this.anchor.barBeat + Math.max(0, elapsed)) % beatsPerBar(this.effective().meter);
    if (barBeat === this.shown) return;
    this.shown = barBeat;
    this.deps.view.showBeat(barBeat);
  }
}
