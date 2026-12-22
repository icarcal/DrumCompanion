// Beat times in seconds. Each beat is computed from an anchor beat, never by adding intervals, so nothing builds up.
export class BeatClock {
  private anchorTime: number;
  private anchorIndex = 0;
  private secondsPerBeat: number;

  constructor(startTime: number, bpm: number) {
    this.anchorTime = startTime;
    this.secondsPerBeat = 60 / bpm;
  }

  beatTime(index: number): number {
    return this.anchorTime + (index - this.anchorIndex) * this.secondsPerBeat;
  }

  // The first beat at or after `now` keeps its time; the new tempo applies after it.
  retempo(bpm: number, now: number): void {
    const due = this.firstAtOrAfter(now);
    this.anchorTime = this.beatTime(due);
    this.anchorIndex = due;
    this.secondsPerBeat = 60 / bpm;
  }

  beatsIn(from: number, to: number): number[] {
    const beats: number[] = [];
    for (let k = this.firstAtOrAfter(from); this.beatTime(k) < to; k++) beats.push(k);
    return beats;
  }

  private firstAtOrAfter(time: number): number {
    let k = Math.max(this.anchorIndex, this.anchorIndex + Math.ceil((time - this.anchorTime) / this.secondsPerBeat));
    while (k > this.anchorIndex && this.beatTime(k - 1) >= time) k--;
    while (this.beatTime(k) < time) k++;
    return k;
  }
}
