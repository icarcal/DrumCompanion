import { NativeEngineError } from '../native-audio-engine';
import {
  AudioEngineMode,
  activateMode,
  engineModesFor,
  fallbackFor,
  isAudioEngineMode,
  matchDeviceByLabel,
  supportedMode,
  translateDeviceId,
} from '../engine-switch';

describe('isAudioEngineMode', () => {
  it('accepts only the three modes', () => {
    expect(['standard', 'low', 'ultra'].every(isAudioEngineMode)).toBe(true);
    for (const bad of ['', 'Low', 'exclusive', null, 3, {}]) expect(isAudioEngineMode(bad)).toBe(false);
  });
});

describe('engine modes per platform', () => {
  it('leaves Ultra low out on macOS, which has no exclusive mode', () => {
    expect(engineModesFor('win32')).toEqual(['standard', 'low', 'ultra']);
    expect(engineModesFor('darwin')).toEqual(['standard', 'low']);
  });

  it('turns a saved Ultra low into Low latency where it is not offered', () => {
    expect(supportedMode('ultra', engineModesFor('darwin'))).toBe('low');
    expect(supportedMode('ultra', engineModesFor('win32'))).toBe('ultra');
    expect(supportedMode('standard', engineModesFor('darwin'))).toBe('standard');
  });
});

describe('fallbackFor', () => {
  it('Ultra low drops to Low latency when exclusive is refused or the device stops', () => {
    expect(fallbackFor('ultra', 'open-failed')).toBe('low');
    expect(fallbackFor('ultra', 'stopped')).toBe('low');
  });
  it('a missing or crashed engine goes straight to Standard (no restart until re-selected)', () => {
    expect(fallbackFor('ultra', 'missing')).toBe('standard');
    expect(fallbackFor('ultra', 'crashed')).toBe('standard');
    expect(fallbackFor('low', 'crashed')).toBe('standard');
  });
  it('a timeout in Ultra low steps down to Low latency, in Low latency to Standard', () => {
    expect(fallbackFor('ultra', 'timeout')).toBe('low');
    expect(fallbackFor('low', 'timeout')).toBe('standard');
  });
  it('an unsupported platform goes to Standard', () => {
    expect(fallbackFor('ultra', 'unsupported')).toBe('standard');
  });
  it('Low latency falls back to Standard', () => {
    expect(fallbackFor('low', 'open-failed')).toBe('standard');
    expect(fallbackFor('low', 'stopped')).toBe('standard');
  });
});

describe('activateMode', () => {
  const run = async (requested: AudioEngineMode, fails: Partial<Record<AudioEngineMode, NativeEngineError>>) => {
    const tried: AudioEngineMode[] = [];
    const result = await activateMode(requested, async (mode) => {
      tried.push(mode);
      const err = fails[mode];
      if (err) throw err;
    });
    return { tried, result };
  };

  it('returns the requested mode when it starts', async () => {
    const { tried, result } = await run('ultra', {});
    expect(tried).toEqual(['ultra']);
    expect(result).toEqual({ mode: 'ultra', reason: null });
  });

  it('Ultra low refused → Low latency, with the reason', async () => {
    const { tried, result } = await run('ultra', {
      ultra: new NativeEngineError('open-failed', 'open exclusive failed: Device busy', 'Speakers (USB)'),
    });
    expect(tried).toEqual(['ultra', 'low']);
    expect(result.mode).toBe('low');
    expect(result.reason).toBe('Ultra low could not open Speakers (USB): open exclusive failed: Device busy. Using Low latency.');
  });

  it('Ultra low and Low latency both fail → Standard', async () => {
    const { tried, result } = await run('ultra', {
      ultra: new NativeEngineError('open-failed', 'a'),
      low: new NativeEngineError('open-failed', 'b'),
    });
    expect(tried).toEqual(['ultra', 'low', 'standard']);
    expect(result.mode).toBe('standard');
    expect(result.reason).toBe('Low latency could not open the default device: b. Using Standard.');
  });

  it('a missing engine goes straight to Standard and says how to build it', async () => {
    const { tried, result } = await run('low', { low: new NativeEngineError('missing', 'x') });
    expect(tried).toEqual(['low', 'standard']);
    expect(result).toEqual({ mode: 'standard', reason: 'Native engine not built (npm run build:engine). Using Standard.' });
  });

  it('a crash goes to Standard', async () => {
    const { result } = await run('ultra', { ultra: new NativeEngineError('crashed', 'exited') });
    expect(result).toEqual({ mode: 'standard', reason: 'The native engine stopped unexpectedly. Using Standard; pick the mode again to retry.' });
  });

  it('an unknown error from a native mode is treated as an open failure', async () => {
    const tried: AudioEngineMode[] = [];
    const result = await activateMode('low', async (mode) => {
      tried.push(mode);
      if (mode === 'low') throw new Error('weird');
    });
    expect(tried).toEqual(['low', 'standard']);
    expect(result.reason).toBe('Low latency could not open the default device: weird. Using Standard.');
  });

  it('a timed-out exclusive open steps down to Low latency', async () => {
    const { tried, result } = await run('ultra', { ultra: new NativeEngineError('timeout', 'native engine did not answer "open" in time') });
    expect(tried).toEqual(['ultra', 'low']);
    expect(result.reason).toBe('The native engine did not answer in time (native engine did not answer "open" in time). Using Low latency.');
  });

  it('rethrows when Standard itself fails', async () => {
    await expect(activateMode('standard', async () => Promise.reject(new Error('no audio')))).rejects.toThrow('no audio');
  });
});

