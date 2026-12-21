/**
 * The Audio engine switch: Standard (Web Audio), Low latency (native shared) and Ultra low
 * (native exclusive), and the fallback rules when a native mode fails.
 */
import type { OutputDevice } from './audio-engine';
import { findDevice, normalizeDeviceLabel } from '../../shared/device-label';
import { messageOf } from '../../shared/errors';
import type { NativeMode, NativeStatus } from '../../shared/ipc';
import { NativeEngineError, NativeFailure } from './native-audio-engine';

export const AUDIO_ENGINE_MODES = ['standard', 'low', 'ultra'] as const;
export type AudioEngineMode = (typeof AUDIO_ENGINE_MODES)[number];

export const AUDIO_ENGINE_LABELS: Record<AudioEngineMode, string> = {
  standard: 'Standard',
  low: 'Low latency',
  ultra: 'Ultra low',
};

export const NATIVE_MODE_FOR: Record<Exclude<AudioEngineMode, 'standard'>, NativeMode> = {
  low: 'shared',
  ultra: 'exclusive',
};

/** Why the native modes cannot be used. */
export const NATIVE_STATUS_TEXT: Record<Exclude<NativeStatus, 'ready'>, string> = {
  missing: 'Native engine not built (npm run build:engine)',
  unsupported: 'Low latency modes are Windows-only',
};

export function isAudioEngineMode(v: unknown): v is AudioEngineMode {
  return typeof v === 'string' && (AUDIO_ENGINE_MODES as readonly string[]).includes(v);
}

/**
 * Where to go when `mode` fails. A missing or crashed engine goes straight to Standard: the
 * sidecar is restarted only when the user picks a native mode again.
 */
export function fallbackFor(mode: AudioEngineMode, failure: NativeFailure): AudioEngineMode {
  if (mode === 'ultra' && (failure === 'open-failed' || failure === 'stopped' || failure === 'timeout')) return 'low';
  return 'standard';
}

/** One sentence for Sound settings: what went wrong and what is used now. */
export function failureReason(
  mode: AudioEngineMode,
  failure: NativeFailure,
  detail: string,
  next: AudioEngineMode,
  device: string | null = null,
): string {
  const using = AUDIO_ENGINE_LABELS[next];
  switch (failure) {
    case 'missing':
      return `${NATIVE_STATUS_TEXT.missing}. Using ${using}.`;
    case 'unsupported':
      return `${NATIVE_STATUS_TEXT.unsupported}. Using ${using}.`;
    case 'crashed':
      return `The native engine stopped unexpectedly. Using ${using}; pick the mode again to retry.`;
    case 'timeout':
      return `The native engine did not answer in time (${detail}). Using ${using}.`;
    case 'stopped':
      return `The output device was lost (unplugged?). Using ${using}.`;
    case 'open-failed':
      return `${AUDIO_ENGINE_LABELS[mode]} could not open ${device ?? 'the default device'}: ${detail}. Using ${using}.`;
  }
}

const failureOf = (e: unknown): NativeFailure => (e instanceof NativeEngineError ? e.failure : 'open-failed');
const deviceOf = (e: unknown): string | null => (e instanceof NativeEngineError ? e.device ?? null : null);

/**
 * Starts `requested`, walking down the fallback chain on failure. Returns the mode that started
 * and the reason for the last fallback (null when the requested mode started). Standard failing
 * is not recoverable and rethrows.
 */
export async function activateMode(
  requested: AudioEngineMode,
  start: (mode: AudioEngineMode) => Promise<void>,
): Promise<{ mode: AudioEngineMode; reason: string | null }> {
  let mode = requested;
  let reason: string | null = null;
  for (;;) {
    try {
      await start(mode);
      return { mode, reason };
    } catch (e) {
      if (mode === 'standard') throw e;
      const failure = failureOf(e);
      const next = fallbackFor(mode, failure);
      reason = failureReason(mode, failure, messageOf(e), next, deviceOf(e));
      mode = next;
    }
  }
}

/** Finds the same output device in another engine's list by its name (ids differ per engine): exact first, then normalized. */
export function matchDeviceByLabel(devices: OutputDevice[], label: string | null): string | null {
  if (!label) return null;
  return findDevice(devices, label, (d) => d.label)?.id ?? null;
}

/**
 * Moves the saved output device to another engine. Standard uses Chromium device ids, the native
 * modes use device names. An id that already fits, or a saved device that is not connected, is kept.
 */
export function translateDeviceId(id: string | null, target: 'web' | 'native', webDevices: OutputDevice[]): string | null {
  if (!id) return null;
  const web = webDevices.find((d) => d.id === id);
  if (target === 'native') return web ? normalizeDeviceLabel(web.label) : id;
  return web ? id : matchDeviceByLabel(webDevices, id) ?? id;
}
