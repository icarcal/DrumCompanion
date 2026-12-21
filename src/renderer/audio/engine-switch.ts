import type { OutputDevice } from './audio-engine';
import { findDevice, normalizeDeviceLabel } from '../../shared/device-label';
import { messageOf } from '../../shared/errors';
import type { NativeMode, NativeStatus } from '../../shared/ipc';
import { NativeEngineError, NativeFailure } from './native-audio-engine';
import { t } from '../i18n/i18n';

export const AUDIO_ENGINE_MODES = ['standard', 'low', 'ultra'] as const;
export type AudioEngineMode = (typeof AUDIO_ENGINE_MODES)[number];

export const AUDIO_ENGINE_LABELS: Record<AudioEngineMode, string> = {
  standard: t('Standard'),
  low: t('Low latency'),
  ultra: t('Ultra low'),
};

export const NATIVE_MODE_FOR: Record<Exclude<AudioEngineMode, 'standard'>, NativeMode> = {
  low: 'shared',
  ultra: 'exclusive',
};

export const NATIVE_STATUS_TEXT: Record<Exclude<NativeStatus, 'ready'>, string> = {
  missing: t('Native engine not built (npm run build:engine)'),
  unsupported: t('Low latency modes need Windows or macOS'),
};

export function isAudioEngineMode(v: unknown): v is AudioEngineMode {
  return typeof v === 'string' && (AUDIO_ENGINE_MODES as readonly string[]).includes(v);
}

export function engineModesFor(platform: string | undefined): readonly AudioEngineMode[] {
  return platform === 'darwin' ? AUDIO_ENGINE_MODES.filter((mode) => mode !== 'ultra') : AUDIO_ENGINE_MODES;
}

export function supportedMode(mode: AudioEngineMode, modes: readonly AudioEngineMode[]): AudioEngineMode {
  return modes.includes(mode) ? mode : 'low';
}

export function fallbackFor(mode: AudioEngineMode, failure: NativeFailure): AudioEngineMode {
  if (mode === 'ultra' && (failure === 'open-failed' || failure === 'stopped' || failure === 'timeout')) return 'low';
  return 'standard';
}

export function failureReason(
  mode: AudioEngineMode,
  failure: NativeFailure,
  detail: string,
  next: AudioEngineMode,
  device: string | null = null,
): string {
  const engine = AUDIO_ENGINE_LABELS[next];
  switch (failure) {
    case 'missing':
      return t('{problem}. Using {engine}.', { problem: NATIVE_STATUS_TEXT.missing, engine });
    case 'unsupported':
      return t('{problem}. Using {engine}.', { problem: NATIVE_STATUS_TEXT.unsupported, engine });
    case 'crashed':
      return t('The native engine stopped unexpectedly. Using {engine}; pick the mode again to retry.', { engine });
    case 'timeout':
      return t('The native engine did not answer in time ({detail}). Using {engine}.', { detail, engine });
    case 'stopped':
      return t('The output device was lost (unplugged?). Using {engine}.', { engine });
    case 'open-failed':
      return t('{mode} could not open {device}: {detail}. Using {engine}.', {
        mode: AUDIO_ENGINE_LABELS[mode],
        device: device ?? t('the default device'),
        detail,
        engine,
      });
  }
}

const failureOf = (e: unknown): NativeFailure => (e instanceof NativeEngineError ? e.failure : 'open-failed');
const deviceOf = (e: unknown): string | null => (e instanceof NativeEngineError ? e.device ?? null : null);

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

export function matchDeviceByLabel(devices: OutputDevice[], label: string | null): string | null {
  if (!label) return null;
  return findDevice(devices, label, (d) => d.label)?.id ?? null;
}

export function translateDeviceId(id: string | null, target: 'web' | 'native', webDevices: OutputDevice[]): string | null {
  if (!id) return null;
  const web = webDevices.find((d) => d.id === id);
  if (target === 'native') return web ? normalizeDeviceLabel(web.label) : id;
  return web ? id : matchDeviceByLabel(webDevices, id) ?? id;
}
