/**
 * Output device names, compared across engines. Chromium labels a device as Windows does but adds
 * the USB vid:pid ("Speakers (HECATE G1500 BAR) (35bb:b001)") and, for the alias entries, a
 * "Default - " / "Communications - " prefix. The native engine reports the bare Windows name.
 * Every cross-engine match goes through here. No imports: used by main and the renderer.
 */
const PREFIX = /^(default|communications)\s+-\s+/i;
const VID_PID = /\s+\([0-9a-f]{4}:[0-9a-f]{4}\)$/i;

/** The bare Windows device name: no alias prefix, no trailing USB vid:pid. */
export function normalizeDeviceLabel(label: string): string {
  return label.trim().replace(PREFIX, '').replace(VID_PID, '').trim();
}

/** Same device, comparing normalized names case-insensitively. */
export function sameDevice(a: string, b: string): boolean {
  const na = normalizeDeviceLabel(a).toLowerCase();
  return na !== '' && na === normalizeDeviceLabel(b).toLowerCase();
}

/** The device called `name`: exact first, then normalized. */
export function findDevice<T>(devices: readonly T[], name: string, nameOf: (d: T) => string): T | undefined {
  return devices.find((d) => nameOf(d) === name) ?? devices.find((d) => sameDevice(nameOf(d), name));
}