describe('matchDeviceByLabel', () => {
  const devices = [
    { id: 'abc123', label: 'Speakers (HECATE G1500 BAR)' },
    { id: 'def456', label: 'Headphones (USB Advanced Audio Device)' },
  ];
  it('finds the same device by its name across engines', () => {
    expect(matchDeviceByLabel(devices, 'Speakers (HECATE G1500 BAR)')).toBe('abc123');
    expect(matchDeviceByLabel(devices, 'headphones (usb advanced audio device)')).toBe('def456');
  });
  it('returns null for the default or an unknown device', () => {
    expect(matchDeviceByLabel(devices, null)).toBeNull();
    expect(matchDeviceByLabel(devices, 'Nope')).toBeNull();
  });
});

describe('translateDeviceId', () => {
  const web = [
    { id: 'abc123', label: 'Speakers (HECATE G1500 BAR)' },
    { id: 'def456', label: 'Headphones (USB)' },
  ];
  it('Standard → native: the Chromium id becomes the device name', () => {
    expect(translateDeviceId('abc123', 'native', web)).toBe('Speakers (HECATE G1500 BAR)');
  });
  it('native → Standard: the name becomes the Chromium id', () => {
    expect(translateDeviceId('Headphones (USB)', 'web', web)).toBe('def456');
  });
  it('keeps ids that already fit the target, and saved devices that are not connected', () => {
    expect(translateDeviceId('abc123', 'web', web)).toBe('abc123');
    expect(translateDeviceId('Speakers (Other)', 'native', web)).toBe('Speakers (Other)');
    expect(translateDeviceId('gone-id', 'web', web)).toBe('gone-id');
    expect(translateDeviceId(null, 'native', web)).toBeNull();
  });
});

describe('device matching with real Chromium labels', () => {
  const chromium = [
    { id: 'c-hecate', label: 'Speakers (HECATE G1500 BAR) (35bb:b001)' },
    { id: 'c-usb', label: 'Speakers (USB Advanced Audio Device) (0d8c:016c)' },
    { id: 'c-hdmi', label: '27G2G4 (NVIDIA High Definition Audio)' },
  ];
  it('Standard → native sends the bare name the native engine uses', () => {
    expect(translateDeviceId('c-hecate', 'native', chromium)).toBe('Speakers (HECATE G1500 BAR)');
    expect(translateDeviceId('c-usb', 'native', chromium)).toBe('Speakers (USB Advanced Audio Device)');
    expect(translateDeviceId('c-hdmi', 'native', chromium)).toBe('27G2G4 (NVIDIA High Definition Audio)');
  });
  it('native → Standard finds the suffixed Chromium device', () => {
    expect(translateDeviceId('Speakers (HECATE G1500 BAR)', 'web', chromium)).toBe('c-hecate');
    expect(translateDeviceId('Speakers (USB Advanced Audio Device)', 'web', chromium)).toBe('c-usb');
    expect(translateDeviceId('27G2G4 (NVIDIA High Definition Audio)', 'web', chromium)).toBe('c-hdmi');
  });
  it('matches prefixed labels too, and prefers an exact match', () => {
    const withPrefix = [{ id: 'c-def', label: 'Default - Speakers (HECATE G1500 BAR) (35bb:b001)' }];
    expect(matchDeviceByLabel(withPrefix, 'Speakers (HECATE G1500 BAR)')).toBe('c-def');
    const both = [
      { id: 'norm', label: 'Speakers (A) (1234:abcd)' },
      { id: 'exact', label: 'Speakers (A)' },
    ];
    expect(matchDeviceByLabel(both, 'Speakers (A)')).toBe('exact');
  });
});
