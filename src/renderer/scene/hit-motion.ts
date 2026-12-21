export type MotionKind = 'drum' | 'cymbal' | 'hihat';

export interface MotionState {
  t: number;
  v: number;
  amp: number;
}

export interface MotionFrame {
  state: MotionState;
  offsetY: number;
  rotX: number;
  rotZ: number;
  spinY: number;
  flash: number;
  lift: number;
}

const FLASH_MAX: Record<MotionKind, number> = { drum: 0.18, cymbal: 0.15, hihat: 0.15 };
const AMP_STEP: Record<MotionKind, number> = { drum: 0, cymbal: 0.16, hihat: 0.03 };
const AMP_CAP: Record<MotionKind, number> = { drum: 0, cymbal: 0.3, hihat: 0.05 };
const AMP_DECAY: Record<MotionKind, number> = { drum: 0, cymbal: 1.3, hihat: 6 };

export const restingMotion = (): MotionState => ({ t: 99, v: 1, amp: 0 });

export const isResting = (s: MotionState): boolean => s.t > 1 && s.amp < 1e-4;

export function hitMotion(kind: MotionKind, s: MotionState, velocity: number): MotionState {
  const v = Math.max(0, Math.min(127, velocity)) / 127;
  const amp = kind === 'drum' ? s.amp : Math.min(AMP_CAP[kind], s.amp + AMP_STEP[kind] * v);
  return { t: 0, v, amp };
}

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
