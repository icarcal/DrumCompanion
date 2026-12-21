const PREFIX = /^(default|communications)\s+-\s+/i;
const VID_PID = /\s+\([0-9a-f]{4}:[0-9a-f]{4}\)$/i;

export function normalizeDeviceLabel(label: string): string {
  return label.trim().replace(PREFIX, '').replace(VID_PID, '').trim();
}

export function sameDevice(a: string, b: string): boolean {
  const na = normalizeDeviceLabel(a).toLowerCase();
  return na !== '' && na === normalizeDeviceLabel(b).toLowerCase();
}

export function findDevice<T>(devices: readonly T[], name: string, nameOf: (d: T) => string): T | undefined {
  return devices.find((d) => nameOf(d) === name) ?? devices.find((d) => sameDevice(nameOf(d), name));
}
