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

export function isPermissionCheckAllowed(permission: string, requestingOrigin: string, pageUrl: string): boolean {
  if (isMidiPermission(permission)) return true;
  if (permission === 'media') return isOwnOrigin(pageUrl, requestingOrigin);
  return false;
}
