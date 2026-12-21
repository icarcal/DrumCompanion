/**
 * Pure hit animation math, ported from the approved mockup's `animatePieces`.
 * No three.js here, so it can be unit tested under jsdom.
 */
export type MotionKind = 'drum' | 'cymbal' | 'hihat';

export interface MotionState {
  /** Seconds since the last hit. */
  t: number;
  /** Velocity of the last hit, 0..1. */
  v: number;
  /** Wobble amplitude (cymbals and hi-hat only). */
  amp: number;
}

export interface MotionFrame {
  state: MotionState;
  /** Drum shell vertical shake, in metres. */
  offsetY: number;
  /** Added to the piece's resting X rotation. */
  rotX: number;
  /** Added to the piece's resting Z rotation. */
  rotZ: number;
  /** Extra Y spin to add this frame (cymbals keep turning slowly after a hit). */
  spinY: number;
  /** Emissive intensity for the head / cymbal flash. */
  flash: number;
  /** Hi-hat top cymbal lift, in metres. */
  lift: number;
}

const FLASH_MAX: Record<MotionKind, number> = { drum: 0.18, cymbal: 0.15, hihat: 0.15 };
const AMP_STEP: Record<MotionKind, number> = { drum: 0, cymbal: 0.16, hihat: 0.03 };
const AMP_CAP: Record<MotionKind, number> = { drum: 0, cymbal: 0.3, hihat: 0.05 };
const AMP_DECAY: Record<MotionKind, number> = { drum: 0, cymbal: 1.3, hihat: 6 };

export const restingMotion = (): MotionState => ({ t: 99, v: 1, amp: 0 });

/** True once the last hit's shake, wobble and flash are too small to see. */
export const isResting = (s: MotionState): boolean => s.t > 1 && s.amp < 1e-4;

/** State right after a hit with MIDI velocity 0..127. */
export function hitMotion(kind: MotionKind, s: MotionState, velocity: number): MotionState {
  const v = Math.max(0, Math.min(127, velocity)) / 127;
  const amp = kind === 'drum' ? s.amp : Math.min(AMP_CAP[kind], s.amp + AMP_STEP[kind] * v);
  return { t: 0, v, amp };
}

/** Advance by dt seconds and return the new state plus the transforms to apply. */
export function stepMotion(kind: MotionKind, s: MotionState, dt: number): MotionFrame {
  const t = s.t + dt;
  const amp = kind === 'drum' ? s.amp : s.amp * Math.exp(-dt * AMP_DECAY[kind]);
  const flash = Math.max(0, 1 - t * 6) * s.v * FLASH_MAX[kind];
  const frame: MotionFrame = { state: { t, v: s.v, amp }, offsetY: 0, rotX: 0, rotZ: 0, spinY: 0, flash, lift: 0 };

  if (kind === 'drum') {
    frame.offsetY = Math.exp(-t * 22) * Math.sin(t * 70) * 0.012 * s.v;
  } else if (kind === 'hihat') {
    frame.rotX = amp * Math.sin(t * 30);
    frame.lift = Math.max(0, 0.012 * (1 - t * 10)) * s.v;
  } else {
    frame.rotX = amp * Math.sin(t * 13) * 0.6;
    frame.rotZ = amp * Math.cos(t * 10.5) * 0.3;
    frame.spinY = dt * amp * 0.8;
  }
  return frame;
}
