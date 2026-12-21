/** True when requestingOrigin is the origin of the app page (dev server or packaged file://). */
export function isOwnOrigin(pageUrl: string, requestingOrigin: string): boolean {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return false;
  }
  if (page.protocol === 'file:') return requestingOrigin.startsWith('file://');
  return page.origin === requestingOrigin;
}

export const isMidiPermission = (permission: string): boolean => permission === 'midi' || permission === 'midiSysex';

/**
 * Permission *check* policy. MIDI is always allowed. 'media' is allowed for the app's own origin only,
 * so enumerateDevices() returns output device labels (no capture is granted: requests stay denied).
 */
export function isPermissionCheckAllowed(permission: string, requestingOrigin: string, pageUrl: string): boolean {
  if (isMidiPermission(permission)) return true;
  if (permission === 'media') return isOwnOrigin(pageUrl, requestingOrigin);
  return false;
}
