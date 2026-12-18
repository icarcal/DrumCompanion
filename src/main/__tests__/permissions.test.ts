import { isOwnOrigin, isPermissionCheckAllowed } from '../permissions';

describe('isOwnOrigin', () => {
  it('matches the dev server origin', () => {
    expect(isOwnOrigin('http://localhost:3000/main_window', 'http://localhost:3000')).toBe(true);
    expect(isOwnOrigin('http://localhost:3000/main_window', 'http://evil.com')).toBe(false);
    expect(isOwnOrigin('http://localhost:3000/main_window', 'http://localhost:4000')).toBe(false);
  });
  it('matches file:// for packaged builds only', () => {
    expect(isOwnOrigin('file:///C:/app/index.html', 'file:///')).toBe(true);
    expect(isOwnOrigin('file:///C:/app/index.html', 'https://example.com')).toBe(false);
  });
  it('rejects garbage', () => {
    expect(isOwnOrigin('', 'http://localhost:3000')).toBe(false);
    expect(isOwnOrigin('not a url', 'not a url')).toBe(false);
  });
});

describe('isPermissionCheckAllowed', () => {
  const page = 'http://localhost:3000/main_window';
  it('always allows midi', () => {
    expect(isPermissionCheckAllowed('midi', 'http://x.com', page)).toBe(true);
    expect(isPermissionCheckAllowed('midiSysex', 'http://x.com', page)).toBe(true);
  });
  it('allows media only for the own origin', () => {
    expect(isPermissionCheckAllowed('media', 'http://localhost:3000', page)).toBe(true);
    expect(isPermissionCheckAllowed('media', 'http://evil.com', page)).toBe(false);
  });
  it('denies others', () => {
    expect(isPermissionCheckAllowed('geolocation', 'http://localhost:3000', page)).toBe(false);
  });
});
