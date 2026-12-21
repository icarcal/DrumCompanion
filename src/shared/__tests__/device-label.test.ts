import { normalizeDeviceLabel, sameDevice } from '../device-label';

describe('normalizeDeviceLabel', () => {
  it('strips the USB vid:pid Chromium appends', () => {
    expect(normalizeDeviceLabel('Speakers (HECATE G1500 BAR) (35bb:b001)')).toBe('Speakers (HECATE G1500 BAR)');
    expect(normalizeDeviceLabel('Speakers (USB Advanced Audio Device) (0d8c:016c)')).toBe('Speakers (USB Advanced Audio Device)');
  });

  it('strips the Default - / Communications - prefix', () => {
    expect(normalizeDeviceLabel('Default - Speakers (HECATE G1500 BAR) (35bb:b001)')).toBe('Speakers (HECATE G1500 BAR)');
    expect(normalizeDeviceLabel('Communications - Speakers (USB Advanced Audio Device) (0d8c:016c)')).toBe(
      'Speakers (USB Advanced Audio Device)',
    );
  });

  it('leaves names without a suffix alone (NVIDIA HDMI, the native engine names)', () => {
    expect(normalizeDeviceLabel('27G2G4 (NVIDIA High Definition Audio)')).toBe('27G2G4 (NVIDIA High Definition Audio)');
    expect(normalizeDeviceLabel('Speakers (HECATE G1500 BAR)')).toBe('Speakers (HECATE G1500 BAR)');
    expect(normalizeDeviceLabel('Digital Audio (S/PDIF) (High Definition Audio Device)')).toBe(
      'Digital Audio (S/PDIF) (High Definition Audio Device)',
    );
  });

  it('strips the connection type Chromium appends on macOS', () => {
    expect(normalizeDeviceLabel('MacBook Pro Speakers (Built-in)')).toBe('MacBook Pro Speakers');
    expect(normalizeDeviceLabel('Default - AirPods (Bluetooth)')).toBe('AirPods');
    expect(normalizeDeviceLabel('BlackHole 2ch (Virtual)')).toBe('BlackHole 2ch');
  });

  it('only strips a real 4:4 hex id at the end', () => {
    expect(normalizeDeviceLabel('Mixer (12:34)')).toBe('Mixer (12:34)');
    expect(normalizeDeviceLabel('Thing (zzzz:0000)')).toBe('Thing (zzzz:0000)');
    expect(normalizeDeviceLabel('  Speakers (A)  ')).toBe('Speakers (A)');
  });
});

describe('sameDevice', () => {
  it('matches a Chromium label to the native name in both directions, case-insensitively', () => {
    expect(sameDevice('Speakers (HECATE G1500 BAR) (35bb:b001)', 'Speakers (HECATE G1500 BAR)')).toBe(true);
    expect(sameDevice('Speakers (HECATE G1500 BAR)', 'Default - Speakers (HECATE G1500 BAR) (35bb:b001)')).toBe(true);
    expect(sameDevice('speakers (usb advanced audio device)', 'Speakers (USB Advanced Audio Device) (0d8c:016c)')).toBe(true);
    expect(sameDevice('27G2G4 (NVIDIA High Definition Audio)', '27G2G4 (NVIDIA High Definition Audio)')).toBe(true);
  });
  it('does not match different devices', () => {
    expect(sameDevice('Speakers (HECATE G1500 BAR) (35bb:b001)', 'Speakers (USB Advanced Audio Device)')).toBe(false);
    expect(sameDevice('', 'Speakers')).toBe(false);
  });
});
